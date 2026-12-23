import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import * as panes from "./split_panes.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const LEAD = "Lead (Neon)";
const WORKERS = "Workers (glm-5.4)";
const ENV = ["--environment", "local", "--json"];
const LOGS = path.join(ROOT, "logs");

function reply(data: unknown): panes.Receipt {
  return { exit: 0, stdout: JSON.stringify({ id: "fixture", ok: true, result: data }), stderr: "" };
}

const SHAPES: Record<string, (n: number) => unknown> = {
  terminal: (n) => ({ terminal: { handle: `term_${n}`, tabId: "tab_1" } }),
  pane: (n) => ({ pane: { handle: `term_${n}`, leafId: "leaf_1" } }),
  created: (n) => ({ createdTerminal: { handle: `term_${n}` } }),
  flat: (n) => ({ handle: `term_${n}` }),
};

class Runtime {
  calls: string[][] = [];
  count = 0;
  shapes: readonly string[];
  failure: Record<string, panes.Receipt>;

  constructor(shapes: readonly string[] = ["terminal"], failure: Record<string, panes.Receipt> = {}) {
    this.shapes = shapes;
    this.failure = failure;
  }

  invoke = (argv: string[]): panes.Receipt => {
    this.calls.push(argv);
    const verb = argv[2];
    if (Object.prototype.hasOwnProperty.call(this.failure, verb)) {
      return this.failure[verb];
    }
    if (verb === "set-pane-title") {
      return reply({ ok: true });
    }
    this.count += 1;
    const shapeKey = this.shapes[(this.count - 1) % this.shapes.length];
    return reply(SHAPES[shapeKey](this.count));
  };

  verb(name: string): string[][] {
    return this.calls.filter((argv) => argv[2] === name);
  }

  flag(argv: string[], name: string): string {
    return argv[argv.indexOf(name) + 1];
  }

  splits(): [string, string][] {
    return this.verb("split").map((argv) => [this.flag(argv, "--terminal"), this.flag(argv, "--direction")]);
  }

  titles(): [string, string][] {
    return this.verb("set-pane-title").map((argv) => [this.flag(argv, "--terminal"), this.flag(argv, "--title")]);
  }
}

function quoted(parts: readonly string[]): string {
  return parts.map((part) => panes.shlex_quote(String(part))).join(" ");
}

function workerCommand(name: string, logDir = LOGS): string {
  return quoted([panes.NODE, panes.SCRIPT, "watch", "--mode", "worker", "--log-dir", logDir, "--name", name]);
}

function leadCommand(workers: readonly string[], logDir = LOGS, repo = ROOT, leadLog: string | null = null): string {
  const parts = [panes.NODE, panes.SCRIPT, "watch", "--mode", "lead", "--repo", repo, "--log-dir", logDir];
  if (leadLog) {
    parts.push("--lead-log", leadLog);
  }
  return quoted([...parts, "--workers", workers.join(",")]);
}

function run(argv: readonly string[], deps: panes.SplitPanesDeps = {}): [number, string] {
  let out = "";
  const code = panes.main(argv, {
    ...deps,
    writeStdout: (s) => {
      out += s;
    },
    writeStderr: () => {},
  });
  return [code, out];
}

