/** Use isolated Git history; no operations touch the caller's repository. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  GIT_EXE_FALLBACK,
  allowed,
  changedPaths,
  commit,
  git,
  isWsl,
  main,
  needsWindowsGit,
  resolveGitExe,
  toWindowsPath,
} from "./check_scope.ts";
import type { RunResult, ScopeDeps } from "./check_scope.ts";

const SHA = "1".repeat(40);

function runGit(repo: string, ...args: string[]): string {
  const res = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" },
  });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.trim();
}

function withGitRepo(fn: (repo: string, base: string) => void): void {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-scope-test-"));
  try {
    runGit(repo, "init", "-q");
    runGit(repo, "config", "user.name", "Scope test");
    runGit(repo, "config", "user.email", "scope@example.invalid");
    fs.writeFileSync(path.join(repo, "allowed.txt"), "base", "utf8");
    runGit(repo, "add", ".");
    runGit(repo, "commit", "-qm", "base");
    const base = runGit(repo, "rev-parse", "HEAD");
    fn(repo, base);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

function runScope(repo: string, base: string, ...allow: string[]): [number, Record<string, unknown>] {
  const argv = ["--repo", repo, "--baseline", base, "--candidate", "HEAD"];
  for (const entry of allow) {
    argv.push("--allow", entry);
  }
  let output = "";
  const code = main(argv, {}, (chunk) => {
    output += chunk;
  });
  return [code, JSON.parse(output) as Record<string, unknown>];
}

test("committed outside file is visible in clean worktree", () => {
  withGitRepo((repo, base) => {
    fs.writeFileSync(path.join(repo, "outside file.txt"), "outside", "utf8");
    runGit(repo, "add", ".");
    runGit(repo, "commit", "-qm", "candidate");
    assert.equal(runGit(repo, "status", "--porcelain"), "");
    const [, , paths] = changedPaths(repo, base, "HEAD");
    assert.deepEqual(paths, ["outside file.txt"]);
    assert.equal(allowed(paths[0], ["allowed.txt"]), false);
  });
});

test("staged, unstaged, untracked, deleted and renamed paths are captured", () => {
  withGitRepo((repo, base) => {
    runGit(repo, "mv", "allowed.txt", "renamed file.txt");
    fs.writeFileSync(path.join(repo, "renamed file.txt"), "unstaged", "utf8");
    fs.writeFileSync(path.join(repo, "untracked.txt"), "new", "utf8");
    const [, , paths] = changedPaths(repo, base, "HEAD");
    assert.deepEqual(paths, ["allowed.txt", "renamed file.txt", "untracked.txt"]);
  });
});

test("staged change is visible even if unstaged reverts it", () => {
  withGitRepo((repo, base) => {
    fs.writeFileSync(path.join(repo, "allowed.txt"), "staged", "utf8");
    runGit(repo, "add", ".");
    fs.writeFileSync(path.join(repo, "allowed.txt"), "base", "utf8");
    assert.deepEqual(changedPaths(repo, base, "HEAD")[2], ["allowed.txt"]);
  });
});

test("missing baseline and moved candidate fail", () => {
  withGitRepo((repo, base) => {
    assert.throws(() => changedPaths(repo, "missing", "HEAD"));
    runGit(repo, "commit", "--allow-empty", "-qm", "new head");
    assert.throws(() => changedPaths(repo, base, base));
  });
});

test("in-scope directory does not match sibling prefix", () => {
  assert.equal(allowed("src/a.py", ["src/"]), true);
  assert.equal(allowed("src-extra/a.py", ["src/"]), false);
});

test("directory allow entry without trailing slash matches only its contents", () => {
  assert.equal(allowed("internal/server", ["internal/server"]), true);
  assert.equal(allowed("internal/server/app.py", ["internal/server"]), true);
  assert.equal(allowed("internal/server/sub/deep.go", ["internal/server"]), true);
  assert.equal(allowed("internal/server2/app.py", ["internal/server"]), false);
  assert.equal(allowed("internal/serve/app.py", ["internal/server"]), false);
  assert.equal(allowed("internal", ["internal/server"]), false);
});

test("literal file and glob entries keep their meaning", () => {
  assert.equal(allowed("allowed.txt", ["allowed.txt"]), true);
  assert.equal(allowed("outside file.txt", ["allowed.txt"]), false);
  assert.equal(allowed("internal/server/app.py", ["internal/server/*.py"]), true);
  assert.equal(allowed("internal/server/app.go", ["internal/server/*.py"]), false);
  assert.equal(allowed("internal/server2/app.py", ["internal/server?/*.py"]), true);
  assert.equal(allowed("internal/server/app.py", ["*.py"]), true);
  assert.equal(allowed("internal/server/app.py", ["[a-z]pp.py"]), false);
});

test("CLI directory allow entry matches files inside and rejects sibling prefix", () => {
  withGitRepo((repo, base) => {
    for (const name of ["internal/server/app.py", "internal/server2/app.py"]) {
      fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
      fs.writeFileSync(path.join(repo, name), "x", "utf8");
    }
    runGit(repo, "add", ".");
    runGit(repo, "commit", "-qm", "candidate");

    let [code, result] = runScope(repo, base, "internal/server");
    assert.deepEqual([code, result.outside_scope], [1, ["internal/server2/app.py"]]);

    [code, result] = runScope(repo, base, "internal/server", "internal/server2");
    assert.deepEqual([code, result.outside_scope], [0, []]);

    [code, result] = runScope(repo, base, "internal/server/");
    assert.deepEqual([code, result.outside_scope], [1, ["internal/server2/app.py"]]);

    [code, result] = runScope(repo, base, "internal");
    assert.deepEqual([code, result.outside_scope], [0, []]);
  });
});

test("CLI rejects absolute, drive, and parent entries", () => {
  withGitRepo((repo, base) => {
    for (const entry of [
      "/etc/passwd",
      "\\share\\repo",
      "C:/foo",
      "D:\\foo",
      "..",
      "internal/../server",
    ]) {
      const [code, result] = runScope(repo, base, entry);
      assert.deepEqual(
        [code, result],
        [2, { error: "scope entries must stay relative to the repository" }],
        entry,
      );
    }
  });
});

test("isWsl requires a microsoft kernel outside Windows", () => {
  const cases: Array<[string, boolean]> = [
    ["Linux version 6.18.33.2-microsoft-standard-WSL2 (root@x) #1 SMP\n", true],
    ["Linux version 6.1.0 (gcc) #1\n", false],
    ["MICROSOFT\n", true],
  ];
  for (const [text, expected] of cases) {
    assert.equal(isWsl({ platform: "linux", readFileText: () => text }), expected, text);
  }
  assert.equal(
    isWsl({
      platform: "linux",
      readFileText: () => {
        throw new Error("ENOENT");
      },
    }),
    false,
  );
  let readCalled = false;
  assert.equal(
    isWsl({
      platform: "win32",
      readFileText: () => {
        readCalled = true;
        return "microsoft";
      },
    }),
    false,
  );
  assert.equal(readCalled, false);
});

test("windows gitdir is detected only in WSL", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-wsl-test-"));
  try {
    const repo = path.join(temp, "wt1");
    fs.mkdirSync(repo);
    const cases: Array<[string, boolean]> = [
      ["gitdir: C:/repo/.git/worktrees/wt1\n", true],
      ["gitdir: C:\\repo\\.git\\worktrees\\wt1\n", true],
      ["gitdir: /home/u/repo/.git/worktrees/wt1\n", false],
      ["gitdir: /mnt/c/repo/.git/worktrees/wt1\n", false],
    ];
    for (const [text, expected] of cases) {
      fs.writeFileSync(path.join(repo, ".git"), text, "utf8");
      assert.equal(needsWindowsGit(repo, { isWslFn: () => true }), expected, text);
    }
    fs.unlinkSync(path.join(repo, ".git"));
    fs.mkdirSync(path.join(repo, ".git"));
    assert.equal(needsWindowsGit(repo, { isWslFn: () => true }), false);
    fs.rmdirSync(path.join(repo, ".git"));
    assert.equal(needsWindowsGit(repo, { isWslFn: () => true }), false);

    fs.writeFileSync(path.join(repo, ".git"), "gitdir: C:/repo/.git/worktrees/wt1\n", "utf8");
    assert.equal(needsWindowsGit(repo, { isWslFn: () => false }), false);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("wslpath converts when available and drive rule is fallback", () => {
  const calls: Array<{ command: string; args: readonly string[]; text?: boolean }> = [];
  let nextResult: RunResult = { status: 0, stdout: "C:\\Users\\x\\wt\r\n", stderr: "" };
  const depsWithWslpath: ScopeDeps = {
    which: () => "/usr/bin/wslpath",
    runCommand: (command, args, opts) => {
      calls.push({ command, args, text: opts.text });
      return nextResult;
    },
  };
  assert.equal(toWindowsPath("/mnt/c/Users/x/wt", depsWithWslpath), "C:\\Users\\x\\wt");
  assert.deepEqual(calls, [
    { command: "/usr/bin/wslpath", args: ["-w", "/mnt/c/Users/x/wt"], text: true },
  ]);

  nextResult = { status: 1, stdout: "", stderr: "wslpath failed" };
  assert.equal(toWindowsPath("/mnt/c/Users/x/wt", depsWithWslpath), "C:\\Users\\x\\wt");

  const depsWithoutWslpath: ScopeDeps = { which: () => null };
  assert.equal(toWindowsPath("/mnt/c/Users/x/wt", depsWithoutWslpath), "C:\\Users\\x\\wt");
  assert.equal(toWindowsPath("/mnt/d", depsWithoutWslpath), "D:\\");
  assert.throws(() => toWindowsPath("/home/u/repo", depsWithoutWslpath));
});

test("git.exe comes from PATH or the standard install", () => {
  assert.equal(
    resolveGitExe({ which: () => "/mnt/c/Program Files/Git/cmd/git.exe" }),
    "/mnt/c/Program Files/Git/cmd/git.exe",
  );
  assert.equal(resolveGitExe({ which: () => null, isFile: () => true }), GIT_EXE_FALLBACK);
  assert.equal(resolveGitExe({ which: () => null, isFile: () => false }), null);
});

test("WSL worktree pointing at a Windows drive uses git.exe", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-wsl-git-"));
  try {
    const repo = path.join(temp, "wt1");
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, ".git"), "gitdir: C:/repo/.git/worktrees/wt1\n", "utf8");
    const commands: string[][] = [];
    let convertCount = 0;
    const deps: ScopeDeps = {
      isWslFn: () => true,
      resolveGitExeFn: () => "git.exe",
      toWindowsPathFn: () => {
        convertCount += 1;
        return "C:\\worktrees\\wt1";
      },
      runCommand: (command, args) => {
        commands.push([command, ...args]);
        return { status: 0, stdout: Buffer.from("abc\r\n"), stderr: Buffer.alloc(0) };
      },
    };
    assert.deepEqual(git(repo, ["rev-parse", "HEAD"], deps), Buffer.from("abc\r\n"));
    assert.equal(commit(repo, "HEAD", deps), "abc");
    assert.deepEqual(commands, [
      ["git.exe", "-C", "C:\\worktrees\\wt1", "rev-parse", "HEAD"],
      ["git.exe", "-C", "C:\\worktrees\\wt1", "rev-parse", "--verify", "--end-of-options", "HEAD^{commit}"],
    ]);
    assert.equal(convertCount, 2);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("Linux worktree keeps the native git", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-linux-git-"));
  try {
    const repo = path.join(temp, "wt1");
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, ".git"), "gitdir: /home/u/repo/.git/worktrees/wt1\n", "utf8");
    const commands: string[][] = [];
    const deps: ScopeDeps = {
      isWslFn: () => true,
      runCommand: (command, args) => {
        commands.push([command, ...args]);
        return { status: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
      },
    };
    git(repo, ["status", "--porcelain"], deps);
    assert.deepEqual(commands, [["git", "-C", repo, "status", "--porcelain"]]);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("missing git.exe for a Windows worktree fails closed", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-nogitexe-"));
  try {
    const repo = path.join(temp, "wt1");
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, ".git"), "gitdir: C:/repo/.git/worktrees/wt1\n", "utf8");
    let called = false;
    const deps: ScopeDeps = {
      isWslFn: () => true,
      resolveGitExeFn: () => null,
      runCommand: () => {
        called = true;
        return { status: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
      },
    };
    assert.throws(() => git(repo, ["rev-parse", "HEAD"], deps), /git\.exe/);
    assert.equal(called, false);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("changedPaths strips carriage returns from git.exe output", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-crlf-git-"));
  try {
    const repo = path.join(temp, "wt1");
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, ".git"), "gitdir: C:/repo/.git/worktrees/wt1\n", "utf8");
    const outputs = new Map<string, Buffer>([
      ["rev-parse --verify --end-of-options HEAD^{commit}", Buffer.from(`${SHA}\r\n`)],
      [`diff --name-only --no-renames -z ${SHA} ${SHA} --`, Buffer.from("internal/server/app.py\0")],
      [`diff --cached --name-only --no-renames -z ${SHA} --`, Buffer.alloc(0)],
      ["diff --name-only --no-renames -z --", Buffer.alloc(0)],
      ["ls-files --others --exclude-standard -z", Buffer.from("internal/server/new.py\0")],
    ]);
    const commands: string[][] = [];
    const deps: ScopeDeps = {
      isWslFn: () => true,
      resolveGitExeFn: () => "git.exe",
      toWindowsPathFn: () => "C:\\worktrees\\wt1",
      runCommand: (command, args) => {
        commands.push([command, ...args]);
        const key = args.slice(2).join(" ");
        const out = outputs.get(key);
        assert.ok(out !== undefined, `unexpected git args: ${key}`);
        return { status: 0, stdout: out, stderr: Buffer.alloc(0) };
      },
    };
    assert.deepEqual(changedPaths(repo, "HEAD", "HEAD", deps), [
      SHA,
      SHA,
      ["internal/server/app.py", "internal/server/new.py"],
    ]);
    assert.equal(commands.length, 7);
    for (const cmd of commands) {
      assert.deepEqual(cmd.slice(0, 3), ["git.exe", "-C", "C:\\worktrees\\wt1"]);
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
