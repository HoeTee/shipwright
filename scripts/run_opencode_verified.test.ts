/** Drive the OpenCode wrapper with canned processes; no test calls the network or a real CLI. */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import * as runner from "./run_opencode_verified.ts";
import type {
  RunOnceResult,
  SpawnedProcessLike,
  Summary,
  SyncRunResult,
  VerificationCore,
} from "./run_opencode_verified.ts";

const SUMMARY_KEYS = [
  "attempts",
  "detail",
  "logs",
  "mode",
  "ok",
  "reasons",
  "session_id",
  "status",
  "task",
  "verification_passed",
];
const ATTEMPT_KEYS = [
  "attempt",
  "duration_seconds",
  "log",
  "resumed",
  "returncode",
  "session_id",
  "timed_out",
];
const FAKE_COMMAND = [process.execPath, "fake.ts"];
const WSL_SHIM = ["cmd.exe", "/d", "/c", "C:\\Tools\\opencode.cmd"];

class MockVerificationError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = "VerificationError";
  }
}

function makeMockCore(overrides: Partial<VerificationCore> = {}): VerificationCore {
  return {
    VerificationError: MockVerificationError,
    trace_event: () => null,
    task_slug: (task: string) => task.trim(),
    state_path: (project: string, task: string) =>
      path.join(project, ".shipwright", "state", `${task}.json`),
    load_state: () => ({}),
    session_status: () => ({ state: "none" }),
    finish_session: () => ({ reply_allowed: true, verification_passed: true }),
    finish: () => ({ ok: true }),
    current_snapshot: () => ({ dirty: [] }),
    prepare: () => ({}),
    ...overrides,
  };
}

function completed(stdout: string, stderr = "", returncode = 0): SyncRunResult {
  return { returncode, stdout, stderr };
}

function fakeProcess(lines: string[]): SpawnedProcessLike {
  async function* gen(): AsyncGenerator<string> {
    for (const line of lines) {
      yield line;
    }
  }
  return {
    stdout: gen(),
    stderr: null,
    kill: () => {},
    waitExit: async () => 0,
  };
}

describe("DirFlagProbeTests", () => {
  beforeEach(() => {
    runner._DIR_FLAG_CACHE.clear();
    runner.resetHooks();
  });

  afterEach(() => {
    runner._DIR_FLAG_CACHE.clear();
    runner.resetHooks();
  });

  it("test_help_output_advertising_dir_is_probed_once_per_command", () => {
    const env = { PATH: "/usr/bin" };
    const probe = completed(
      "opencode run [message..]\n      --dir          directory to run in, path on remote server if attaching      [string]\n",
    );
    const calls: Array<{ command: string[]; options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } }> = [];
    runner.hooks.subprocessRun = (command, options) => {
      calls.push({ command, options });
      return probe;
    };

    assert.equal(runner.supports_dir_flag(["opencode"], env), true);
    assert.equal(runner.supports_dir_flag(["opencode"], env), true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].command, ["opencode", "run", "--help"]);
    assert.equal(calls[0].options.env, env);
    assert.equal(calls[0].options.timeoutMs, 5000);
    assert.deepEqual(
      Object.fromEntries(runner._DIR_FLAG_CACHE.entries()),
      { [runner.dirCacheKey(["opencode"])]: true },
    );
    assert.equal(runner.DIR_PROBE_TIMEOUT, 5.0);
  });

  it("test_help_output_on_stderr_counts_and_commands_are_cached_separately", () => {
    runner.hooks.subprocessRun = () => completed("", "Options:\n  --dir  directory to run in\n");
    assert.equal(runner.supports_dir_flag(["cmd.exe", "/d", "/c", "opencode.cmd"], {}), true);

    runner.hooks.subprocessRun = () => completed("Options:\n  --format  format\n");
    assert.equal(runner.supports_dir_flag(["opencode"], {}), false);

    assert.deepEqual(Object.fromEntries(runner._DIR_FLAG_CACHE.entries()), {
      [runner.dirCacheKey(["cmd.exe", "/d", "/c", "opencode.cmd"])]: true,
      [runner.dirCacheKey(["opencode"])]: false,
    });
  });

  it("test_help_output_without_dir_omits_the_flag", () => {
    runner.hooks.subprocessRun = () =>
      completed("Options:\n  -f, --file  file(s) to attach to message   [array]\n  --format  format   [string]\n");
    assert.equal(runner.supports_dir_flag(["opencode"], {}), false);

    runner.hooks.subprocessRun = () =>
      completed("Options:\n  --directory  directory to run in   [string]\n");
    assert.equal(runner.supports_dir_flag(["renamed"], {}), false);
  });

  it("test_failed_probe_omits_the_flag_and_is_cached", () => {
    const failures = [
      new Error("ETIMEDOUT"),
      new Error("ENOENT: not found"),
      new RangeError("bad env"),
    ];
    failures.forEach((failure, index) => {
      const command = [`opencode-${index}`];
      let callCount = 0;
      runner.hooks.subprocessRun = () => {
        callCount += 1;
        throw failure;
      };
      assert.equal(runner.supports_dir_flag(command, {}), false);
      assert.equal(runner.supports_dir_flag(command, {}), false);
      assert.equal(callCount, 1);
    });
    assert.deepEqual(Object.fromEntries(runner._DIR_FLAG_CACHE.entries()), {
      [runner.dirCacheKey(["opencode-0"])]: false,
      [runner.dirCacheKey(["opencode-1"])]: false,
      [runner.dirCacheKey(["opencode-2"])]: false,
    });
  });
});

