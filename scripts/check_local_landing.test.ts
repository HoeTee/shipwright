/** Use isolated Git history; no operations touch the caller's repository. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import * as landing from "./check_local_landing.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "check_local_landing.ts");
const BEFORE = "1".repeat(40);
const CANDIDATE = "2".repeat(40);
const GIT_EXE_PREFIX = ["git.exe", "--no-optional-locks", "-C", "C:\\worktrees\\wt1"];

describe("LandingTests", () => {
  let stage: string;
  let destination: string;
  let beforeSha: string;
  let candidateSha: string;

  function git(worktree: string, ...args: string[]): string {
    const res = spawnSync("git", ["-C", worktree, ...args], {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" },
    });
    assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
    return (res.stdout ?? "").trim();
  }

  function deliver(branch: string): string {
    const worktree = path.join(stage, branch);
    git(destination, "worktree", "add", "-q", "-b", branch, worktree, beforeSha);
    fs.writeFileSync(path.join(worktree, `${branch}.txt`), `${branch}\n`, "utf8");
    git(worktree, "add", ".");
    git(worktree, "commit", "-qm", `Deliver ${branch}`);
    return git(worktree, "rev-parse", "HEAD");
  }

  function verify(opts?: {
    destination?: string;
    branch?: string;
    landed?: string;
    required?: string[];
  }): landing.LandingResult {
    return landing.check(
      opts?.destination ?? destination,
      opts?.branch ?? "main",
      beforeSha,
      candidateSha,
      opts?.landed ?? candidateSha,
      opts?.required ?? [],
    );
  }

  beforeEach(() => {
    stage = fs.mkdtempSync(path.join(os.tmpdir(), "sw-landing-test-"));
    destination = path.join(stage, "destination");
    fs.mkdirSync(destination);
    git(destination, "init", "-q", "--initial-branch=main");
    git(destination, "config", "user.name", "Landing test");
    git(destination, "config", "user.email", "landing@example.invalid");
    fs.writeFileSync(path.join(destination, "product.txt"), "before\n", "utf8");
    git(destination, "add", ".");
    git(destination, "commit", "-qm", "base");
    beforeSha = git(destination, "rev-parse", "HEAD");
    candidateSha = deliver("feature");
  });

  afterEach(() => {
    fs.rmSync(stage, { recursive: true, force: true });
  });

  it("verified landing reports the merged head", () => {
    git(destination, "merge", "-q", "--ff-only", candidateSha);
    assert.deepEqual(verify(), {
      verified: true,
      worktree: fs.realpathSync(destination),
      branch: "main",
      before: beforeSha,
      candidate: candidateSha,
      head: candidateSha,
      checked_paths: 1,
      required_commits: [],
    });
    const deduped = verify({ required: [candidateSha, candidateSha] });
    assert.equal(deduped.verified, true);
    if (deduped.verified) {
      assert.deepEqual(deduped.required_commits, [candidateSha]);
    }
  });

  it("missing required commit is rejected", () => {
    git(destination, "merge", "-q", "--ff-only", candidateSha);
    const parallel = deliver("parallel");
    const result = verify({ required: [candidateSha, parallel] });
    assert.deepEqual(result, {
      verified: false,
      reason: "required_commits_missing",
      head: candidateSha,
      missing_commits: [parallel],
    });
  });

  it("dirty, stale, and missing landed files are rejected", () => {
    git(destination, "merge", "-q", "--ff-only", candidateSha);
    fs.writeFileSync(path.join(destination, "feature.txt"), "stale build input\n", "utf8");
    const mismatch = {
      verified: false,
      reason: "destination_files_mismatch",
      paths: ["feature.txt"],
    };
    assert.deepEqual(verify(), mismatch);
    git(destination, "add", "feature.txt");
    assert.deepEqual(verify(), mismatch);
    git(destination, "restore", "--staged", "feature.txt");
    fs.unlinkSync(path.join(destination, "feature.txt"));
    assert.deepEqual(verify(), mismatch);
    git(destination, "checkout", "-q", "--", "feature.txt");
    fs.writeFileSync(path.join(destination, "notes.txt"), "unrelated user notes\n", "utf8");
    assert.equal(verify().verified, true);
  });

  it("branch, head, root, and lineage mismatches are rejected", () => {
    git(destination, "merge", "-q", "--ff-only", candidateSha);
    assert.deepEqual(verify({ branch: "feature" }), {
      verified: false,
      reason: "destination_branch_mismatch",
    });
    assert.deepEqual(verify({ landed: beforeSha }), {
      verified: false,
      reason: "destination_head_mismatch",
      head: candidateSha,
    });
    fs.mkdirSync(path.join(destination, "sub"));
    assert.deepEqual(verify({ destination: path.join(destination, "sub") }), {
      verified: false,
      reason: "destination_is_not_worktree_root",
    });
    assert.deepEqual(verify({ destination: path.join(stage, "feature") }), {
      verified: false,
      reason: "destination_branch_mismatch",
    });
    git(destination, "merge", "-q", "--no-edit", deliver("parallel"));
    const landed = git(destination, "rev-parse", "HEAD");
    assert.deepEqual(
      landing.check(destination, "main", beforeSha, deliver("divergent"), landed),
      {
        verified: false,
        reason: "destination_lineage_mismatch",
        head: landed,
      },
    );
  });

  it("explicit destination and full pins are required", () => {
    assert.deepEqual(
      landing.check("destination", "main", beforeSha, candidateSha, candidateSha),
      { verified: false, reason: "explicit_destination_required" },
    );
    assert.deepEqual(verify({ branch: "" }), {
      verified: false,
      reason: "explicit_destination_required",
    });
    for (const short of [
      [beforeSha.slice(0, 7), candidateSha, candidateSha] as const,
      [beforeSha, candidateSha, "HEAD"] as const,
    ]) {
      assert.deepEqual(landing.check(destination, "main", short[0], short[1], short[2]), {
        verified: false,
        reason: "full_commit_pins_required",
      });
    }
    assert.deepEqual(verify({ required: [candidateSha.slice(0, 7)] }), {
      verified: false,
      reason: "full_commit_pins_required",
    });
  });

  it("cli keeps the json schema and exit codes", () => {
    const base = [
      SCRIPT,
      "--destination",
      destination,
      "--before",
      beforeSha,
      "--candidate",
      candidateSha,
    ];
    let result = spawnSync(process.execPath, [...base, "--branch", "main"], {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      verified: false,
      reason: "destination_head_mismatch",
      head: beforeSha,
    });

    git(destination, "merge", "-q", "--ff-only", candidateSha);
    result = spawnSync(
      process.execPath,
      [...base, "--branch", "main", "--require-ancestor", candidateSha],
      { encoding: "utf8", windowsHide: true },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      verified: true,
      worktree: fs.realpathSync(destination),
      branch: "main",
      before: beforeSha,
      candidate: candidateSha,
      head: candidateSha,
      checked_paths: 1,
      required_commits: [candidateSha],
    });

    result = spawnSync(process.execPath, [...base, "--branch", "feature"], {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(result.status, 1);
    assert.deepEqual(JSON.parse(result.stdout), {
      verified: false,
      reason: "destination_branch_mismatch",
    });

    result = spawnSync(
      process.execPath,
      [
        SCRIPT,
        "--destination",
        path.join(stage, "missing"),
        "--branch",
        "main",
        "--before",
        beforeSha,
        "--candidate",
        candidateSha,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    assert.equal(result.status, 1);
    assert.deepEqual(JSON.parse(result.stdout), {
      verified: false,
      reason: "destination_could_not_be_checked",
    });
  });
});

describe("CrossHostGitTests", () => {
  let tempDir: string;
  let worktree: string;

  function canned(command: string[]): Buffer {
    const key = command.slice(4).join("\u0000");
    const outputs = new Map<string, Buffer>([
      [["rev-parse", "--show-toplevel"].join("\u0000"), Buffer.from("C:/worktrees/wt1\r\n")],
      [["branch", "--show-current"].join("\u0000"), Buffer.from("main\r\n")],
      [["rev-parse", "HEAD"].join("\u0000"), Buffer.from(`${CANDIDATE}\r\n`)],
      [["merge-base", "--is-ancestor", BEFORE, CANDIDATE].join("\u0000"), Buffer.from("")],
      [["merge-base", "--is-ancestor", CANDIDATE, CANDIDATE].join("\u0000"), Buffer.from("")],
      [["merge-base", BEFORE, CANDIDATE].join("\u0000"), Buffer.from(`${BEFORE}\r\n`)],
      [
        ["diff", "--no-renames", "--name-only", "-z", BEFORE, CANDIDATE].join("\u0000"),
        Buffer.from("feature.txt\0"),
      ],
      [
        ["diff", "--no-renames", "--name-only", "-z", BEFORE, BEFORE].join("\u0000"),
        Buffer.from(""),
      ],
      [["diff", "--no-renames", "--name-only", "-z"].join("\u0000"), Buffer.from("")],
      [
        ["diff", "--cached", "--no-renames", "--name-only", "-z", CANDIDATE].join("\u0000"),
        Buffer.from(""),
      ],
      [
        ["ls-tree", "-r", "-t", "--name-only", "-z", CANDIDATE].join("\u0000"),
        Buffer.from("feature.txt\0"),
      ],
      [["ls-files", "-v", "-z"].join("\u0000"), Buffer.from("H feature.txt\0")],
    ]);
    const out = outputs.get(key);
    assert.ok(out !== undefined, `Unexpected command: ${command.join(" ")}`);
    return out;
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sw-landing-cross-"));
    worktree = path.join(tempDir, "wt1");
    fs.mkdirSync(worktree);
    fs.writeFileSync(
      path.join(worktree, ".git"),
      "gitdir: C:/repo/.git/worktrees/wt1\n",
      "utf8",
    );
    fs.writeFileSync(path.join(worktree, "feature.txt"), "feature\n", "utf8");
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("is_wsl requires a microsoft kernel outside windows", () => {
    for (const [text, expected] of [
      ["Linux version 6.18.33.2-microsoft-standard-WSL2 (root@x) #1 SMP\n", true],
      ["Linux version 6.1.0 (gcc) #1\n", false],
    ] as const) {
      assert.equal(
        landing.isWsl({ platform: "linux", readText: () => text }),
        expected,
        text,
      );
    }
    assert.equal(landing.isWsl({ platform: "win32" }), false);
  });

  it("windows gitdir is detected only in wsl", () => {
    const cases: Array<[string, boolean]> = [
      ["gitdir: C:/repo/.git/worktrees/wt1\n", true],
      ["gitdir: C:\\repo\\.git\\worktrees\\wt1\n", true],
      ["gitdir: /home/u/repo/.git/worktrees/wt1\n", false],
      ["gitdir: /mnt/c/repo/.git/worktrees/wt1\n", false],
    ];
    for (const [text, expected] of cases) {
      fs.writeFileSync(path.join(worktree, ".git"), text, "utf8");
      assert.equal(landing.needsWindowsGit(worktree, { isWsl: () => true }), expected, text);
    }
    fs.unlinkSync(path.join(worktree, ".git"));
    fs.mkdirSync(path.join(worktree, ".git"));
    assert.equal(landing.needsWindowsGit(worktree, { isWsl: () => true }), false);
    fs.rmdirSync(path.join(worktree, ".git"));
    assert.equal(landing.needsWindowsGit(worktree, { isWsl: () => true }), false);

    fs.writeFileSync(
      path.join(worktree, ".git"),
      "gitdir: C:/repo/.git/worktrees/wt1\n",
      "utf8",
    );
    assert.equal(landing.needsWindowsGit(worktree, { isWsl: () => false }), false);
  });

  it("drive paths convert between wsl and windows", () => {
    const noWslpath = { which: () => null };
    assert.equal(landing.toWindowsPath("/mnt/c/Users/x/wt", noWslpath), "C:\\Users\\x\\wt");
    assert.equal(landing.toWindowsPath("/mnt/d", noWslpath), "D:\\");
    assert.equal(landing.fromWindowsPath("C:/Users/x/wt"), "/mnt/c/Users/x/wt");
    assert.equal(landing.fromWindowsPath("C:\\Users\\x\\wt\r\n"), "/mnt/c/Users/x/wt");
    assert.equal(landing.fromWindowsPath("D:"), "/mnt/d/");
    assert.equal(
      landing.fromWindowsPath(landing.toWindowsPath("/mnt/c/Users/x/wt", noWslpath)),
      "/mnt/c/Users/x/wt",
    );
    assert.throws(() => landing.toWindowsPath("/home/u/repo", noWslpath));
    assert.throws(() => landing.fromWindowsPath("//wsl.localhost/Ubuntu/home/u/repo"));
  });

  it("wslpath converts when available and the drive rule is the fallback", () => {
    const calls: Array<{ command: string[]; options: { stdio: "ignore-pipe" } }> = [];
    let nextResult: landing.RunResult = { status: 0, stdout: "C:\\Users\\x\\wt\r\n", stderr: "" };
    const deps: landing.LandingDeps = {
      which: () => "/usr/bin/wslpath",
      runText: (command, options) => {
        calls.push({ command, options });
        return nextResult;
      },
    };
    assert.equal(landing.toWindowsPath("/mnt/c/Users/x/wt", deps), "C:\\Users\\x\\wt");
    assert.deepEqual(calls, [
      {
        command: ["/usr/bin/wslpath", "-w", "/mnt/c/Users/x/wt"],
        options: { stdio: "ignore-pipe" },
      },
    ]);
    nextResult = { status: 1, stdout: "", stderr: "wslpath failed" };
    assert.equal(landing.toWindowsPath("/mnt/c/Users/x/wt", deps), "C:\\Users\\x\\wt");
    assert.equal(
      landing.toWindowsPath("/mnt/c/Users/x/wt", { which: () => null }),
      "C:\\Users\\x\\wt",
    );
  });

  it("git.exe comes from path or the standard install", () => {
    assert.equal(
      landing.resolveGitExe({ which: () => "/mnt/c/Program Files/Git/cmd/git.exe" }),
      "/mnt/c/Program Files/Git/cmd/git.exe",
    );
    for (const [present, expected] of [
      [true, landing.GIT_EXE_FALLBACK],
      [false, null],
    ] as const) {
      assert.equal(
        landing.resolveGitExe({ which: () => null, isFile: () => present }),
        expected,
      );
    }
  });

  it("git.exe root output is compared after converting it back", () => {
    const destination = fs.realpathSync(worktree);
    const convertOutCalls: string[] = [];
    const convertBackCalls: string[] = [];
    const runCalls: Array<{ command: string[]; options: { stdio: "ignore-pipe" } }> = [];

    const result = landing.check(worktree, "main", BEFORE, CANDIDATE, CANDIDATE, [CANDIDATE], {
      isWsl: () => true,
      resolveGitExe: () => "git.exe",
      toWindowsPath: (p) => {
        convertOutCalls.push(p);
        return "C:\\worktrees\\wt1";
      },
      fromWindowsPath: (text) => {
        convertBackCalls.push(text);
        return text === "C:/worktrees/wt1" ? destination : "/mnt/c/elsewhere";
      },
      checkOutput: (command, options) => {
        runCalls.push({ command, options });
        return canned(command);
      },
    });
    assert.deepEqual(result, {
      verified: true,
      worktree: destination,
      branch: "main",
      before: BEFORE,
      candidate: CANDIDATE,
      head: CANDIDATE,
      checked_paths: 1,
      required_commits: [CANDIDATE],
    });
    assert.deepEqual(convertOutCalls, [destination]);
    assert.deepEqual(convertBackCalls, ["C:/worktrees/wt1"]);
    assert.equal(runCalls.length, 13);
    for (const call of runCalls) {
      assert.deepEqual(call.command.slice(0, 4), GIT_EXE_PREFIX);
      assert.deepEqual(call.options, { stdio: "ignore-pipe" });
    }
  });

  it("git.exe root pointing elsewhere is not the destination", () => {
    const runCalls: Array<{ command: string[]; options: { stdio: "ignore-pipe" } }> = [];
    const result = landing.check(worktree, "main", BEFORE, CANDIDATE, CANDIDATE, [], {
      isWsl: () => true,
      resolveGitExe: () => "git.exe",
      toWindowsPath: () => "C:\\worktrees\\wt1",
      checkOutput: (command, options) => {
        runCalls.push({ command, options });
        return Buffer.from("C:/other/wt\r\n");
      },
    });
    assert.deepEqual(result, {
      verified: false,
      reason: "destination_is_not_worktree_root",
    });
    assert.deepEqual(runCalls, [
      {
        command: [...GIT_EXE_PREFIX, "rev-parse", "--show-toplevel"],
        options: { stdio: "ignore-pipe" },
      },
    ]);
  });

  it("missing git.exe for a windows worktree fails closed", () => {
    let called = false;
    assert.throws(
      () =>
        landing.check(worktree, "main", BEFORE, CANDIDATE, CANDIDATE, [], {
          isWsl: () => true,
          resolveGitExe: () => null,
          checkOutput: () => {
            called = true;
            return Buffer.alloc(0);
          },
        }),
      /git\.exe/,
    );
    assert.equal(called, false);

    let output = "";
    const code = landing.main(
      [
        "--destination",
        worktree,
        "--branch",
        "main",
        "--before",
        BEFORE,
        "--candidate",
        CANDIDATE,
      ],
      {
        isWsl: () => true,
        resolveGitExe: () => null,
        writeStdout: (s) => {
          output += s;
        },
      },
    );
    assert.equal(code, 1);
    assert.deepEqual(JSON.parse(output), {
      verified: false,
      reason: "destination_could_not_be_checked",
    });
  });
});
