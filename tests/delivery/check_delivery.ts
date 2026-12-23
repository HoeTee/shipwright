#!/usr/bin/env node
/** Exercise the delivery and legacy config boundaries in disposable fixtures. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const EVENTS = [
  "session_start:0:0",
  "session_start:0:1",
  "user_prompt_submit:0:0",
  "pre_tool_use:0:0",
  "pre_tool_use:1:0",
  "post_tool_use:0:0",
  "stop:0:0",
] as const;

type RunOptions = {
  cwd?: string;
  code?: number;
  data?: string;
};

function run(argv: string[], opts: RunOptions = {}): string {
  const expectedCode = opts.code ?? 0;
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd: opts.cwd,
    input: opts.data,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  assert.equal(
    result.status,
    expectedCode,
    `Command ${JSON.stringify(argv)} exited ${result.status} (expected ${expectedCode})\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`,
  );
  return result.stdout ?? "";
}

function writeJson(filePath: string, data: unknown): string {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
  return filePath;
}

function checkDelivery(stage: string): number {
  const repo = path.join(stage, "orders");
  const remote = path.join(stage, "forge.git");
  run(["git", "init", "--bare", "--initial-branch=main", remote]);
  run(["git", "init", "--initial-branch=main", repo]);

  const git = (...args: string[]): string =>
    run(["git", ...args], { cwd: repo }).trim();

  git("config", "user.name", "Delivery fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "core.autocrlf", "false");

  const driver = path.join(repo, "check.mjs");
  fs.writeFileSync(
    driver,
    'import assert from "node:assert/strict";\n' +
      'import fs from "node:fs";\n' +
      'import { test } from "node:test";\n' +
      'test("order status is paid", () => {\n' +
      '  assert.equal(fs.readFileSync("status.txt", "utf8").trim(), "paid");\n' +
      "});\n",
    "utf8",
  );
  const valueFile = path.join(repo, "status.txt");
  fs.writeFileSync(valueFile, "pending\n", "utf8");
  git("add", ".");
  git("commit", "-m", "Seed order fixture");
  const baseline = git("rev-parse", "HEAD");
  git("push", remote, "main");
  git("switch", "-c", "orders-filter");

  const verification = [
    process.execPath,
    path.join(ROOT, "scripts", "verification_state.ts"),
    "--project",
    repo,
  ];
  const verify = (args: string[], opts: RunOptions = {}): Record<string, any> =>
    JSON.parse(run([...verification, ...args], opts));

  verify(["start-turn", "--session", "fixture", "--turn", "start", "--source", "start"]);
  verify([
    "turn",
    "--session",
    "fixture",
    "--turn",
    "start",
    "--purpose",
    "edit",
    "--work-item",
    "orders",
  ]);
  const spec: Record<string, any> = {
    argv: [process.execPath, "--test", "check.mjs"],
    assertions: ["order is paid"],
    inputs: ["status.txt"],
    verifiers: ["check.mjs"],
    min_tests: 1,
  };
  const failed = verify(["check", "--task", "orders", "--spec", "-"], {
    data: JSON.stringify(spec),
    code: 1,
  });
  verify(["start-turn", "--session", "fixture", "--turn", "pause", "--source", "pause"]);
  verify([
    "suspend",
    "--task",
    "orders",
    "--source",
    "pause",
    "--reason",
    "User asked to pause",
  ]);
  verify(["start-turn", "--session", "fixture", "--turn", "pickup", "--source", "pickup"]);
  const resumed = verify([
    "resume",
    "--task",
    "orders",
    "--session",
    "fixture",
    "--source",
    "pickup",
  ]);
  verify([
    "turn",
    "--session",
    "fixture",
    "--turn",
    "pickup",
    "--purpose",
    "edit",
    "--work-item",
    "orders",
  ]);
  fs.writeFileSync(valueFile, "paid\n", "utf8");
  git("add", "status.txt");
  git("commit", "-m", "Set order to paid");
  const head = git("rev-parse", "HEAD");
  spec.id = failed.check;
  const checked = verify(["check", "--task", "orders", "--id", spec.id]);
  const review = {
    view_ref: checked.maintenance.view_ref,
    reviewed_all_assets: true,
    basis:
      "The fixture has a runnable behavior check and no persistent project assets to update.",
    new_assets: "none_needed",
    decisions: {},
  };
  const completed = verify(
    ["complete", "--session", "fixture", "--task", "orders", "--review", "-"],
    { data: JSON.stringify(review) },
  );
  assert.equal(completed.verification_passed, true, JSON.stringify(completed));

  const summary: Record<string, any> = {
    verification_failed: failed,
    verification_passed: checked,
    resumed,
    completion: completed,
  };
  fs.writeFileSync(valueFile, "pending\n", "utf8");
  const stale = verify(["stop-session", "--session", "fixture"], { code: 2 });
  assert.equal(stale.verification_passed, false, JSON.stringify(stale));
  summary.stale = stale;
  git("restore", "status.txt");

  const brief: Record<string, any> = {
    version: 1,
    goal: "Deliver the paid order fixture",
    latest_instruction: "Keep local",
    authorization: {
      operations: [],
      read_only: false,
      scope: ["status.txt"],
      constraints: [],
    },
    project: {
      id: "orders",
      worktree: repo,
      baseline,
      candidate: head,
    },
    bundle: { root: ROOT, files: {} },
    route: { playbook: "opening-a-pr", step: "publish" },
    acceptance: { conditions: [], checks: [], evidence: [], gaps: [] },
  };
  const facts: Record<string, any> = {
    repository: remote,
    base: "main",
    default_branch: "main",
    head_branch: "orders-filter",
    verified_head: head,
    observed_remote_head: baseline,
    rewrite: false,
    stop_pending: false,
    existing_pr: false,
  };
  const decisions: Record<string, any> = {};

  const gate = (
    label: string,
    action: string,
    allowed: boolean,
    overrides: Record<string, any> = {},
  ): void => {
    const out = run(
      [
        process.execPath,
        path.join(ROOT, "scripts", "delivery_gate.ts"),
        action,
        "--brief",
        writeJson(path.join(stage, "brief.json"), brief),
        "--facts",
        writeJson(path.join(stage, "facts.json"), { ...facts, ...overrides }),
      ],
      { code: allowed ? 0 : 1 },
    );
    decisions[label] = JSON.parse(out);
    assert.equal(decisions[label].allowed, allowed);
  };

  gate("local_only", "push", false);
  brief.latest_instruction = "Open a fixture PR";
  brief.authorization.operations = ["open_pr"];
  gate("default_branch", "push", false, { head_branch: "main" });
  gate("rewrite_without_grant", "push", false, { rewrite: true });
  gate("opening_implies_feature_push", "push", true);
  git("push", remote, "HEAD:refs/heads/orders-filter");
  facts.observed_remote_head = git(
    "ls-remote",
    remote,
    "refs/heads/orders-filter",
  ).split(/\s+/)[0];
  gate("ready_open", "open_pr", true);
  Object.assign(facts, { existing_pr: true, pr: "1", pr_state: "OPEN" });
  gate("pickup_reuses_existing_pr", "open_pr", false);
  gate("opening_stops_without_follow_up", "follow_up", false);
  brief.authorization.operations.push("follow_up", "merge");
  gate("authorized_follow_up", "follow_up", true);
  gate("comment_separate_grant", "comment", false);
  Object.assign(facts, {
    required_approvals_met: true,
    independent_verdict: "PASS",
    mergeable: true,
    required_checks_head: head,
    reviewed_head: head,
  });
  gate("human_stop", "merge", false, { stop_pending: true });
  gate("missing_approvals", "merge", false, { required_approvals_met: false });
  gate("stale_ci", "merge", false, { required_checks_head: baseline });
  gate("landing_drift", "merge", false, { observed_remote_head: baseline });
  gate("authorized_exact_head_landing", "merge", true);
  git("switch", "main");
  git("merge", "--ff-only", head);
  git("push", remote, "main");
  assert.equal(
    git("ls-remote", remote, "refs/heads/main").split(/\s+/)[0],
    head,
  );
  Object.assign(summary, {
    baseline,
    candidate: head,
    gate: decisions,
    observed_landed_head: head,
  });
  writeJson(path.join(stage, "delivery-results.json"), summary);
  return Object.keys(decisions).length;
}

function checkLocalLanding(stage: string): void {
  const destination = path.join(stage, "local source");
  const integration = path.join(stage, "integration");
  run(["git", "init", "--initial-branch=main", destination]);

  const git = (worktree: string, ...args: string[]): string =>
    run(["git", "-C", worktree, ...args]).trim();

  git(destination, "config", "user.name", "Local landing fixture");
  git(destination, "config", "user.email", "fixture@example.invalid");
  git(destination, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(destination, "product.txt"), "before\n", "utf8");
  fs.writeFileSync(path.join(destination, "settings.txt"), "base\n", "utf8");
  fs.writeFileSync(path.join(destination, "Model.txt"), "case\n", "utf8");
  git(destination, "add", ".");
  git(destination, "commit", "-m", "Seed local checkout");
  const before = git(destination, "rev-parse", "HEAD");
  git(destination, "worktree", "add", "-b", "integration", integration);
  fs.writeFileSync(path.join(integration, "product.txt"), "combined\n", "utf8");
  git(integration, "mv", "Model.txt", "rename.tmp");
  git(integration, "mv", "rename.tmp", "model.txt");
  git(integration, "commit", "-am", "Accept combined worktree changes");
  const candidate = git(integration, "rev-parse", "HEAD");
  fs.writeFileSync(path.join(destination, "settings.txt"), "staged user edit\n", "utf8");
  git(destination, "add", "settings.txt");
  fs.writeFileSync(path.join(destination, "settings.txt"), "user edit\n", "utf8");
  fs.writeFileSync(path.join(destination, "notes.txt"), "user notes\n", "utf8");

  const verify = (
    worktree: string,
    reason: string | null = null,
    opts: { required?: string[]; landed?: string } = {},
  ): Record<string, any> => {
    const argv = [
      process.execPath,
      path.join(ROOT, "scripts", "check_local_landing.ts"),
      "--destination",
      worktree,
      "--branch",
      "main",
      "--before",
      before,
      "--candidate",
      candidate,
    ];
    for (const commit of opts.required ?? []) {
      argv.push("--require-ancestor", commit);
    }
    if (opts.landed) {
      argv.push("--landed", opts.landed);
    }
    const result = JSON.parse(run(argv, { code: reason ? 1 : 0 }));
    assert.equal(result.verified, reason === null, JSON.stringify(result));
    assert.equal(result.reason ?? null, reason, JSON.stringify(result));
    return result;
  };

  verify(integration, "destination_branch_mismatch");
  verify(destination, "destination_head_mismatch");
  git(destination, "update-ref", "refs/heads/main", candidate, before);
  assert.deepEqual(
    verify(destination, "destination_files_mismatch").paths,
    ["Model.txt", "model.txt", "product.txt"],
  );
  git(destination, "update-ref", "refs/heads/main", before, candidate);
  git(destination, "merge", "--ff-only", candidate);
  assert.equal(verify(destination).head, candidate);
  assert.ok(fs.readdirSync(destination).includes("model.txt"));
  assert.equal(fs.readFileSync(path.join(destination, "product.txt"), "utf8"), "combined\n");
  assert.equal(fs.readFileSync(path.join(destination, "settings.txt"), "utf8"), "user edit\n");
  assert.equal(git(destination, "show", ":settings.txt"), "staged user edit");
  assert.equal(fs.readFileSync(path.join(destination, "notes.txt"), "utf8"), "user notes\n");
  fs.writeFileSync(path.join(destination, "product.txt"), "stale build input\n", "utf8");
  assert.deepEqual(
    verify(destination, "destination_files_mismatch").paths,
    ["product.txt"],
  );
  git(destination, "add", "product.txt");
  fs.writeFileSync(path.join(destination, "product.txt"), "combined\n", "utf8");
  verify(destination, "destination_files_mismatch");

  git(destination, "restore", "--staged", "product.txt");
  const extra = path.join(stage, "parallel worker");
  git(destination, "worktree", "add", "-b", "parallel-worker", extra, before);
  fs.writeFileSync(path.join(extra, "extra.txt"), "parallel result\n", "utf8");
  git(extra, "add", "extra.txt");
  git(extra, "commit", "-m", "Complete parallel result");
  const parallel = git(extra, "rev-parse", "HEAD");
  assert.deepEqual(
    verify(destination, null, { required: [candidate] }).required_commits,
    [candidate],
  );
  const required = [candidate, parallel];
  const missingResult = verify(destination, "required_commits_missing", { required });
  assert.deepEqual(missingResult.missing_commits, [parallel], JSON.stringify(missingResult));
  verify(destination, "full_commit_pins_required", { required: [parallel.slice(0, 8)] });

  git(integration, "merge", "--no-edit", parallel);
  const combined = git(integration, "rev-parse", "HEAD");
  git(destination, "merge", "--ff-only", combined);
  const landedResult = verify(destination, null, { required, landed: combined });
  assert.equal(landedResult.head, combined, JSON.stringify(landedResult));
  assert.deepEqual(landedResult.required_commits, required, JSON.stringify(landedResult));
  assert.equal(fs.readFileSync(path.join(destination, "extra.txt"), "utf8"), "parallel result\n");
  assert.equal(git(destination, "show", ":settings.txt"), "staged user edit");
  assert.equal(fs.readFileSync(path.join(destination, "settings.txt"), "utf8"), "user edit\n");
}

function checkMigration(stage: string): void {
  const preserved =
    '[hooks.state."plugin-other:standalone"]\nenabled = true\n\n' +
    '[hooks.state."shipwright@shipwright-other:hooks/codex-hooks.json:stop:0:0"]\nenabled = false\n\n' +
    '[hooks.state."personal:stop"]\nenabled = true\n';
  const prefix = EVENTS.map(
    (event) =>
      `[hooks.state."shipwright@shipwright-local:hooks/codex-hooks.json:${event}"]\n` +
      'enabled = false\ntrusted_hash = "fixture"\ntrusted_content_hash = "fixture"\n',
  ).join("");
  const original = Buffer.from((prefix + preserved).replaceAll("\n", "\r\n"), "utf8");
  const preservedCrlf = Buffer.from(preserved.replaceAll("\n", "\r\n"), "utf8");
  const config = path.join(stage, "legacy.toml");
  fs.writeFileSync(config, original);

  const cli = [process.execPath, path.join(ROOT, "scripts", "migrate_codex_hooks.ts"), config];
  const preview = JSON.parse(run(cli));
  assert.deepEqual(fs.readFileSync(config), original);

  const first = JSON.parse(run([...cli, "--apply"]));
  assert.deepEqual(fs.readFileSync(config), preservedCrlf);
  const remainingSections = fs
    .readFileSync(config, "utf8")
    .match(/^\[hooks\.state\."[^"]+"\]/gm);
  assert.equal(remainingSections?.length, 3);

  const beforeMtime = fs.statSync(config, { bigint: true }).mtimeNs;
  const second = JSON.parse(run([...cli, "--apply"]));
  assert.equal(fs.statSync(config, { bigint: true }).mtimeNs, beforeMtime);
  assert.equal(preview.count, 7);
  assert.equal(first.count, 7);
  assert.equal(second.count, 0);

  const unknownCfg = path.join(stage, "unknown.toml");
  fs.writeFileSync(
    unknownCfg,
    Buffer.from(prefix.replace("enabled = false", "other_field = 1"), "utf8"),
  );
  run(
    [process.execPath, path.join(ROOT, "scripts", "migrate_codex_hooks.ts"), unknownCfg],
    { code: 1 },
  );
  writeJson(path.join(stage, "migration-results.json"), [preview, first, second]);
}

function main(argv: string[] = process.argv.slice(2)): number {
  if (argv.length !== 1 || argv[0] === "-h" || argv[0] === "--help") {
    const out =
      "usage: check_delivery.ts [-h] stage\n\n" +
      "Exercise the delivery and legacy config boundaries in disposable fixtures.\n";
    if (argv.includes("-h") || argv.includes("--help")) {
      process.stdout.write(out);
      return 0;
    }
    process.stderr.write(out);
    return 2;
  }
  const stage = path.resolve(argv[0]);
  fs.mkdirSync(stage, { recursive: true });
  checkMigration(stage);
  checkLocalLanding(stage);
  const decisions = checkDelivery(stage);
  process.stdout.write(
    `PASS: migration (7 / 7 / 0), ${decisions} delivery decisions, local landing, canonical failure/pass/stale\n`,
  );
  return 0;
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  process.exitCode = main();
}