describe("RunArgsTests", () => {
  it("test_legacy_layout_keeps_the_message_at_index_one", () => {
    assert.deepEqual(runner.build_run_args("Fix the bug"), [
      ["run", "Fix the bug", "--format", "json"],
      1,
    ]);
    assert.deepEqual(
      runner.build_run_args("Fix the bug", {
        dir_arg: "C:\\w",
        agent: "build",
        model: "custom/glm-5.4",
      }),
      [
        [
          "run",
          "Fix the bug",
          "--format",
          "json",
          "--dir",
          "C:\\w",
          "--agent",
          "build",
          "--model",
          "custom/glm-5.4",
        ],
        1,
      ],
    );
  });

  it("test_auto_is_forwarded_as_a_bare_flag", () => {
    assert.deepEqual(runner.build_run_args("Fix the bug", { auto: true }), [
      ["run", "Fix the bug", "--format", "json", "--auto"],
      1,
    ]);
    assert.deepEqual(
      runner.build_run_args("Fix the bug", {
        dir_arg: "C:\\w",
        model: "custom/glm-5.4",
        auto: true,
      }),
      [
        [
          "run",
          "Fix the bug",
          "--format",
          "json",
          "--dir",
          "C:\\w",
          "--model",
          "custom/glm-5.4",
          "--auto",
        ],
        1,
      ],
    );
  });

  it("test_each_file_gets_its_own_flag_before_the_double_dash", () => {
    let [args, index] = runner.build_run_args("Implement the brief", {
      dir_arg: "C:\\w",
      auto: true,
      files: ["C:\\w\\brief.md", "C:\\w\\notes.md"],
    });
    assert.deepEqual(args, [
      "run",
      "--format",
      "json",
      "--dir",
      "C:\\w",
      "--auto",
      "-f",
      "C:\\w\\brief.md",
      "-f",
      "C:\\w\\notes.md",
      "--",
      "Implement the brief",
    ]);
    assert.deepEqual([index, args[index]], [args.length - 1, "Implement the brief"]);
    assert.equal(args.indexOf("--") + 1, index);

    [args, index] = runner.build_run_args("Implement the brief", {
      files: ["brief.md"],
    });
    assert.deepEqual(
      [index, args],
      [6, ["run", "--format", "json", "-f", "brief.md", "--", "Implement the brief"]],
    );
  });
});

