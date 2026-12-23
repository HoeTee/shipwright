import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import * as dispatch from "../../adapters/orca/dispatch.ts";
import * as prepareOrders from "./prepare_orders.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const DISPATCH_SCRIPT = path.join(ROOT, "adapters", "orca", "dispatch.ts");
const PREPARE_SCRIPT = path.join(HERE, "prepare_orders.ts");

const RUN = "run_fixture";
const TASK = "task_orders";
const OLD = "ctx_first";
const NEW = "ctx_retry";
const PLAYBOOK = "skills/shipwright-flow/playbooks/feature.md";

function reply(data: unknown): dispatch.Receipt {
  return { exit: 0, stdout: JSON.stringify({ ok: true, result: data }), stderr: "" };
}

class Runtime {
  verified: boolean;
  calls: string[][] = [];
  starts = 0;
  request_state = "pending";
  finished = false;

  constructor(verified = true) {
    this.verified = verified;
  }

  invoke = (argv: string[]): dispatch.Receipt => {
    this.calls.push(argv.slice(1));
    const command = argv[1];
    if (command === "skills") {
      return { exit: 0, stdout: "# Orca orchestration", stderr: "" };
    }
    if (command === "status") {
      const data: dispatch.JsonRecord = {
        target: { kind: "local" },
        runtime: { reachable: true, appVersion: "test" },
      };
      if (this.verified) {
        data.caller = { orcaSessionId: "local-caller" };
      }
      return reply(data);
    }
    const action = argv[2];
    if (action === "run-current") {
      return reply({ run: { id: RUN } });
    }
    if (action === "task-create") {
      return reply({ task: { id: TASK } });
    }
    if (action === "task-list") {
      return reply({ tasks: [{ id: TASK, status: "ready" }] });
    }
    if (action === "worker-start" && argv.includes("--help")) {
      return { exit: 0, stdout: "--base-branch --setup --terminal", stderr: "" };
    }
    if (action === "worker-start") {
      if (argv.includes("--retry-request")) {
        assert.equal(argv[argv.indexOf("--retry-request") + 1], "req_first");
        return reply({ dispatchId: OLD, state: "failed" });
      }
      this.starts += 1;
      if (this.starts === 1) {
        const raw = reply({
          state: "outcome_unknown",
          mutation: { requestId: "req_first" },
          effects: [{ kind: "worktree" }],
        });
        return { ...raw, exit: 1 };
      }
      assert.ok(argv.includes("--retry-of") && argv.includes(OLD) && argv.includes(TASK));
      return reply({ dispatchId: NEW, state: "ready" });
    }
    if (action === "request-show") {
      return reply({ state: this.request_state });
    }
    if (action === "worker-show") {
      const active = argv[argv.indexOf("--dispatch") + 1];
      return reply({
        dispatch: {
          id: active,
          runId: RUN,
          taskId: TASK,
          assigneeHandle: "worker",
          status: active === OLD ? "failed" : this.finished ? "completed" : "dispatched",
        },
        worker: { dispatchId: active, startOptions: { agent: "codex" } },
        observation: { status: active === OLD ? "exited" : "live" },
        projection: { outcome: this.finished ? "succeeded" : "in_progress" },
      });
    }
    if (action === "reply") {
      return reply({ messageId: "msg_reply" });
    }
    throw new assert.AssertionError({ message: `Unexpected argv: ${JSON.stringify(argv)}` });
  };
}

function toPosixRelative(fromDir: string, toFile: string): string {
  return path.relative(fromDir, toFile).split(path.sep).join("/");
}