function git(repo: string, ...args: string[]): string {
  const res = spawnSync(
    "git",
    ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
  return (res.stdout || "").trim();
}

describe("TopologyTests", () => {
  it("split steps for one to four workers and rejects overflow", () => {
    const horizontal: panes.SplitStep = [0, "horizontal"];
    const vertical: panes.SplitStep = [0, "vertical"];
    assert.deepEqual(panes.topology(1), []);
    assert.deepEqual(panes.topology(2), [horizontal]);
    assert.deepEqual(panes.topology(3), [horizontal, vertical]);
    assert.deepEqual(panes.topology(4), [horizontal, vertical, [1, "vertical"]]);
    assert.throws(() => panes.topology(0), RangeError);
    assert.throws(() => panes.topology(5), RangeError);
  });

  it("chunk workers and tab title numbering", () => {
    assert.deepEqual(panes.chunk_workers(["w1", "w2", "w3", "w4"]), [["w1", "w2", "w3", "w4"]]);
    assert.deepEqual(panes.chunk_workers(["w1", "w2", "w3", "w4", "w5"]), [["w1", "w2", "w3", "w4"], ["w5"]]);
    assert.equal(panes.worker_tab_title(WORKERS, 1, 1), WORKERS);
    assert.equal(panes.worker_tab_title(WORKERS, 1, 2), `${WORKERS} #1`);
    assert.equal(panes.worker_tab_title(WORKERS, 2, 2), `${WORKERS} #2`);
  });
});

describe("LayoutTests", () => {
  let runtime: Runtime;

  function doLayout(
    workers: readonly string[],
    opts: {
      shapes?: readonly string[];
      lead_log?: string | null;
      shell?: string;
      environment?: string;
      worktree?: string;
    } = {},
  ): panes.LayoutResult {
    runtime = new Runtime(opts.shapes ?? ["terminal"]);
    const orca = new panes.Orca("orca", runtime.invoke, {
      shell: opts.shell ?? "",
      environment: opts.environment,
      worktree: opts.worktree,
    });
    return panes.layout(orca, ROOT, LOGS, workers, { lead_log: opts.lead_log ?? null });
  }

  it("one worker opens lead tab and focused worker tab", () => {
    const leadLog = path.join(ROOT, "lead.log");
    const result = doLayout(["alpha"], { lead_log: leadLog });
    assert.deepEqual(result, {
      ok: true,
      lead_handle: "term_1",
      workers: [{ name: "alpha", handle: "term_2" }],
      worker_tabs: [{ index: 1, title: WORKERS, workers: [{ name: "alpha", handle: "term_2" }] }],
    });
    assert.deepEqual(runtime.verb("create"), [
      [
        "orca",
        "terminal",
        "create",
        "--worktree",
        "current",
        "--title",
        LEAD,
        "--command",
        leadCommand(["alpha"], LOGS, ROOT, leadLog),
        ...ENV,
      ],
      [
        "orca",
        "terminal",
        "create",
        "--worktree",
        "current",
        "--title",
        WORKERS,
        "--command",
        workerCommand("alpha"),
        "--focus",
        ...ENV,
      ],
    ]);
    assert.deepEqual(runtime.splits(), []);
    assert.deepEqual(runtime.titles(), [["term_2", "alpha"]]);
    assert.equal(runtime.calls.length, 3);
    assert.ok(!runtime.verb("create")[0].includes("--focus"));
  });

  it("two and three workers split worker one", () => {
    let result = doLayout(["alpha", "beta"]);
    assert.equal(result.lead_handle, "term_1");
    assert.deepEqual(result.workers, [
      { name: "alpha", handle: "term_2" },
      { name: "beta", handle: "term_3" },
    ]);
    assert.deepEqual(runtime.splits(), [["term_2", "horizontal"]]);
    assert.deepEqual(runtime.verb("split"), [
      [
        "orca",
        "terminal",
        "split",
        "--terminal",
        "term_2",
        "--direction",
        "horizontal",
        "--command",
        workerCommand("beta"),
        ...ENV,
      ],
    ]);
    assert.deepEqual(runtime.titles(), [
      ["term_2", "alpha"],
      ["term_3", "beta"],
    ]);

    result = doLayout(["alpha", "beta", "gamma"]);
    assert.deepEqual(result.workers, [
      { name: "alpha", handle: "term_2" },
      { name: "beta", handle: "term_3" },
      { name: "gamma", handle: "term_4" },
    ]);
    assert.deepEqual(runtime.splits(), [
      ["term_2", "horizontal"],
      ["term_2", "vertical"],
    ]);
    assert.deepEqual(runtime.titles(), [
      ["term_2", "alpha"],
      ["term_3", "beta"],
      ["term_4", "gamma"],
    ]);
  });

  it("four workers build 2x2 and more than four paginate numbered tabs", () => {
    const result = doLayout(["w1", "w2", "w3", "w4"]);
    assert.deepEqual(runtime.splits(), [
      ["term_2", "horizontal"],
      ["term_2", "vertical"],
      ["term_3", "vertical"],
    ]);
    assert.deepEqual(result.workers, [
      { name: "w1", handle: "term_2" },
      { name: "w2", handle: "term_3" },
      { name: "w3", handle: "term_4" },
      { name: "w4", handle: "term_5" },
    ]);
    assert.equal(result.worker_tabs.length, 1);
    assert.equal(result.worker_tabs[0].title, WORKERS);
    assert.deepEqual(runtime.titles(), [
      ["term_2", "w1"],
      ["term_3", "w2"],
      ["term_4", "w3"],
      ["term_5", "w4"],
    ]);

    // 6 workers -> 1 Lead tab + 2 numbered Worker tabs (#1: 2x2 = 4 panes, #2: 2 panes)
    const six = ["a", "b", "c", "d", "e", "f"];
    const res6 = doLayout(six);
    const creates6 = runtime.verb("create");
    assert.equal(creates6.length, 3);
    assert.equal(runtime.flag(creates6[0], "--title"), LEAD);
    assert.equal(runtime.flag(creates6[1], "--title"), `${WORKERS} #1`);
    assert.ok(creates6[1].includes("--focus"));
    assert.equal(runtime.flag(creates6[2], "--title"), `${WORKERS} #2`);
    assert.ok(!creates6[2].includes("--focus"));
    assert.deepEqual(runtime.splits(), [
      ["term_2", "horizontal"],
      ["term_2", "vertical"],
      ["term_3", "vertical"],
      ["term_6", "horizontal"],
    ]);
    assert.deepEqual(runtime.titles(), [
      ["term_2", "a"],
      ["term_3", "b"],
      ["term_4", "c"],
      ["term_5", "d"],
      ["term_6", "e"],
      ["term_7", "f"],
    ]);
    assert.deepEqual(
      res6.worker_tabs.map((t) => t.title),
      [`${WORKERS} #1`, `${WORKERS} #2`],
    );
    assert.deepEqual(
      res6.worker_tabs.map((t) => t.workers.map((w) => w.name)),
      [
        ["a", "b", "c", "d"],
        ["e", "f"],
      ],
    );

    // 9 workers -> 3 numbered Worker tabs (#1: 4 panes, #2: 4 panes, #3: 1 pane)
    const nine = Array.from({ length: 9 }, (_, i) => `w${i + 1}`);
    const res9 = doLayout(nine);
    assert.deepEqual(
      res9.worker_tabs.map((t) => t.title),
      [`${WORKERS} #1`, `${WORKERS} #2`, `${WORKERS} #3`],
    );
    assert.deepEqual(
      res9.worker_tabs.map((t) => t.workers.length),
      [4, 4, 1],
    );
  });

  it("handles are read from every response shape", () => {
    for (const [shape, sample] of Object.entries(SHAPES)) {
      assert.equal(panes.find_handle({ ok: true, result: sample(7) }), "term_7", `shape=${shape}`);
    }
    assert.equal(panes.find_handle({ result: { a: { b: [{ handle: "term_deep" }] } } }), "term_deep");
    assert.equal(panes.find_handle({ result: ["term_list"] }), "term_list");
    assert.equal(panes.find_handle({ result: { handle: "term_with-dash" } }), "term_with-dash");
    assert.equal(panes.find_handle({ result: { handle: "tab_123" } }), null);
    assert.equal(panes.find_handle({ result: { terminal: { id: "term_any_key" } } }), "term_any_key");
    assert.equal(panes.find_handle({ result: { handle: "term_ trailing" } }), null);
    assert.equal(panes.find_handle(null), null);

    const result = doLayout(["a", "b", "c", "d"], { shapes: ["terminal", "pane", "created", "flat"] });
    assert.equal(result.lead_handle, "term_1");
    assert.deepEqual(
      result.workers.map((w) => w.handle),
      ["term_2", "term_3", "term_4", "term_5"],
    );
    assert.deepEqual(runtime.splits(), [
      ["term_2", "horizontal"],
      ["term_2", "vertical"],
      ["term_3", "vertical"],
    ]);
  });

  it("wsl shell rewrites drive paths for pane commands", () => {
    doLayout(["alpha"], { shell: "wsl.exe" });
    const creates = runtime.verb("create");
    assert.deepEqual(
      creates.map((argv) => runtime.flag(argv, "--shell")),
      ["wsl.exe", "wsl.exe"],
    );
    const script = panes.to_wsl_path(panes.SCRIPT);
    assert.equal(
      runtime.flag(creates[0], "--command"),
      quoted([
        panes.NODE,
        script,
        "watch",
        "--mode",
        "lead",
        "--repo",
        panes.to_wsl_path(ROOT),
        "--log-dir",
        panes.to_wsl_path(LOGS),
        "--workers",
        "alpha",
      ]),
    );
    assert.equal(
      runtime.flag(creates[1], "--command"),
      quoted([panes.NODE, script, "watch", "--mode", "worker", "--log-dir", panes.to_wsl_path(LOGS), "--name", "alpha"]),
    );

    const command = panes.watch_command("lead", "C:\\logs dir", {
      workers: ["a", "b"],
      repo: "C:\\src\\repo",
      lead_log: "C:\\logs dir\\lead.log",
      shell: "wsl.exe",
      absoluteFn: (text) => text,
    });
    assert.equal(
      command,
      quoted([
        panes.NODE,
        script,
        "watch",
        "--mode",
        "lead",
        "--repo",
        "/mnt/c/src/repo",
        "--log-dir",
        "/mnt/c/logs dir",
        "--lead-log",
        "/mnt/c/logs dir/lead.log",
        "--workers",
        "a,b",
      ]),
    );
    assert.equal(
      panes.watch_command("worker", LOGS, { name: "a b", shell: "powershell.exe" }),
      quoted([panes.NODE, panes.SCRIPT, "watch", "--mode", "worker", "--log-dir", LOGS, "--name", "a b"]),
    );
  });
});

describe("LayoutCliTests", () => {
  it("cli resolution order and graceful absence", () => {
    const table: Record<string, string> = {
      "/explicit/orca": "/explicit/orca",
      "orca-ide": "/bin/orca-ide",
      orca: "/bin/orca",
    };
    const lookup = (name: string): string | null => table[name] ?? null;
    assert.equal(panes.resolve_cli("/explicit/orca", { ORCA_CLI_COMMAND: "orca-ide" }, lookup), "/explicit/orca");
    assert.equal(panes.resolve_cli(null, { ORCA_CLI_COMMAND: "orca-ide" }, lookup), "/bin/orca-ide");
    assert.equal(panes.resolve_cli(null, { ORCA_CLI_COMMAND: "missing" }, lookup), "/bin/orca-ide");
    assert.equal(
      panes.resolve_cli(null, {}, (name) => (name === "orca" ? "/bin/orca" : null)),
      "/bin/orca",
    );
    assert.equal(
      panes.resolve_cli(null, { ORCA_CLI_COMMAND: "orca-ide" }, () => null),
      null,
    );

    let invokeCalled = false;
    const [code, out] = run(["layout", "--repo", ROOT, "--log-dir", LOGS, "--worker", "alpha"], {
      which: () => null,
      invoke: () => {
        invokeCalled = true;
        return reply({});
      },
    });
    assert.equal(invokeCalled, false);
    assert.equal(code, 1);
    assert.deepEqual(JSON.parse(out), { ok: false, reason: "orca_cli_unavailable" });
  });

  it("orca failures and bad slugs report clean json", () => {
    const failure: Record<string, panes.Receipt> = {
      split: {
        exit: 1,
        stderr: "",
        stdout: JSON.stringify({
          ok: false,
          error: { code: "runtime_unavailable", message: "retry via https://relay.example.invalid" },
        }),
      },
    };
    let [code, out] = run(["layout", "--repo", ROOT, "--log-dir", LOGS, "--worker", "a", "--worker", "b"], {
      resolveCli: () => "orca",
      invoke: new Runtime(["terminal"], failure).invoke,
    });
    assert.equal(code, 1);
    assert.deepEqual(JSON.parse(out), {
      ok: false,
      reason: "orca_command_failed",
      command: "split",
      code: "runtime_unavailable",
      detail: "retry via [REDACTED]",
    });

    const noHandle: Record<string, panes.Receipt> = {
      create: { exit: 0, stdout: JSON.stringify({ ok: true, result: { tabId: "tab_9" } }), stderr: "" },
    };
    [code, out] = run(["layout", "--repo", ROOT, "--log-dir", LOGS, "--worker", "a"], {
      resolveCli: () => "orca",
      invoke: new Runtime(["terminal"], noHandle).invoke,
    });
    assert.equal(code, 1);
    assert.equal(JSON.parse(out).code, "handle_missing");

    let invokeCalled = false;
    const mockInvoke = (): panes.Receipt => {
      invokeCalled = true;
      return reply({});
    };
    [code, out] = run(["layout", "--repo", ROOT, "--log-dir", LOGS, "--worker", "bad*slug"], {
      resolveCli: () => "orca",
      invoke: mockInvoke,
    });
    assert.equal(code, 1);
    assert.equal(JSON.parse(out).reason, "layout_failed");
    assert.equal(JSON.parse(out).detail, "Invalid worker slug: 'bad*slug'");

    [code, out] = run(["layout", "--repo", ROOT, "--log-dir", LOGS, "--worker", "a", "--worker", "a"], {
      resolveCli: () => "orca",
      invoke: mockInvoke,
    });
    assert.equal(code, 1);
    assert.equal(JSON.parse(out).detail, "Worker slugs must be unique");
    assert.equal(invokeCalled, false);
  });

  it("help lists both subcommands", () => {
    const [code, out] = run(["--help"]);
    assert.equal(code, 0);
    assert.ok(out.includes("{layout,watch}"));

    const cliRes = spawnSync(process.execPath, [panes.SCRIPT, "--help"], { encoding: "utf8", windowsHide: true });
    assert.equal(cliRes.status, 0);
    assert.ok(cliRes.stdout.includes("{layout,watch}"));
  });
});

describe("SanitizeTests", () => {
  function check(cases: Record<string, string>): void {
    for (const [text, expected] of Object.entries(cases)) {
      assert.equal(panes.sanitize(text), expected, `first pass: ${text}`);
      assert.equal(panes.sanitize(expected), expected, `idempotent pass: ${expected}`);
    }
  }

  it("secrets and endpoints are redacted idempotently", () => {
    check({
      "Authorization: Bearer tok-secret": "Authorization: [REDACTED]",
      "Authorization: Basic dXNlcjpwYXNz": "Authorization: [REDACTED]",
      "with Bearer tok-secret": "with Bearer [REDACTED]",
      "export KEY=sk-secret-999999": "export KEY=[REDACTED]",
      "at https://private-relay.example.invalid/v1 now": "at [REDACTED] now",
      "see http://10.0.0.5:8080/a)b": "see [REDACTED])b",
      '{"apiKey": "secret-val"}': '{"apiKey": "[REDACTED]"}',
      "api_key: secret-val": "api_key: [REDACTED]",
      "token=secret-val": "token=[REDACTED]",
      '"access_token": "eyJhbGciOi.abc", "n": 1}': '"access_token": "[REDACTED]", "n": 1}',
      "OPENAI_SECRET=abc": "OPENAI_SECRET=[REDACTED]",
      "password: hunter2}": "password: [REDACTED]}",
      '"secret": ["a","b"]': '"secret": [REDACTED]',
      "--token ghp_1234567890": "--token [REDACTED]",
      "--password hunter2 --user me": "--password [REDACTED] --user me",
    });
  });

  it("ordinary text survives", () => {
    for (const text of [
      "task-123 risk-002 desk-4",
      "the token count is 12",
      'tokens: {"input": 5}',
      "Bearer of the news",
      "Basic input validation",
      "sk-1 stays",
      "authorization granted by the user",
      "file.ts token.ts password-reset.md",
    ]) {
      assert.equal(panes.sanitize(text), text, `ordinary text: ${text}`);
    }
  });

  it("quoted key values redact spaces and commas but keep quotes", () => {
    check({
      "api_key: 'secret val, more'": "api_key: '[REDACTED]'",
      'token: "a b, c"': 'token: "[REDACTED]"',
      'authToken: "secret val, more"': 'authToken: "[REDACTED]"',
      "clientSecret: 'a b, c'": "clientSecret: '[REDACTED]'",
      '"myApiKey": "sk live, key"': '"myApiKey": "[REDACTED]"',
      'Authorization: "Bearer abc def"': 'Authorization: "[REDACTED]"',
    });
  });

  it("camelCase and compound secret keys are redacted", () => {
    check({
      "authToken: abc123": "authToken: [REDACTED]",
      "accessToken=abc": "accessToken=[REDACTED]",
      "clientSecret: abc": "clientSecret: [REDACTED]",
      "myApiKey = abc": "myApiKey = [REDACTED]",
      "API_TOKEN=abc": "API_TOKEN=[REDACTED]",
      '"authToken": "abc"': '"authToken": "[REDACTED]"',
      "--auth-token ghp_1234567890": "--auth-token [REDACTED]",
      "--auth-token=abc": "--auth-token=[REDACTED]",
    });
  });

  it("uppercase bearer tokens are redacted", () => {
    check({
      "BEARER tok-secret": "BEARER [REDACTED]",
      "Authorization: BEARER tok-secret": "Authorization: [REDACTED]",
      "bearer TOK_SECRET": "bearer [REDACTED]",
    });
  });

  it("escaped json quotes in secret values are redacted", () => {
    check({
      '{"apiKey": "abc\\"def"}': '{"apiKey": "[REDACTED]"}',
      "apiKey: 'a\\'b'": "apiKey: '[REDACTED]'",
      '--api-key "a\\"b c"': '--api-key "[REDACTED]"',
    });
  });

  it("escaped outer json quotes are redacted", () => {
    check({
      '{\\"apiKey\\": \\"escaped-secret-val\\"}': '{\\"apiKey\\": \\"[REDACTED]\\"}',
      '{\\"apiKey\\": \\"escaped secret, val\\", \\"n\\": 1}': '{\\"apiKey\\": \\"[REDACTED]\\", \\"n\\": 1}',
      '{\\"apiKey\\": \\"p@ss\\\\\\"word\\"}': '{\\"apiKey\\": \\"[REDACTED]\\"}',
      '{\\"authorization\\": \\"Bearer escaped val, x\\"}': '{\\"authorization\\": \\"[REDACTED]\\"}',
      '{\\"Authorization\\": \\"Basic dXNl cjpwYXNz\\"}': '{\\"Authorization\\": \\"[REDACTED]\\"}',
      'curl -H \'{\\"apiKey\\": \\"a b, c\\"}\' --user me': 'curl -H \'{\\"apiKey\\": \\"[REDACTED]\\"}\' --user me',
      '--api-key \\"escaped val, x\\"': '--api-key \\"[REDACTED]\\"',
      '--auth-token \\"escaped val, x\\"': '--auth-token \\"[REDACTED]\\"',
      '{\\"apiKey\\": \\"cut off': '{\\"apiKey\\": \\"[REDACTED]',
    });
  });

  it("quoted cli secret flags are redacted", () => {
    check({
      '--api-key "secret val, more"': '--api-key "[REDACTED]"',
      "--auth-token 'secret val, more'": "--auth-token '[REDACTED]'",
      'run --access-token "x y" --user me': 'run --access-token "[REDACTED]" --user me',
    });
  });

  it("benign token counts and token dicts survive", () => {
    for (const text of [
      "the token count is 12",
      'tokens: {"input": 5}',
      "tokens input 5",
      "my tokenizer: broken",
      "--token-refresh true",
    ]) {
      assert.equal(panes.sanitize(text), text, `benign text: ${text}`);
    }
  });
});

describe("WatchTests", () => {
  let folder: string;
  let logs: string;

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "sw-split-panes-"));
    logs = path.join(folder, "logs");
    fs.mkdirSync(logs);
  });

  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  function write(name: string, events: panes.JsonRecord[], partial = ""): void {
    const content = events.map((event) => `${JSON.stringify(event)}\n`).join("") + partial;
    fs.writeFileSync(path.join(logs, name), content, "utf8");
  }

  it("worker once formats events and redacts secrets", () => {
    write(
      "pr-002a.jsonl",
      [
        { type: "step_start", timestamp: 1731617060304, sessionID: "ses_1", messageID: "msg_1" },
        {
          type: "text",
          timestamp: 1731617060305,
          part: {
            type: "text",
            text: 'Calling {"apiKey": "secret-val"} at https://private-relay.example.invalid/v1\nwith Bearer tok-secret',
          },
        },
        {
          type: "tool_use",
          timestamp: 1731617060306,
          part: {
            type: "tool",
            tool: "bash",
            callID: "call_1",
            state: { status: "completed", input: { command: "export OPENAI_API_KEY=sk-secret-999999" } },
          },
        },
        {
          type: "tool_use",
          timestamp: 1731617060307,
          tool: "read",
          callID: "call_2",
          input: { filePath: "/w/src/app.ts" },
        },
        {
          type: "error",
          timestamp: 1731617060308,
          errors: [
            {
              name: "ProviderError",
              data: { message: "401 from https://private-relay.example.invalid/v1 token=secret-val" },
            },
          ],
        },
        {
          type: "step_finish",
          timestamp: 1731617060309,
          finish: "stop",
          cost: 0.0123,
          tokens: { input: 120, output: 34 },
        },
        { type: "lifecycle_start", sessionID: "ses_1" },
      ],
      '{"type": "text", "part": {"text": "truncated',
    );
    write("other.jsonl", [{ type: "text", timestamp: 1, part: { text: "OTHER-WORKER" } }]);

    let [code, out] = run(["watch", "--mode", "worker", "--log-dir", logs, "--name", "pr-002a", "--once"]);
    assert.equal(code, 0);
    for (const secret of [
      "sk-secret-999999",
      "tok-secret",
      "private-relay.example.invalid",
      "secret-val",
      "https://",
      "http://",
      "OTHER-WORKER",
      "truncated",
      "\x1b[2J",
    ]) {
      assert.ok(!out.includes(secret), `unexpected leak: ${secret}`);
    }
    assert.ok(out.includes("== worker pr-002a =="));
    assert.ok(out.includes("-- pr-002a.jsonl"));
    assert.ok(out.includes(" 7 events"));
    for (const expected of [
      "step_start",
      'text       Calling {"apiKey": "[REDACTED]"} at [REDACTED]',
      "           with Bearer [REDACTED]",
      "tool_use   bash  export OPENAI_API_KEY=[REDACTED]  [completed]",
      "tool_use   read  /w/src/app.ts",
      "error      401 from [REDACTED] token=[REDACTED]",
      "step_finish finish=stop in=120 out=34 cost=0.0123",
    ]) {
      assert.ok(out.includes(expected), `missing expected line: ${expected}\nactual:\n${out}`);
    }

    [code, out] = run(["watch", "--mode", "worker", "--log-dir", logs, "--name", "pr-002a", "--once", "--limit", "2"]);
    assert.equal(code, 0);
    assert.ok(out.includes("step_finish"));
    assert.ok(!out.includes("step_start"));

    [code, out] = run(["watch", "--mode", "worker", "--log-dir", logs, "--once"]);
    assert.ok(out.includes("OTHER-WORKER"));
    assert.ok(out.includes("pr-002a.jsonl"));

    [code, out] = run(["watch", "--mode", "worker", "--log-dir", path.join(folder, "missing"), "--name", "x", "--once"]);
    assert.equal(code, 0);
    assert.equal(out.trim(), "== worker x ==\n(no log yet)");
  });

  it("step_finish reads nested part before event", () => {
    const row = (event: panes.JsonRecord): string => {
      const formatted = panes.format_event({ type: "step_finish", timestamp: 1, ...event })[0];
      return formatted.slice(formatted.indexOf(" ") + 1);
    };
    assert.equal(
      row({
        finish: "length",
        reason: "event",
        tokens: { input: 9, output: 9 },
        cost: 0.9,
        part: { reason: "stop", tokens: { input: 120, output: 34 }, cost: 0.0123 },
      }),
      "step_finish finish=stop in=120 out=34 cost=0.0123",
    );
    assert.equal(
      row({ finish: "tool-calls", cost: 0.5, part: { finish: "length", cost: 0 } }),
      "step_finish finish=length in=- out=- cost=0",
    );
    assert.equal(
      row({ finish: "stop", tokens: { input: 7, output: 3 }, cost: 0.5 }),
      "step_finish finish=stop in=7 out=3 cost=0.5",
    );
    assert.equal(row({ reason: "end", tokens: { input: 2 } }), "step_finish finish=end in=2 out=-");
    assert.equal(row({ part: { text: "ignored" } }), "step_finish finish=- in=- out=-");

    write("nested.jsonl", [
      { type: "step_finish", timestamp: 1731617060309, finish: "stop", part: { reason: "tool-calls", tokens: { output: 5 } } },
    ]);
    const [code, out] = run(["watch", "--mode", "worker", "--log-dir", logs, "--name", "nested", "--once"]);
    assert.equal(code, 0);
    assert.ok(out.includes("step_finish finish=tool-calls in=- out=5"));
  });

  it("lead once renders branches workers and lead log", () => {
    const repo = path.join(folder, "repo");
    const init = spawnSync("git", ["init", "-q", repo], { encoding: "utf8", windowsHide: true });
    assert.equal(init.status, 0);
    git(repo, "commit", "-qm", "Fixture", "--allow-empty");
    const branch = git(repo, "rev-parse", "--abbrev-ref", "HEAD");
    write("alpha.jsonl", [
      { type: "step_start", timestamp: 1731617060304 },
      { type: "text", timestamp: 1731617060305, part: { text: "done" } },
    ]);
    write("beta-attempt-2.jsonl", [{ type: "step_finish", timestamp: 1731617060306, finish: "stop" }]);
    const leadLog = path.join(folder, "lead.log");
    const leadLines = Array.from({ length: 30 }, (_, n) => `line ${n}\n`).join("") + "final token=lead-secret-value\n";
    fs.writeFileSync(leadLog, leadLines, "utf8");

    let [code, out] = run([
      "watch",
      "--mode",
      "lead",
      "--repo",
      repo,
      "--log-dir",
      logs,
      "--workers",
      "alpha,beta, gamma",
      "--lead-log",
      leadLog,
      "--once",
      "--tail",
      "3",
    ]);
    assert.equal(code, 0);
    assert.ok(out.includes(`* ${branch} `));
    assert.ok(out.includes("alpha  alpha.jsonl"));
    assert.ok(out.includes(" 2 events"));
    assert.ok(out.includes("beta  beta-attempt-2.jsonl"));
    assert.ok(out.includes(" 1 events  last: "));
    assert.ok(out.includes("gamma  (no log yet)"));
    assert.ok(out.includes("== lead log lead.log (tail 3) =="));
    assert.ok(out.includes("line 29"));
    assert.ok(!out.includes("line 27"));
    assert.ok(out.includes("final token=[REDACTED]"));
    assert.ok(!out.includes("lead-secret-value"));
    assert.ok(!out.includes("\x1b[2J"));

    fs.writeFileSync(path.join(logs, "alpha.jsonl"), "", "utf8");
    [code, out] = run(["watch", "--mode", "lead", "--log-dir", logs, "--workers", "alpha", "--once"]);
    assert.equal(code, 0);
    assert.ok(out.includes("(no --repo)"));
    assert.ok(out.includes("alpha  alpha.jsonl  0 B  0 events"));
  });

  it("git target switches to git.exe for windows drive checkouts under wsl", () => {
    const checkout = "/mnt/c/Users/x/wt";
    const whichCalls: string[] = [];
    assert.deepEqual(
      panes.git_target(checkout, {
        isWsl: () => true,
        needsWindowsGit: () => true,
        which: (name) => {
          whichCalls.push(name);
          return "/mnt/c/Git/cmd/git.exe";
        },
      }),
      ["/mnt/c/Git/cmd/git.exe", "C:\\Users\\x\\wt"],
    );
    assert.deepEqual(whichCalls, ["git.exe"]);

    assert.deepEqual(
      panes.git_target(checkout, {
        isWsl: () => true,
        needsWindowsGit: () => true,
        which: () => null,
        gitExeFallback: "__missing__",
      }),
      ["git", checkout],
    );

    let nonWslWhichCalled = false;
    assert.deepEqual(
      panes.git_target(checkout, {
        isWsl: () => false,
        which: () => {
          nonWslWhichCalled = true;
          return null;
        },
      }),
      ["git", checkout],
    );
    assert.equal(nonWslWhichCalled, false);

    const pointer = path.join(folder, ".git");
    fs.writeFileSync(pointer, "gitdir: C:/Users/x/.git/worktrees/wt\n", "utf8");
    assert.equal(panes.needs_windows_git(folder), true);
    fs.writeFileSync(pointer, "gitdir: /home/u/.git/worktrees/wt\n", "utf8");
    assert.equal(panes.needs_windows_git(folder), false);

    assert.equal(panes.to_wsl_path("D:/People\\Bo"), "/mnt/d/People/Bo");
    assert.equal(panes.to_wsl_path("/home/u/repo"), "/home/u/repo");
    assert.throws(() => panes.to_windows_path("/home/u/repo"), Error);
  });
});
