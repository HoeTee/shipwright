/** Use isolated Git history; no operations touch the caller's repository. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import * as cleanup from "./cleanup_merged_worktrees.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "cleanup_merged_worktrees.ts");
const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: "1" };
const LANDED = "1".repeat(40);
const WT_HEAD = "2".repeat(40);
const GIT_EXE_PREFIX = ["git.exe", "--no-optional-locks", "-C"];
const PORCELAIN = `worktree C:/repo\nHEAD ${LANDED}\nbranch refs/heads/main\n\nworktree C:/repo-wt/wt1\nHEAD ${WT_HEAD}\nbranch refs/heads/alpha\n\n`;
const TRANSIENT = "warning: failed to delete 'wt': Permission denied";

describe("WorktreeCleanupTests", () => {
  let stage: string;
  let destination: string;

  function git(worktree: string, ...args: string[]): string {
    const res = spawnSync("git", ["-C", worktree, ...args], {
      encoding: "utf8",
      windowsHide: true,
      env: ENV,
    });
    assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
    return (res.stdout ?? "").trim();
  }

  function worker(name: string, merge = true): string {
    const worktree = path.join(stage, name);
    git(destination, "worktree", "add", "-q", "-b", name, worktree, "HEAD");
    fs.writeFileSync(path.join(worktree, `${name}.txt`), `${name}\n`, "utf8");
    git(worktree, "add", ".");
    git(worktree, "commit", "-qm", `Deliver ${name}`);
    if (merge) {
      git(destination, "merge", "-q", "--no-edit", name);
    }
    return worktree;
  }

  function head(): string {
    return git(destination, "rev-parse", "HEAD");
  }

  function registered(): string[] {
    const listing = git(destination, "worktree", "list", "--porcelain");
    return listing
      .split(/\r?\n/)
      .filter((line) => line.startsWith("worktree "))
      .map((line) => cleanup.pathKey(line.slice("worktree ".length)));
  }

  function runCli(
    worktrees: string[],
    opts?: { dryRun?: boolean; branch?: string; landed?: string; destination?: string },
  ): { code: number | null; result: cleanup.CleanupResult } {
    const args = [
      SCRIPT,
      "--destination",
      opts?.destination ?? destination,
      "--branch",
      opts?.branch ?? "main",
      "--landed",
      opts?.landed ?? head(),
    ];
    for (const wt of worktrees) {
      args.push("--worktree", wt);
    }
    if (opts?.dryRun) {
      args.push("--dry-run");
    }
    const res = spawnSync(process.execPath, args, {
      encoding: "utf8",
      windowsHide: true,
      env: ENV,
    });
    let parsed: cleanup.CleanupResult;
    try {
      parsed = JSON.parse(res.stdout);
    } catch {
      assert.fail(`exit ${res.status}: ${res.stderr}`);
    }
    return { code: res.status, result: parsed };
  }

  function runMain(
    worktree: string,
    sideEffect: (command: string[], options: { stdio: "ignore-pipe" }) => cleanup.RunResult,
  ): { code: number; result: cleanup.CleanupResult; sleepCalls: number[] } {
    const argv = [
      "--destination",
      destination,
      "--branch",
      "main",
      "--landed",
      head(),
      "--worktree",
      worktree,
    ];
    let output = "";
    const sleepCalls: number[] = [];
    const code = cleanup.main(argv, {
      run: sideEffect,
      sleep: (seconds) => {
        sleepCalls.push(seconds);
      },
      writeStdout: (s) => {
        output += s;
      },
    });
    return { code, result: JSON.parse(output), sleepCalls };
  }

  beforeEach(() => {
    stage = fs.mkdtempSync(path.join(os.tmpdir(), "sw-cleanup-test-"));
    destination = path.join(stage, "destination");
    fs.mkdirSync(destination);
    git(destination, "init", "-q", "--initial-branch=main");
    git(destination, "config", "user.name", "Cleanup test");
    git(destination, "config", "user.email", "cleanup@example.invalid");
    fs.writeFileSync(path.join(destination, "product.txt"), "base\n", "utf8");
    git(destination, "add", ".");
    git(destination, "commit", "-qm", "base");
  });

  afterEach(() => {
    fs.rmSync(stage, { recursive: true, force: true });
  });

  it("merged clean worktrees are deleted and branch refs survive", () => {
    const heads: Record<string, string> = {};
    for (const name of ["alpha", "beta"]) {
      worker(name);
      heads[name] = git(destination, "rev-parse", name);
    }
    const landed = head();
    const { code, result } = runCli([path.join(stage, "alpha"), path.join(stage, "beta")], {
      landed,
    });
    assert.deepEqual([code, result.ok], [0, true]);
    assert.deepEqual(result.deleted, [path.join(stage, "alpha"), path.join(stage, "beta")]);
    assert.deepEqual(result.skipped, []);
    assert.deepEqual(result.would_delete, []);
    assert.equal(result.pruned, true);
    assert.equal(result.dry_run, false);
    assert.deepEqual(
      [result.destination, result.branch, result.landed],
      [fs.realpathSync(destination), "main", landed],
    );
    assert.equal(fs.existsSync(path.join(stage, "alpha")), false);
    assert.equal(fs.existsSync(path.join(stage, "beta")), false);
    assert.deepEqual(registered(), [cleanup.pathKey(destination)]);
    for (const [name, sha] of Object.entries(heads)) {
      assert.equal(git(destination, "rev-parse", name), sha);
    }
  });

  it("unmerged worktree is kept", () => {
    const wt = worker("alpha", false);
    const { code, result } = runCli([wt]);
    assert.deepEqual([code, result.ok], [0, true]);
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(result.skipped, [{ path: wt, reason: "not_merged_into_landed" }]);
    assert.equal(result.pruned, false);
    assert.equal(fs.statSync(wt).isDirectory(), true);
    assert.deepEqual(registered(), [cleanup.pathKey(destination), cleanup.pathKey(wt)]);
  });

  it("dirty or untracked worktrees are kept", () => {
    const edited = worker("edited");
    fs.writeFileSync(path.join(edited, "edited.txt"), "unsaved edit\n", "utf8");
    const staged = worker("staged");
    fs.writeFileSync(path.join(staged, "new.txt"), "staged\n", "utf8");
    git(staged, "add", "new.txt");
    const scratch = worker("scratch");
    fs.writeFileSync(path.join(scratch, "notes.txt"), "throwaway\n", "utf8");
    const { code, result } = runCli([edited, staged, scratch]);
    assert.deepEqual([code, result.ok], [0, true]);
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(
      result.skipped,
      [edited, staged, scratch].map((w) => ({ path: w, reason: "dirty_or_untracked_files" })),
    );
    for (const wt of [edited, staged, scratch]) {
      assert.equal(fs.statSync(wt).isDirectory(), true);
    }
    assert.equal(registered().length, 4);
  });

  it("destination and unregistered worktrees are never deleted", () => {
    const wt = worker("alpha");
    const stranger = path.join(stage, "stranger");
    fs.mkdirSync(stranger);
    fs.writeFileSync(path.join(stranger, "keep.txt"), "keep\n", "utf8");
    const landed = head();
    const { code, result } = runCli([destination, stranger, path.join(stage, "missing")], {
      landed,
    });
    assert.deepEqual([code, result.ok], [0, true]);
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(result.skipped, [
      { path: destination, reason: "destination_or_main_worktree" },
      { path: stranger, reason: "not_a_registered_worktree" },
      { path: path.join(stage, "missing"), reason: "not_a_registered_worktree" },
    ]);
    assert.equal(head(), landed);
    assert.equal(fs.statSync(path.join(destination, "product.txt")).isFile(), true);
    assert.equal(fs.statSync(path.join(stranger, "keep.txt")).isFile(), true);
    assert.deepEqual(registered(), [cleanup.pathKey(destination), cleanup.pathKey(wt)]);
  });

  it("main worktree is kept when a linked worktree is the destination", () => {
    const alpha = worker("alpha", false);
    const beta = worker("beta", false);
    git(alpha, "merge", "-q", "--no-edit", "beta");
    const landed = git(alpha, "rev-parse", "HEAD");
    const { code, result } = runCli([destination, beta], {
      landed,
      destination: alpha,
      branch: "alpha",
    });
    assert.deepEqual([code, result.ok], [0, true]);
    assert.deepEqual(result.deleted, [beta]);
    assert.deepEqual(result.skipped, [
      { path: destination, reason: "destination_or_main_worktree" },
    ]);
    assert.equal(fs.statSync(path.join(destination, "product.txt")).isFile(), true);
    assert.equal(fs.existsSync(beta), false);
  });

  it("locked worktree is kept", () => {
    const wt = worker("alpha");
    git(destination, "worktree", "lock", wt);
    const { code, result } = runCli([wt]);
    assert.deepEqual([code, result.ok], [0, true]);
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(result.skipped, [{ path: wt, reason: "worktree_locked" }]);
    assert.equal(fs.statSync(wt).isDirectory(), true);
    assert.equal(registered().length, 2);
  });

  it("prunable worktree is skipped", () => {
    const wt = worker("alpha");
    fs.rmSync(wt, { recursive: true, force: true });
    const { code, result } = runCli([wt]);
    assert.deepEqual([code, result.ok], [0, true]);
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(result.skipped, [{ path: wt, reason: "worktree_prunable" }]);
  });

  it("detached worktree at a landed ancestor is kept", () => {
    const wt = worker("alpha");
    git(wt, "checkout", "-q", "--detach", "HEAD");
    const landed = head();
    const { code, result } = runCli([wt], { landed });
    assert.deepEqual([code, result.ok], [0, true]);
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(result.skipped, [{ path: wt, reason: "detached_head" }]);
    assert.equal("errors" in result, false);
    assert.equal(result.pruned, false);
    assert.equal(fs.statSync(wt).isDirectory(), true);
    assert.equal(registered().length, 2);
  });

  it("unborn or orphan head worktrees are skipped cleanly", () => {
    const orphan = path.join(stage, "orphan");
    git(destination, "worktree", "add", "-q", orphan, "HEAD");
    git(orphan, "checkout", "-q", "--orphan", "orphan");
    const unborn = worker("unborn", false);
    git(unborn, "checkout", "-q", "--orphan", "unborn2");
    const porcelain = git(destination, "worktree", "list", "--porcelain");
    assert.equal(porcelain.split("HEAD " + "0".repeat(40)).length - 1, 2);
    const landed = head();
    const { code, result } = runCli([orphan, unborn], { landed });
    assert.deepEqual([code, result.ok], [0, true]);
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(result.skipped, [
      { path: orphan, reason: "not_merged_into_landed" },
      { path: unborn, reason: "not_merged_into_landed" },
    ]);
    assert.equal("errors" in result, false);
    assert.equal(result.pruned, false);
    assert.equal(fs.statSync(orphan).isDirectory(), true);
    assert.equal(fs.statSync(unborn).isDirectory(), true);
    assert.equal(registered().length, 3);
  });

  it("missing or invalid porcelain heads never reach the ancestry check", () => {
    const wt = worker("alpha");
    const sha = git(destination, "rev-parse", "alpha");
    for (const badHead of ["", "HEAD not-a-sha\n"]) {
      const calls: string[][] = [];
      const { code, result } = runMain(wt, (command) => {
        const done = cleanup.defaultRun(command);
        if (command.includes("list")) {
          done.stdout = done.stdout.replace(
            `HEAD ${sha}\nbranch refs/heads/alpha`,
            `${badHead}branch refs/heads/alpha`,
          );
        }
        calls.push(command);
        return done;
      });
      assert.deepEqual([code, result.ok, result.deleted], [0, true, []], JSON.stringify(badHead));
      assert.deepEqual(
        result.skipped,
        [{ path: wt, reason: "not_merged_into_landed" }],
        JSON.stringify(badHead),
      );
      assert.deepEqual(
        calls.filter((cmd) => cmd.includes("merge-base")),
        [],
        JSON.stringify(badHead),
      );
      assert.equal(fs.statSync(wt).isDirectory(), true);
    }
    assert.equal(registered().length, 2);
  });

  it("dry run reports eligible worktrees without deleting", () => {
    const merged = worker("alpha");
    const unmerged = worker("beta", false);
    const landed = head();
    const { code, result } = runCli([merged, unmerged], { dryRun: true, landed });
    assert.deepEqual([code, result.ok], [0, true]);
    assert.equal(result.dry_run, true);
    assert.deepEqual(result.would_delete, [merged]);
    assert.deepEqual(result.skipped, [{ path: unmerged, reason: "not_merged_into_landed" }]);
    assert.deepEqual(result.deleted, []);
    assert.equal(result.pruned, false);
    assert.equal(fs.statSync(merged).isDirectory(), true);
    assert.equal(registered().length, 3);
  });

  it("destination mismatches fail closed", () => {
    const wt = worker("alpha");
    const landed = head();
    const cases: Array<[string, string, string | undefined, string]> = [
      ["release", landed, undefined, "destination_branch_mismatch"],
      ["main", "3".repeat(40), undefined, "destination_head_mismatch"],
      ["main", landed.slice(0, 7), undefined, "full_commit_pins_required"],
      ["main", landed, path.join(stage, "missing"), "destination_not_found"],
      ["main", landed, path.join("relative", "destination"), "explicit_destination_required"],
      ["main", landed, stage, "destination_is_not_worktree_root"],
    ];
    for (const [branch, sha, dest, reason] of cases) {
      const { code, result } = runCli([wt], { branch, landed: sha, destination: dest });
      assert.deepEqual([code, result.ok, result.reason], [1, false, reason], reason);
      assert.deepEqual(result.deleted, [], reason);
      assert.deepEqual(
        result.skipped,
        [{ path: wt, reason: "destination_validation_failed" }],
        reason,
      );
      assert.equal(fs.statSync(wt).isDirectory(), true, reason);
    }
    assert.equal(registered().length, 2);
  });

  it("transient removal failure retries once then reports it", () => {
    const wt = worker("alpha");
    const attempts: string[][] = [];
    const { code, result, sleepCalls } = runMain(wt, (command) => {
      if (command.includes("remove")) {
        attempts.push(command);
        return { status: 1, stdout: "", stderr: TRANSIENT };
      }
      return cleanup.defaultRun(command);
    });
    assert.deepEqual([code, result.ok, result.deleted, result.pruned], [1, false, [], false]);
    assert.deepEqual(result.errors, [
      { path: wt, error: "worktree_remove_failed", detail: TRANSIENT },
    ]);
    assert.equal(attempts.length, 2);
    assert.deepEqual(sleepCalls, [cleanup.RETRY_SECONDS]);
    assert.equal(fs.statSync(wt).isDirectory(), true);
    assert.equal(registered().length, 2);
  });

  it("non transient removal failure is not retried", () => {
    const wt = worker("alpha");
    const attempts: string[][] = [];
    const { code, result, sleepCalls } = runMain(wt, (command) => {
      if (command.includes("remove")) {
        attempts.push(command);
        return { status: 128, stdout: "", stderr: "fatal: not a working tree" };
      }
      return cleanup.defaultRun(command);
    });
    assert.deepEqual([code, result.ok], [1, false]);
    assert.deepEqual(
      (result.errors ?? []).map((e) => e.error),
      ["worktree_remove_failed"],
    );
    assert.equal(attempts.length, 1);
    assert.deepEqual(sleepCalls, []);
  });

  it("empty leftover directory is removed once git forgets the worktree", () => {
    const wt = worker("alpha");
    const attempts: string[][] = [];
    const { code, result } = runMain(wt, (command) => {
      if (!command.includes("remove")) {
        return cleanup.defaultRun(command);
      }
      attempts.push(command);
      if (attempts.length === 1) {
        cleanup.defaultRun(command);
        fs.mkdirSync(wt);
      }
      return { status: 1, stdout: "", stderr: TRANSIENT };
    });
    assert.deepEqual([code, result.ok, result.deleted, result.pruned], [0, true, [wt], true]);
    assert.equal("errors" in result, false);
    assert.equal(fs.existsSync(wt), false);
    assert.deepEqual(registered(), [cleanup.pathKey(destination)]);
  });

  it("leftover content is reported and never deleted", () => {
    const wt = worker("alpha");
    const attempts: string[][] = [];
    const { code, result } = runMain(wt, (command) => {
      if (!command.includes("remove")) {
        return cleanup.defaultRun(command);
      }
      attempts.push(command);
      if (attempts.length === 1) {
        cleanup.defaultRun(command);
        fs.mkdirSync(wt);
        fs.writeFileSync(path.join(wt, "artifact.bin"), "build output\n", "utf8");
      }
      return { status: 1, stdout: "", stderr: TRANSIENT };
    });
    assert.deepEqual([code, result.ok, result.deleted, result.pruned], [1, false, [], false]);
    assert.deepEqual(result.errors, [{ path: wt, error: "directory_left_behind" }]);
    assert.equal(fs.readFileSync(path.join(wt, "artifact.bin"), "utf8"), "build output\n");
  });
});

describe("CrossHostGitTests", () => {
  let tempDir: string;
  let destination: string;
  let requested: string;

  function makeOutputs(
    status: [string, number] = ["", 0],
  ): Array<[string[], [number, string, string]]> {
    const home = "C:\\repo";
    return [
      [[home, "rev-parse", "--show-toplevel"], [0, "C:/repo\r\n", ""]],
      [[home, "branch", "--show-current"], [0, "main\r\n", ""]],
      [[home, "rev-parse", "HEAD"], [0, `${LANDED}\r\n`, ""]],
      [[home, "worktree", "list", "--porcelain"], [0, PORCELAIN, ""]],
      [[home, "merge-base", "--is-ancestor", WT_HEAD, LANDED], [0, "", ""]],
      [
        ["C:/repo-wt/wt1", "status", "--porcelain", "--untracked-files=all"],
        [status[1], status[0], ""],
      ],
      [[home, "worktree", "remove", "--force", "C:/repo-wt/wt1"], [0, "", ""]],
      [[home, "worktree", "prune"], [0, "", ""]],
    ];
  }

  function makeCrossHostDeps(
    entries: Array<[string[], [number, string, string]]>,
  ): {
    deps: cleanup.CleanupDeps;
    toWindowsCalls: string[];
    runCalls: Array<{ command: string[]; options: { stdio: "ignore-pipe" } }>;
  } {
    const map = new Map(entries.map(([k, v]) => [k.join("\u0000"), v]));
    const toWindowsCalls: string[] = [];
    const runCalls: Array<{ command: string[]; options: { stdio: "ignore-pipe" } }> = [];
    const deps: cleanup.CleanupDeps = {
      isWsl: () => true,
      resolveGitExe: () => "git.exe",
      toWindowsPath: (p) => {
        toWindowsCalls.push(p);
        return "C:\\repo";
      },
      fromWindowsPath: (text) => (text === "C:/repo" ? destination : requested),
      run: (command, options) => {
        runCalls.push({ command, options });
        const hit = map.get(command.slice(3).join("\u0000"));
        assert.ok(hit !== undefined, `Unexpected command: ${command.join(" ")}`);
        return { status: hit[0], stdout: hit[1], stderr: hit[2] };
      },
    };
    return { deps, toWindowsCalls, runCalls };
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sw-cleanup-cross-"));
    destination = path.join(tempDir, "wt1");
    fs.mkdirSync(destination);
    fs.writeFileSync(
      path.join(destination, ".git"),
      "gitdir: C:/repo/.git/worktrees/wt1\n",
      "utf8",
    );
    requested = path.join(tempDir, "wt2");
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("wsl uses git.exe for windows created worktrees", () => {
    const outputs = makeOutputs();
    const { deps, toWindowsCalls, runCalls } = makeCrossHostDeps(outputs);
    const result = cleanup.cleanup(destination, "main", LANDED, [requested], false, deps);
    assert.deepEqual(result, {
      ok: true,
      destination: fs.realpathSync(destination),
      branch: "main",
      landed: LANDED,
      dry_run: false,
      deleted: [requested],
      skipped: [],
      would_delete: [],
      pruned: true,
    });
    assert.deepEqual(toWindowsCalls, [fs.realpathSync(destination)]);
    assert.deepEqual(
      runCalls.map((c) => c.command.slice(3)),
      outputs.map(([k]) => k),
    );
    for (const call of runCalls) {
      assert.deepEqual(call.command.slice(0, 3), GIT_EXE_PREFIX);
      assert.deepEqual(call.options, { stdio: "ignore-pipe" });
    }
  });

  it("wsl git.exe skips a dirty windows worktree", () => {
    const outputs = makeOutputs([" M feature.txt\n", 0]);
    const { deps, runCalls } = makeCrossHostDeps(outputs);
    const result = cleanup.cleanup(destination, "main", LANDED, [requested], false, deps);
    assert.deepEqual([result.ok, result.deleted, result.pruned], [true, [], false]);
    assert.deepEqual(result.skipped, [{ path: requested, reason: "dirty_or_untracked_files" }]);
    assert.equal(runCalls.length, 6);
  });

  it("missing git.exe fails closed", () => {
    let runCalled = false;
    const result = cleanup.cleanup(destination, "main", LANDED, [requested], false, {
      isWsl: () => true,
      resolveGitExe: () => null,
      run: () => {
        runCalled = true;
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    assert.deepEqual([result.ok, result.reason], [false, "git_exe_required"]);
    assert.deepEqual(result.skipped, [
      { path: requested, reason: "destination_validation_failed" },
    ]);
    assert.equal(runCalled, false);
  });

  it("wsl keeps native git for a linux created destination", () => {
    fs.writeFileSync(
      path.join(destination, ".git"),
      "gitdir: /home/u/repo/.git/worktrees/wt1\n",
      "utf8",
    );
    let resolveCalled = false;
    const runCalls: string[][] = [];
    const result = cleanup.cleanup(
      destination,
      "main",
      LANDED,
      [path.join(destination, "wt2")],
      false,
      {
        isWsl: () => true,
        resolveGitExe: () => {
          resolveCalled = true;
          return "git.exe";
        },
        run: (command) => {
          runCalls.push(command);
          return { status: 128, stdout: "", stderr: "fatal: not a git repository" };
        },
      },
    );
    assert.deepEqual([result.ok, result.reason], [false, "destination_is_not_worktree_root"]);
    assert.equal(resolveCalled, false);
    assert.equal(runCalls.length, 1);
    assert.deepEqual(runCalls[0], [
      "git",
      "--no-optional-locks",
      "-C",
      fs.realpathSync(destination),
      "rev-parse",
      "--show-toplevel",
    ]);
  });

  it("is_wsl requires a microsoft kernel outside windows", () => {
    for (const [text, expected] of [
      ["Linux version 6.18.33.2-microsoft-standard-WSL2 (root@x) #1 SMP\n", true],
      ["Linux version 6.1.0 (gcc) #1\n", false],
    ] as const) {
      assert.equal(
        cleanup.isWsl({ platform: "linux", readText: () => text }),
        expected,
        text,
      );
    }
    assert.equal(cleanup.isWsl({ platform: "win32" }), false);
  });

  it("windows gitdir is detected only in wsl", () => {
    const cases: Array<[string, boolean]> = [
      ["gitdir: C:/repo/.git/worktrees/wt1\n", true],
      ["gitdir: C:\\repo\\.git\\worktrees\\wt1\n", true],
      ["gitdir: /home/u/repo/.git/worktrees/wt1\n", false],
      ["gitdir: /mnt/c/repo/.git/worktrees/wt1\n", false],
    ];
    for (const [text, expected] of cases) {
      fs.writeFileSync(path.join(destination, ".git"), text, "utf8");
      assert.equal(cleanup.needsWindowsGit(destination, { isWsl: () => true }), expected, text);
    }
    fs.unlinkSync(path.join(destination, ".git"));
    assert.equal(cleanup.needsWindowsGit(destination, { isWsl: () => true }), false);
    fs.writeFileSync(
      path.join(destination, ".git"),
      "gitdir: C:/repo/.git/worktrees/wt1\n",
      "utf8",
    );
    assert.equal(cleanup.needsWindowsGit(destination, { isWsl: () => false }), false);
  });

  it("main repository gitdir files reveal windows created worktrees", () => {
    const gitDir = path.join(destination, ".git");
    fs.unlinkSync(gitDir);
    for (const name of ["wt1", "wt2"]) {
      fs.mkdirSync(path.join(gitDir, "worktrees", name), { recursive: true });
    }
    const linux = path.join(gitDir, "worktrees", "wt1", "gitdir");
    const windows = path.join(gitDir, "worktrees", "wt2", "gitdir");
    fs.writeFileSync(linux, "/home/u/wt1/.git\n", "utf8");

    assert.equal(cleanup.needsWindowsGit(destination, { isWsl: () => true }), false);
    fs.writeFileSync(windows, "C:/Users/example/wt1/.git\n", "utf8");
    assert.equal(cleanup.needsWindowsGit(destination, { isWsl: () => true }), true);
    fs.writeFileSync(windows, "C:\\Users\\example\\wt1\\.git\r\n", "utf8");
    assert.equal(cleanup.needsWindowsGit(destination, { isWsl: () => true }), true);
    fs.writeFileSync(windows, "//wsl.localhost/Ubuntu/home/u/wt2/.git\n", "utf8");
    assert.equal(cleanup.needsWindowsGit(destination, { isWsl: () => true }), false);

    fs.writeFileSync(windows, "C:/Users/example/wt1/.git\n", "utf8");
    assert.equal(cleanup.needsWindowsGit(destination, { isWsl: () => false }), false);
  });

  it("path_key folds drive paths only under wsl", () => {
    for (const wsl of [true, false]) {
      const deps: cleanup.CleanupDeps = {
        platform: "linux",
        abspath: (t) => t,
        realpath: (t) => t,
        normcase: (t) => t,
        isWsl: () => wsl,
      };
      assert.equal(
        cleanup.pathKey("/mnt/c/Users/Example/WT", deps),
        wsl ? "/mnt/c/users/example/wt" : "/mnt/c/Users/Example/WT",
      );
      assert.equal(
        cleanup.pathKey("/mnt/d/Repo", deps),
        wsl ? "/mnt/d/repo" : "/mnt/d/Repo",
      );
      assert.equal(cleanup.pathKey("/home/u/Repo", deps), "/home/u/Repo");
    }
  });

  it("drive paths convert between wsl and windows", () => {
    const noWslpath = { which: () => null };
    assert.equal(cleanup.toWindowsPath("/mnt/c/Users/x/wt", noWslpath), "C:\\Users\\x\\wt");
    assert.equal(cleanup.toWindowsPath("/mnt/d", noWslpath), "D:\\");
    assert.equal(cleanup.fromWindowsPath("C:/Users/x/wt"), "/mnt/c/Users/x/wt");
    assert.equal(cleanup.fromWindowsPath("C:\\Users\\x\\wt\r\n"), "/mnt/c/Users/x/wt");
    assert.equal(cleanup.fromWindowsPath("D:"), "/mnt/d/");
    assert.equal(
      cleanup.fromWindowsPath(cleanup.toWindowsPath("/mnt/c/Users/x/wt", noWslpath)),
      "/mnt/c/Users/x/wt",
    );
    assert.throws(() => cleanup.toWindowsPath("/home/u/repo", noWslpath));
    assert.throws(() => cleanup.fromWindowsPath("//wsl.localhost/Ubuntu/home/u/repo"));
  });

  it("wslpath converts when available and the drive rule is the fallback", () => {
    const calls: Array<{ command: string[]; options: { stdio: "ignore-pipe" } }> = [];
    let nextResult: cleanup.RunResult = { status: 0, stdout: "C:\\Users\\x\\wt\r\n", stderr: "" };
    const deps: cleanup.CleanupDeps = {
      which: () => "/usr/bin/wslpath",
      run: (command, options) => {
        calls.push({ command, options });
        return nextResult;
      },
    };
    assert.equal(cleanup.toWindowsPath("/mnt/c/Users/x/wt", deps), "C:\\Users\\x\\wt");
    assert.deepEqual(calls, [
      {
        command: ["/usr/bin/wslpath", "-w", "/mnt/c/Users/x/wt"],
        options: { stdio: "ignore-pipe" },
      },
    ]);
    nextResult = { status: 1, stdout: "", stderr: "wslpath failed" };
    assert.equal(cleanup.toWindowsPath("/mnt/c/Users/x/wt", deps), "C:\\Users\\x\\wt");
    assert.equal(
      cleanup.toWindowsPath("/mnt/c/Users/x/wt", { which: () => null }),
      "C:\\Users\\x\\wt",
    );
  });

  it("git.exe comes from path or the standard install", () => {
    assert.equal(
      cleanup.resolveGitExe({ which: () => "/mnt/c/Program Files/Git/cmd/git.exe" }),
      "/mnt/c/Program Files/Git/cmd/git.exe",
    );
    for (const [present, expected] of [
      [true, cleanup.GIT_EXE_FALLBACK],
      [false, null],
    ] as const) {
      assert.equal(
        cleanup.resolveGitExe({ which: () => null, isFile: () => present }),
        expected,
      );
    }
  });

  it("porcelain entries carry lock and prunable state", () => {
    const text =
      PORCELAIN +
      `worktree C:/wt/locked\nHEAD ${WT_HEAD}\nlocked initializing\n` +
      "prunable gitdir file points to non-existent location\n\n" +
      `worktree C:/wt/detached\nHEAD ${WT_HEAD}\ndetached\nlocked\n\n`;
    assert.deepEqual(cleanup.parseWorktrees(text), [
      { path: "C:/repo", head: LANDED, branch: "refs/heads/main", locked: false, prunable: false },
      {
        path: "C:/repo-wt/wt1",
        head: WT_HEAD,
        branch: "refs/heads/alpha",
        locked: false,
        prunable: false,
      },
      { path: "C:/wt/locked", head: WT_HEAD, branch: "", locked: true, prunable: true },
      { path: "C:/wt/detached", head: WT_HEAD, branch: "", locked: true, prunable: false },
    ]);
  });
});