function makeConfig(root: string, base: string, isolated: string): dispatch.JsonRecord {
  const paths = [
    "skills/shipwright-flow/SKILL.md",
    dispatch.CONTRACT,
    dispatch.RESOLVER,
    toPosixRelative(ROOT, dispatch.PRIVATE),
    "adapters/orca/dispatch.ts",
    PLAYBOOK,
  ];
  const pins: Record<string, string> = {};
  for (const rel of paths) {
    pins[rel] = crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, rel))).digest("hex");
  }
  return {
    feature: "orders",
    instructions: "Implement order filtering.",
    evidence_dir: isolated,
    agent: "codex",
    role: "implementation",
    model_settings: path.join(isolated, "settings.md"),
    model_request: {
      host: "codex",
      role: "implementation",
      worker_tool: true,
      worktree_write_verified: true,
      capabilities: ["worktree-write"],
      parent_model: "gpt-6.2-sol",
      parent_connection: "native",
      inherit_verified: true,
      catalog: {
        status: "ok",
        entries: [
          {
            catalog_id: "Business GPT-6.2 Sol",
            model: "gpt-6.2-sol",
            requested_id: null,
            source: "native",
            connection: "native",
            independent: true,
            isolated_write: true,
            capabilities: ["text", "tools", "worktree-read", "worktree-write"],
          },
        ],
      },
    },
    placement: { mode: "new-top-level", repo: "id:fixture", reason: "the user named it" },
    deps: [],
    brief: {
      version: 1,
      goal: "Filter orders",
      latest_instruction: "Use a status dropdown",
      authorization: {
        read_only: false,
        operations: ["edit", "verify", "commit"],
        scope: ["filter.js"],
        constraints: ["local only"],
      },
      project: { id: "fixture", worktree: root, baseline: base, candidate: base },
      bundle: { root: ROOT, files: pins },
      route: { playbook: PLAYBOOK, step: "build-candidate" },
      acceptance: {
        conditions: ["Paid shows order 101"],
        checks: ["node verify.cjs filter"],
        evidence: [],
        gaps: [],
      },
    },
  };
}