describe("MainTests", () => {
  let tempDir: string;
  let project: string;
  let folders: string;
  let brief: string;

  beforeEach(() => {
    runner.resetHooks();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sw-oc-main-"));
    project = path.resolve(tempDir);
    folders = path.join(project, "logs");
    fs.mkdirSync(folders);
    brief = path.join(project, "brief.md");
    fs.writeFileSync(brief, "# Brief\n", "utf8");
    brief = path.resolve(brief);
  });

  afterEach(() => {
    runner.setCoreForTest(null);
    runner.resetHooks();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function runMain(
    extraArgv: string[],
    opts: {
      dir_flag?: boolean;
      review?: boolean;
      wsl?: boolean;
      to_windows?: ((p: string) => string) | Error | null;
      task?: string;
      message?: string;
    } = {},
  ): Promise<{
    code: number;
    summary: Record<string, any>;
    captured: Record<string, any>;
  }> {
    const dirFlag = opts.dir_flag ?? true;
    const review = opts.review ?? true;
    const wsl = opts.wsl ?? false;
    const task = opts.task ?? "review-1";
    const message = opts.message ?? "Review HEAD";

    const captured: Record<string, any> = {};
    let probeCalls: Array<{ command: string[]; env: NodeJS.ProcessEnv }> = [];
    let reviewCalled = false;
    let editCalled = false;
    let stdout = "";
    const envCopy: NodeJS.ProcessEnv = { ...process.env };
    const command = wsl ? WSL_SHIM : FAKE_COMMAND;

    runner.setCoreForTest(
      makeMockCore({
        prepare: () => ({}),
        state_path: () => path.join(project, "missing.json"),
      }),
    );

    runner.hooks.getEnv = () => envCopy;
    runner.hooks.writeStdout = (s) => {
      stdout += s;
    };
    runner.hooks.log_folder = async () => folders;
    runner.hooks.trace = async () => {};
    runner.hooks.is_wsl = () => wsl;
    runner.hooks.opencode_command = () => command;
    runner.hooks.supports_dir_flag = (cmd, env) => {
      probeCalls.push({ command: cmd, env });
      return dirFlag;
    };
    runner.hooks.run_review = async (proj, t, cmd, baseArgs, env, _timeout, _folders, o) => {
      reviewCalled = true;
      Object.assign(captured, {
        kind: "review",
        project: proj,
        task: t,
        command: cmd,
        base_args: baseArgs,
        env,
        cwd: o?.cwd ?? null,
        message_index: undefined,
      });
      return [
        {
          ok: true,
          verification_passed: false,
          status: "read_only_no_change",
          task: t,
          mode: "review",
          session_id: "ses_1",
          attempts: [],
          reasons: [],
          logs: [],
          detail: "",
        },
        runner.EXIT_OK,
      ];
    };
    runner.hooks.run_edit = async (proj, t, cmd, baseArgs, env, _resumes, _timeout, _folders, o) => {
      editCalled = true;
      Object.assign(captured, {
        kind: "edit",
        project: proj,
        task: t,
        command: cmd,
        base_args: baseArgs,
        env,
        cwd: o?.cwd ?? null,
        message_index: o?.message_index,
      });
      return [
        {
          ok: true,
          verification_passed: true,
          status: "completed",
          task: t,
          mode: "edit",
          session_id: "ses_1",
          attempts: [],
          reasons: [],
          logs: [],
          detail: "",
        },
        runner.EXIT_OK,
      ];
    };

    if (opts.to_windows instanceof Error) {
      const err = opts.to_windows;
      runner.hooks.to_windows_path = () => {
        throw err;
      };
    } else if (typeof opts.to_windows === "function") {
      runner.hooks.to_windows_path = opts.to_windows;
    } else if (!wsl) {
      runner.hooks.to_windows_path = () => {
        throw new assert.AssertionError({ message: "native run converted a path" });
      };
    }

    const argv = ["--project", project, "--task", task, "--message", message, ...extraArgv];
    const code = await runner.main(argv);

    if (Object.keys(captured).length > 0) {
      assert.deepEqual([reviewCalled, editCalled], [review, !review]);
      assert.equal(captured.kind, review ? "review" : "edit");
      assert.deepEqual([captured.project, captured.task, captured.command], [project, task, command]);
      assert.equal(probeCalls.length, 1);
      assert.deepEqual(probeCalls[0].command, command);
      assert.equal(probeCalls[0].env, captured.env);
      assert.ok(String(captured.env.SHIPWRIGHT_TRACE_RUN_ID).startsWith("r-"));
    } else {
      assert.equal(reviewCalled || editCalled || probeCalls.length > 0, false);
    }

    return { code, summary: JSON.parse(stdout), captured };
  }

  it("test_dir_flag_supported_passes_the_project_with_dir_and_no_cwd", async () => {
    const { code, summary, captured } = await runMain(["--mode", "review"]);
    assert.deepEqual([code, summary.status, summary.ok], [runner.EXIT_OK, "read_only_no_change", true]);
    assert.deepEqual(captured.base_args, ["run", "Review HEAD", "--format", "json", "--dir", project]);
    assert.equal(captured.cwd, null);
  });

  it("test_dir_flag_removed_omits_dir_and_selects_the_project_through_cwd", async () => {
    const { code, summary, captured } = await runMain(["--mode", "review"], { dir_flag: false });
    assert.deepEqual([code, summary.status], [runner.EXIT_OK, "read_only_no_change"]);
    assert.deepEqual(captured.base_args, ["run", "Review HEAD", "--format", "json"]);
    assert.equal(captured.cwd, project);
  });

  it("test_auto_agent_and_model_are_forwarded", async () => {
    let res = await runMain([
      "--mode",
      "review",
      "--agent",
      "build",
      "--model",
      "custom/glm-5.4",
      "--auto",
    ]);
    assert.equal(res.code, runner.EXIT_OK);
    assert.deepEqual(res.captured.base_args, [
      "run",
      "Review HEAD",
      "--format",
      "json",
      "--dir",
      project,
      "--agent",
      "build",
      "--model",
      "custom/glm-5.4",
      "--auto",
    ]);

    res = await runMain(["--mode", "review", "--auto"], { dir_flag: false });
    assert.deepEqual(
      [res.code, res.captured.base_args, res.captured.cwd],
      [runner.EXIT_OK, ["run", "Review HEAD", "--format", "json", "--auto"], project],
    );
  });

  it("test_files_are_attached_before_the_double_dash_with_the_message_last", async () => {
    const notes = path.join(project, "notes.txt");
    fs.writeFileSync(notes, "notes\n", "utf8");
    const notesResolved = path.resolve(notes);

    let res = await runMain([
      "--mode",
      "review",
      "--file",
      brief,
      "--file",
      notes,
      "--auto",
    ]);
    assert.equal(res.code, runner.EXIT_OK);
    assert.deepEqual(res.captured.base_args, [
      "run",
      "--format",
      "json",
      "--dir",
      project,
      "--auto",
      "-f",
      brief,
      "-f",
      notesResolved,
      "--",
      "Review HEAD",
    ]);
    assert.equal(res.captured.cwd, null);

    res = await runMain(["--mode", "review", "--file", brief], { dir_flag: false });
    assert.deepEqual(
      [res.captured.base_args, res.captured.cwd],
      [["run", "--format", "json", "-f", brief, "--", "Review HEAD"], project],
    );
  });

  it("test_edit_mode_extends_the_message_slot_reported_by_the_builder", async () => {
    let res = await runMain(["--mode", "edit", "--file", brief, "--auto"], {
      dir_flag: false,
      review: false,
      task: "my-change",
      message: "Fix the bug",
    });
    assert.deepEqual([res.code, res.summary.status], [runner.EXIT_OK, "completed"]);
    const args: string[] = res.captured.base_args;
    const index: number = res.captured.message_index;
    assert.deepEqual(
      [index, res.captured.cwd, res.captured.task],
      [args.length - 1, project, "my-change"],
    );
    assert.deepEqual(args.slice(0, index), [
      "run",
      "--format",
      "json",
      "--auto",
      "-f",
      brief,
      "--",
    ]);
    assert.ok(args[index].startsWith("Fix the bug\n\nRun the explicit Shipwright verification steps."));
    assert.ok(args[index].includes(`node "${runner.CORE_PATH}"`));

    res = await runMain(["--mode", "edit"], {
      review: false,
      task: "my-change",
      message: "Fix the bug",
    });
    assert.equal(res.code, runner.EXIT_OK);
    assert.deepEqual(
      [res.captured.message_index, res.captured.base_args],
      [
        1,
        [
          "run",
          `Fix the bug\n\n${runner.verification_message([], project, "my-change")}`,
          "--format",
          "json",
          "--dir",
          project,
        ],
      ],
    );
  });

  it("test_wsl_windows_shim_hands_windows_paths_to_dir_and_files", async () => {
    const converted: string[] = [];
    const toWindows = (p: string): string => {
      converted.push(p);
      return `WIN:${p.replace(/\\/g, "/")}`;
    };

    const { code, summary, captured } = await runMain(
      ["--mode", "review", "--file", brief],
      { wsl: true, to_windows: toWindows },
    );
    assert.deepEqual([code, summary.status], [runner.EXIT_OK, "read_only_no_change"]);
    assert.deepEqual(converted, [project, brief]);
    assert.deepEqual(captured.base_args, [
      "run",
      "--format",
      "json",
      "--dir",
      `WIN:${project.replace(/\\/g, "/")}`,
      "-f",
      `WIN:${brief.replace(/\\/g, "/")}`,
      "--",
      "Review HEAD",
    ]);
    assert.equal(captured.cwd, null);
  });

  it("test_wsl_windows_shim_without_dir_flag_validates_the_drive_and_passes_cwd", async () => {
    const converted: string[] = [];
    const toWindows = (p: string): string => {
      converted.push(p);
      return `WIN:${p.replace(/\\/g, "/")}`;
    };

    const { code, captured } = await runMain(["--mode", "review"], {
      wsl: true,
      dir_flag: false,
      to_windows: toWindows,
    });
    assert.equal(code, runner.EXIT_OK);
    assert.deepEqual(converted, [project]);
    assert.deepEqual(captured.base_args, ["run", "Review HEAD", "--format", "json"]);
    assert.equal(captured.cwd, project);
  });

  it("test_wsl_windows_shim_rejects_a_project_off_the_windows_drives", async () => {
    const { code, summary, captured } = await runMain(["--mode", "review"], {
      wsl: true,
      to_windows: new Error("/home/u/repo is not a Windows drive path"),
    });
    assert.equal(code, runner.EXIT_USAGE);
    assert.deepEqual(summary, {
      ok: false,
      status: "invalid_input",
      error: "/home/u/repo is not a Windows drive path",
    });
    assert.deepEqual(captured, {});
  });
});

describe("EditResumeTests", () => {
  let tempDir: string;
  let project: string;
  let folders: string;
  let stateFile: string;
  let state: Record<string, any>;

  beforeEach(() => {
    runner.resetHooks();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sw-oc-resume-"));
    project = path.resolve(tempDir);
    folders = path.join(project, "logs");
    fs.mkdirSync(folders);
    stateFile = path.join(project, "state.json");
    fs.writeFileSync(stateFile, "{}", "utf8");
    state = {
      mode: "edit",
      checks: { unit: { required: true } },
      lifecycle: { status: "active", generation: 0 },
    };
  });

  afterEach(() => {
    runner.setCoreForTest(null);
    runner.resetHooks();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function resume(
    baseArgs: string[],
    messageIndex: number,
    cwd: string | null = null,
  ): Promise<{
    summary: Summary;
    code: number;
    calls: Array<{
      command: string[];
      args: string[];
      cwd: string | null;
      env: NodeJS.ProcessEnv;
      log: string;
    }>;
    finishCalls: number;
  }> {
    const calls: Array<{
      command: string[];
      args: string[];
      cwd: string | null;
      env: NodeJS.ProcessEnv;
      log: string;
    }> = [];
    const finishes = [
      { ok: false, reasons: ["unit check failed"] },
      { ok: true },
    ];
    let finishCalls = 0;

    runner.setCoreForTest(
      makeMockCore({
        state_path: () => stateFile,
        load_state: () => state,
        session_status: () => ({ state: "none" }),
        finish: () => {
          const next = finishes[finishCalls];
          finishCalls += 1;
          return next;
        },
      }),
    );

    runner.hooks.trace = async () => {};
    runner.hooks.lifecycle_result = async () => null;
    runner.hooks.continuation_scope_reasons = async () => [];
    runner.hooks.run_once = async (command, args, env, logPath, _timeout, callCwd) => {
      calls.push({ command, args: [...args], cwd: callCwd ?? null, env, log: logPath });
      return {
        returncode: 0,
        session_id: "ses_1",
        timed_out: false,
        log: logPath,
        duration_seconds: 0.1,
      };
    };

    const [summary, code] = await runner.run_edit(
      project,
      "my-change",
      FAKE_COMMAND,
      baseArgs,
      { PATH: "/usr/bin" },
      1,
      60.0,
      folders,
      { cwd, message_index: messageIndex },
    );
    return { summary, code, calls, finishCalls };
  }

  it("test_resume_replaces_the_message_slot_after_attached_files", async () => {
    const [baseArgs, messageIndex] = runner.build_run_args("Fix the bug", {
      dir_arg: "C:\\w",
      agent: "build",
      model: "custom/glm-5.4",
      auto: true,
      files: ["C:\\w\\brief.md", "C:\\w\\notes.md"],
    });
    const { summary, code, calls, finishCalls } = await resume(baseArgs, messageIndex, "C:\\w");
    assert.deepEqual(
      [code, summary.status, summary.session_id],
      [runner.EXIT_OK, "completed", "ses_1"],
    );
    assert.deepEqual(Object.keys(summary).sort(), SUMMARY_KEYS);
    assert.deepEqual(
      summary.attempts.map((a) => Object.keys(a).sort()),
      [ATTEMPT_KEYS, ATTEMPT_KEYS],
    );
    assert.deepEqual(
      summary.attempts.map((a) => a.resumed),
      [false, true],
    );
    assert.deepEqual(
      summary.attempts.map((a) => a.attempt),
      [1, 2],
    );

    const first = calls[0].args;
    const second = calls[1].args;
    assert.deepEqual(first, baseArgs);
    assert.deepEqual(first.slice(0, messageIndex), [
      "run",
      "--format",
      "json",
      "--dir",
      "C:\\w",
      "--agent",
      "build",
      "--model",
      "custom/glm-5.4",
      "--auto",
      "-f",
      "C:\\w\\brief.md",
      "-f",
      "C:\\w\\notes.md",
      "--",
    ]);
    assert.deepEqual(second, [
      ...first.slice(0, messageIndex - 1),
      "--session",
      "ses_1",
      "--",
      second[second.length - 1],
    ]);
    assert.ok(second.indexOf("--session") < second.indexOf("--"));
    assert.equal(second.indexOf("--") + 1, second.length - 1);
    assert.ok(second[second.length - 1].startsWith("Run the explicit Shipwright verification steps."));
    assert.ok(second[second.length - 1].includes("- unit check failed"));
    assert.ok(!second[second.length - 1].includes("Fix the bug"));
    assert.equal(second.length, first.length + 2);
    assert.deepEqual(
      calls.map((c) => c.cwd),
      ["C:\\w", "C:\\w"],
    );
    assert.deepEqual(
      calls.map((c) => c.log),
      [path.join(folders, "attempt-1.jsonl"), path.join(folders, "attempt-2.jsonl")],
    );
    assert.equal(baseArgs[messageIndex], "Fix the bug");
    assert.equal(finishCalls, 2);
  });

  it("test_resume_keeps_the_legacy_index_one_layout", async () => {
    const [baseArgs, messageIndex] = runner.build_run_args("Fix the bug", {
      dir_arg: "C:\\w",
    });
    assert.equal(messageIndex, 1);
    const { summary, code, calls } = await resume(baseArgs, messageIndex);
    assert.deepEqual([code, summary.status], [runner.EXIT_OK, "completed"]);
    assert.deepEqual(calls[0].args, ["run", "Fix the bug", "--format", "json", "--dir", "C:\\w"]);
    const second = calls[1].args;
    assert.deepEqual(second.slice(0, 3), ["run", "--session", "ses_1"]);
    assert.ok(second[3].startsWith("Run the explicit Shipwright verification steps."));
    assert.deepEqual(second.slice(4), ["--format", "json", "--dir", "C:\\w"]);
    assert.deepEqual(
      calls.map((c) => c.cwd),
      [null, null],
    );
  });
});

describe("ProcessTests", () => {
  let tempDir: string;
  let project: string;

  beforeEach(() => {
    runner.resetHooks();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sw-oc-proc-"));
    project = path.resolve(tempDir);
  });

  afterEach(() => {
    runner.setCoreForTest(null);
    runner.resetHooks();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("test_run_once_forwards_cwd_and_extracts_the_session_from_json_events", async () => {
    const log = path.join(project, "attempt-1.jsonl");
    const events = [
      '{"type":"step_start","timestamp":1,"sessionID":"ses_1","properties":{}}\n',
      "not json\n",
      '{"type":"text","properties":{"info":{"id":"ses_1"},"text":"done"}}\n',
    ];
    const spawnCalls: Array<{
      command: string[];
      args: string[];
      env: NodeJS.ProcessEnv;
      cwd: string | null;
    }> = [];
    runner.hooks.spawnProcess = (command, args, env, cwd) => {
      spawnCalls.push({ command, args, env, cwd });
      return fakeProcess(events);
    };

    let result = await runner.run_once(
      FAKE_COMMAND,
      ["run", "msg"],
      { PATH: "/usr/bin" },
      log,
      30.0,
      "C:\\w",
    );
    assert.equal(spawnCalls.length, 1);
    assert.deepEqual(spawnCalls[0], {
      command: FAKE_COMMAND,
      args: ["run", "msg"],
      env: { PATH: "/usr/bin" },
      cwd: "C:\\w",
    });
    assert.deepEqual(Object.keys(result).sort(), [
      "duration_seconds",
      "log",
      "returncode",
      "session_id",
      "timed_out",
    ]);
    assert.deepEqual(
      [result.returncode, result.session_id, result.timed_out, result.log],
      [0, "ses_1", false, log],
    );
    assert.equal(fs.readFileSync(log, "utf8"), events.join(""));

    runner.hooks.spawnProcess = (command, args, env, cwd) => {
      spawnCalls.push({ command, args, env, cwd });
      return fakeProcess([]);
    };
    result = await runner.run_once(
      FAKE_COMMAND,
      ["run", "msg"],
      {},
      path.join(project, "attempt-2.jsonl"),
      30.0,
    );
    assert.equal(spawnCalls[1].cwd, null);
    assert.equal(result.session_id, null);
  });

  it("test_run_review_forwards_cwd_and_keeps_its_summary", async () => {
    runner.setCoreForTest(makeMockCore({ current_snapshot: () => ({ dirty: [] }) }));
    const runOnceCalls: Array<{
      command: string[];
      args: string[];
      env: NodeJS.ProcessEnv;
      logPath: string;
      timeout: number;
      cwd: string | null | undefined;
    }> = [];
    runner.hooks.run_once = async (command, args, env, logPath, timeout, cwd) => {
      runOnceCalls.push({ command, args, env, logPath, timeout, cwd });
      return {
        returncode: 0,
        session_id: "ses_9",
        timed_out: false,
        log: "attempt-1.jsonl",
        duration_seconds: 0.2,
      };
    };

    const [summary, code] = await runner.run_review(
      project,
      "review-1",
      FAKE_COMMAND,
      ["run", "msg"],
      {},
      30.0,
      project,
      { cwd: "C:\\w" },
    );
    assert.equal(runOnceCalls.length, 1);
    assert.deepEqual(runOnceCalls[0], {
      command: FAKE_COMMAND,
      args: ["run", "msg"],
      env: {},
      logPath: path.join(project, "attempt-1.jsonl"),
      timeout: 30.0,
      cwd: "C:\\w",
    });
    assert.deepEqual(
      [code, summary.status, summary.session_id, summary.attempts[0].resumed],
      [runner.EXIT_OK, "read_only_no_change", "ses_9", false],
    );
    assert.deepEqual(Object.keys(summary).sort(), SUMMARY_KEYS);
  });

  it("test_session_ids_are_read_from_every_event_shape", () => {
    const events: unknown[] = [
      { type: "session", properties: { info: { id: "ses_a" } } },
      { type: "step_start", sessionID: "ses_b" },
      { type: "step_finish", session_id: "ses_c" },
      { type: "text", properties: { sessionID: "ses_d" } },
      { type: "text", properties: { session_id: "ses_e" } },
      { type: "tool_use", properties: { info: { sessionID: "ses_f" } } },
      { type: "text", properties: { info: { id: "ses_g" } } },
      { type: "step_start", properties: { part: { sessionID: "ses_h" } } },
      [{ type: "text", properties: { text: "no session" } }, { sessionID: "ses_i" }],
    ];
    assert.deepEqual(
      events.map((event) => runner.session_from(event)),
      ["ses_a", "ses_b", "ses_c", "ses_d", "ses_e", "ses_f", "ses_g", "ses_h", "ses_i"],
    );
  });

  it("test_events_without_a_session_or_past_the_depth_limit_return_none", () => {
    for (const value of [
      null,
      "text",
      7,
      [],
      {},
      { type: "step_start", properties: { text: "hi" } },
      { type: "text", sessionID: "" },
      { type: "text", sessionID: 42 },
    ]) {
      assert.equal(runner.session_from(value), null);
    }
    const edge: Record<string, any> = {};
    let current = edge;
    for (let i = 0; i < 8; i += 1) {
      current.nested = {};
      current = current.nested;
    }
    current.sessionID = "ses_edge";

    const deep: Record<string, any> = {};
    current = deep;
    for (let i = 0; i < 9; i += 1) {
      current.nested = {};
      current = current.nested;
    }
    current.sessionID = "ses_deep";

    assert.deepEqual(
      [runner.session_from(edge), runner.session_from(deep)],
      ["ses_edge", null],
    );
  });
});

describe("WslShimTests", () => {
  const SHIM = "/mnt/c/Users/x/AppData/Roaming/npm/opencode.cmd";
  const WINDOWS = "C:\\Users\\x\\AppData\\Roaming\\npm\\opencode.cmd";

  beforeEach(() => {
    runner.resetHooks();
  });

  afterEach(() => {
    runner.resetHooks();
  });

  it("test_is_wsl_requires_a_microsoft_kernel_outside_windows", () => {
    for (const [text, expected] of [
      ["Linux version 6.18.33.2-microsoft-standard-WSL2 (root@x) #1 SMP\n", true],
      ["Linux version 6.1.0 (gcc) #1\n", false],
    ] as const) {
      runner.hooks.getPlatform = () => "linux";
      runner.hooks.readProcVersion = () => text;
      assert.equal(runner.is_wsl(), expected, text);
    }
    runner.hooks.getPlatform = () => "linux";
    runner.hooks.readProcVersion = () => {
      throw new Error("no procfs");
    };
    assert.equal(runner.is_wsl(), false);

    runner.hooks.getPlatform = () => "win32";
    assert.equal(runner.is_wsl(), false);
  });

  it("test_to_windows_path_converts_drive_paths", () => {
    runner.hooks.which = () => null;
    assert.equal(runner.to_windows_path("/mnt/c/Users/x/wt"), "C:\\Users\\x\\wt");
    assert.equal(runner.to_windows_path("/mnt/d"), "D:\\");
    assert.equal(runner.to_windows_path("/mnt/e/deep/project"), "E:\\deep\\project");
    assert.throws(() => runner.to_windows_path("/home/u/repo"));
  });

  it("test_to_windows_path_prefers_wslpath_and_falls_back_to_the_drive_rule", () => {
    const calls: string[][] = [];
    let nextResult = completed("C:\\Users\\x\\wt\r\n");
    runner.hooks.which = () => "/usr/bin/wslpath";
    runner.hooks.subprocessRun = (cmd) => {
      calls.push(cmd);
      return nextResult;
    };

    assert.equal(runner.to_windows_path("/mnt/c/Users/x/wt"), "C:\\Users\\x\\wt");
    assert.deepEqual(calls, [["/usr/bin/wslpath", "-w", "/mnt/c/Users/x/wt"]]);

    nextResult = completed("", "wslpath failed", 1);
    assert.equal(runner.to_windows_path("/mnt/c/Users/x/wt"), "C:\\Users\\x\\wt");
  });

  it("test_wsl_batch_shim_runs_through_cmd_exe_with_a_windows_path", () => {
    runner.hooks.resolvePath = (p) => p;
    runner.hooks.is_wsl = () => true;
    runner.hooks.which = () => null;

    assert.deepEqual(runner.opencode_command(SHIM, ["--pure"]), [
      runner.CMD_EXE_FALLBACK,
      "/d",
      "/c",
      WINDOWS,
      "--pure",
    ]);
    assert.deepEqual(runner.opencode_command("opencode", []), ["opencode"]);
    assert.throws(() => runner.opencode_command("/home/u/opencode.cmd", []));
    assert.equal(runner.CMD_EXE_FALLBACK, "/mnt/c/Windows/System32/cmd.exe");

    const found: Record<string, string> = {
      opencode: SHIM,
      "cmd.exe": "/mnt/c/Windows/system32/cmd.exe",
    };
    runner.hooks.which = (name) => found[name] ?? null;
    assert.deepEqual(runner.opencode_command("opencode", ["--pure", "run"]), [
      "/mnt/c/Windows/system32/cmd.exe",
      "/d",
      "/c",
      WINDOWS,
      "--pure",
      "run",
    ]);
  });

  it("test_native_batch_shim_keeps_comspec_and_the_native_path", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sw-oc-shim-"));
    try {
      const shim = path.join(path.resolve(tempDir), "opencode.cmd");
      runner.hooks.is_wsl = () => false;
      runner.hooks.getEnv = () => ({ COMSPEC: "C:\\Windows\\system32\\cmd.exe" });
      runner.hooks.which = () => null;
      runner.hooks.to_windows_path = () => {
        throw new assert.AssertionError({ message: "native hosts keep native paths" });
      };

      assert.deepEqual(runner.opencode_command(shim, ["--pure"]), [
        "C:\\Windows\\system32\\cmd.exe",
        "/d",
        "/c",
        shim,
        "--pure",
      ]);
      assert.deepEqual(runner.opencode_command("runner.ts", ["run"]), [
        process.execPath,
        "runner.ts",
        "run",
      ]);
      assert.deepEqual(runner.opencode_command("opencode", []), ["opencode"]);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