describe("DispatchTests", () => {
  let folder: string;
  let repo: string;
  let base: string;
  let cfg: dispatch.JsonRecord;
  let runtime: Runtime;
  let orca: dispatch.Orca;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "sw-dispatch-"));
    repo = path.join(folder, "repo");
    assert.equal(spawnSync("git", ["init", "-q", repo], { windowsHide: true }).status, 0);
    assert.equal(
      spawnSync(
        "git",
        ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Fixture", "--allow-empty"],
        { windowsHide: true },
      ).status,
      0,
    );
    base = dispatch.git(repo, "rev-parse", "HEAD");
    cfg = makeConfig(repo, base, folder);
    runtime = new Runtime();
    orca = new dispatch.Orca({}, runtime.invoke, () => "fixture-orca");
  });

  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  function coordinate(action: string, target: string | null = null, data: unknown = null): dispatch.JsonRecord {
    const inputPath = path.join(folder, "input.txt");
    if (data !== null) {
      fs.writeFileSync(inputPath, typeof data === "string" ? data : JSON.stringify(data), "utf8");
    }
    return dispatch.coordinate(orca, ROOT, cfg, action, folder, {
      run: RUN,
      target,
      input: data !== null ? inputPath : null,
    });
  }

  function makeEvent(kind: string, attempt: string, name: string): dispatch.JsonRecord {
    return {
      type: kind,
      id: name,
      run_id: RUN,
      from_handle: "worker",
      payload: JSON.stringify({ taskId: TASK, dispatchId: attempt, outcome: "succeeded" }),
    };
  }

  it("timeout retains partial process output", () => {
    const cases: [string | Buffer | null, string | Buffer | null, string, string][] = [
      ["partial reply", Buffer.from("partial error"), "partial reply", "partial error"],
      [Buffer.from("partial reply"), "partial error", "partial reply", "partial error"],
      [null, null, "", ""],
    ];
    const argv = ["orca", "orchestration", "worker-start"];
    for (const [stdout, stderr, expectedStdout, expectedStderr] of cases) {
      const timeoutErr: NodeJS.ErrnoException = Object.assign(new Error("ETIMEDOUT"), { code: "ETIMEDOUT" });
      const receipt = dispatch.invoke(argv, () => ({
        status: null,
        stdout,
        stderr,
        error: timeoutErr,
      }));
      assert.deepEqual(receipt, {
        exit: null,
        stdout: expectedStdout,
        stderr: expectedStderr,
        transport: "timeout",
      });
    }
  });

  it("native and explicit unverified", () => {
    runtime.verified = false;
    assert.deepEqual(orca.route(), { host: "native" });
    const explicit = orca.route(true);
    assert.equal(explicit.host, "blocked");
    assert.ok(String(explicit.reason).includes("no verified Orca"));
  });

  it("verified coordinator and assigned worker", () => {
    assert.equal(orca.route(false, false, RUN).host, "orca");
    assert.equal(orca.route(false, false, "wrong").host, "blocked");
    const count = runtime.calls.length;
    assert.deepEqual(orca.route(true, true), { host: "worker" });
    assert.equal(runtime.calls.length, count);
  });

  it("cross-version brief and bundle", () => {
    const rendered = dispatch.worker_spec(cfg, ROOT);
    assert.ok(rendered.includes(base));
    assert.ok(rendered.includes("node <pinned-package>/adapters/orca/dispatch.ts worker-check"));
    assert.ok(!rendered.includes("dispatch.py"));

    const brief = cfg.brief as dispatch.JsonRecord;
    brief.version = 2;
    assert.throws(() => dispatch.worker_spec(cfg, ROOT), /version 1/);
    brief.version = 1;
    ((brief.bundle as dispatch.JsonRecord).files as Record<string, string>)[PLAYBOOK] = "0".repeat(64);
    assert.throws(() => dispatch.worker_spec(cfg, ROOT), /Pinned file differs/);
  });

  it("actual git base and exclusive workspace", () => {
    Object.assign(cfg.placement as dispatch.JsonRecord, { mode: "existing", path: repo });
    assert.equal(dispatch.worker_check(cfg, ROOT, repo).starting_head, base);
    assert.equal(
      spawnSync(
        "git",
        ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Wrong base", "--allow-empty"],
        { windowsHide: true },
      ).status,
      0,
    );
    assert.throws(() => dispatch.worker_check(cfg, ROOT, repo), /Starting HEAD/);
    dispatch.claim_workspace(folder, repo, "filter");
    assert.throws(() => dispatch.claim_workspace(folder, repo, "export"), /another feature/);
  });

  it("recover retry questions and late report", () => {
    assert.equal(coordinate("create").task, TASK);
    const start = coordinate("start");
    assert.equal(start.dispatch, null);
    assert.deepEqual(coordinate("start"), start);
    assert.equal(runtime.starts, 1);

    assert.throws(() => coordinate("recover"), /pending or absent/);
    runtime.request_state = "completed";
    assert.equal(coordinate("recover").dispatch, OLD);

    assert.throws(() => coordinate("retry", null, {}), /authorization/);
    const authorization = {
      authorized: true,
      same_task: TASK,
      cause_changed: "fixed capability",
      effects_reconciled: "retained checkout; process exited",
      placement: cfg.placement,
    };
    assert.equal(coordinate("retry", null, authorization).dispatch, NEW);
    assert.equal(coordinate("retry", null, authorization).dispatch, NEW);
    assert.equal(runtime.starts, 2);

    const original = path.join(folder, RUN, "orders", "attempt-1", "original.json");
    assert.deepEqual(dispatch.receipt_result(dispatch.read_json(original) as dispatch.Receipt).effects, [
      { kind: "worktree" },
    ]);

    const late = makeEvent("worker_done", OLD, "msg_old");
    assert.equal(coordinate("event", null, late).status, "stale-or-unrelated");

    const question = makeEvent("question", NEW, "msg_question");
    assert.equal(coordinate("event", null, question).status, "question");
    const replyRes = coordinate("reply", "msg_question", "Use selected rows");
    assert.ok((replyRes.receipt as dispatch.Receipt).stdout.includes("msg_reply"));

    const harnessQuestion = makeEvent("question", NEW, "msg_harness_question");
    harnessQuestion.payload = '{"question":"Which rows?"}';
    assert.equal(coordinate("event", null, harnessQuestion).status, "question");

    runtime.finished = true;
    const settlementCases: [string, string][] = [
      ["msg_new", "worker_done"],
      ["msg_new", "duplicate"],
      ["msg_new_duplicate", "duplicate-settlement"],
    ];
    for (const [name, expected] of settlementCases) {
      const event = makeEvent("worker_done", NEW, name);
      assert.equal(coordinate("event", null, event).status, expected);
    }
  });

  it("uncertain live worker blocks retry", () => {
    const prior: dispatch.JsonRecord = {
      dispatch: { id: OLD, status: "failed", taskId: TASK },
      worker: { dispatchId: OLD, agentTerminalHandle: "worker" },
      observation: { status: "unverifiable" },
    };
    assert.throws(() => dispatch.can_retry(prior, { authorized: true }), /proof|proven/);
  });

  it("reuse never applies launch overrides", () => {
    Object.assign(cfg.placement as dispatch.JsonRecord, { mode: "reuse", terminal: "term_fixture" });
    assert.deepEqual(dispatch.launch_flags(cfg, "--terminal"), ["--terminal", "term_fixture"]);
    const [selection, flags] = dispatch.resolve_model(cfg, ROOT, "--model");
    assert.equal(selection.catalog_id, "Business GPT-6.2 Sol");
    assert.equal(selection.requested_id, null);
    assert.deepEqual(flags, []);
  });

  it("callers and private location", () => {
    for (const caller of ["build", "swarm", "arena"]) {
      const body = fs.readFileSync(path.join(ROOT, "skills", `shipwright-${caller}`, "SKILL.md"), "utf8");
      assert.ok(body.includes("../../adapters/dispatch.md"));
    }
    assert.ok(fs.statSync(dispatch.PRIVATE).isFile());
    assert.ok(!fs.existsSync(path.join(ROOT, "skills", "shipwright-orca")));
  });

  it("cli help works for dispatch.ts and prepare_orders.ts and prepare_orders renders valid assignment", () => {
    const dispatchHelp = spawnSync(process.execPath, [DISPATCH_SCRIPT, "--help"], {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(dispatchHelp.status, 0);
    for (const sub of ["route", "create", "start", "observe", "event", "reply", "recover", "retry"]) {
      assert.ok(dispatchHelp.stdout.includes(sub), `missing ${sub} in dispatch --help`);
    }

    const prepareHelp = spawnSync(process.execPath, [PREPARE_SCRIPT, "--help"], {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(prepareHelp.status, 0);
    assert.ok(prepareHelp.stdout.includes("{filter,export,combined}"));

    const modelReqPath = path.join(folder, "model-request.json");
    const settingsPath = path.join(folder, "settings.md");
    const outputPath = path.join(folder, "filter.json");
    const evidenceDir = path.join(folder, "evidence");
    fs.writeFileSync(modelReqPath, JSON.stringify(cfg.model_request), "utf8");
    fs.writeFileSync(settingsPath, "", "utf8");
    fs.mkdirSync(evidenceDir);

    const rc = prepareOrders.main([
      "filter",
      "--project",
      repo,
      "--repo",
      "id:fixture",
      "--base",
      base,
      "--model-request",
      modelReqPath,
      "--settings",
      settingsPath,
      "--output",
      outputPath,
      "--evidence",
      evidenceDir,
    ]);
    assert.equal(rc, 0);
    const rendered = dispatch.read_json(outputPath) as dispatch.JsonRecord;
    assert.equal(rendered.feature, "orders-filter");
    // Must pass dispatch's own assignment + brief pin validation
    dispatch.assignment(rendered, ROOT);
  });
});
