import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const LOG_SCRIPT = path.join(REPO_ROOT, "references", "trail", "log.ts");
const AUDIT_SCRIPT = path.join(REPO_ROOT, "references", "cleanup", "worktree-audit.ts");

function runNode(
  scriptPath: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv },
): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: opts?.cwd ?? REPO_ROOT,
    env: opts?.env ?? process.env,
    encoding: "utf8",
    windowsHide: true,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function runGit(cwd: string, args: string[]): string {
  const res = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(
    res.status,
    0,
    `git ${args.join(" ")} failed in ${cwd}: ${res.stderr}`,
  );
  return (res.stdout ?? "").trim();
}

function initTempGitRepo(dir: string): void {
  runGit(dir, ["init", "-b", "main"]);
  runGit(dir, ["config", "user.name", "Test User"]);
  runGit(dir, ["config", "user.email", "test@example.com"]);
  fs.writeFileSync(path.join(dir, "README.md"), "hello\n", "utf8");
  runGit(dir, ["add", "README.md"]);
  runGit(dir, ["commit", "-m", "initial commit"]);
}

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("references/trail/log.ts", () => {
  it("validates exact 6 arguments and exits 1 with usage on stderr", () => {
    const tooFew = runNode(LOG_SCRIPT, ["a.tsv", "p", "d", "w", "e"]);
    assert.equal(tooFew.status, 1);
    assert.match(tooFew.stderr, /usage:/i);

    const tooMany = runNode(LOG_SCRIPT, ["a.tsv", "p", "d", "w", "e", "r", "extra"]);
    assert.equal(tooMany.status, 1);
    assert.match(tooMany.stderr, /usage:/i);
  });

  it("creates parent dirs, appends header once, sanitizes whitespace, and neutralizes formulas", () => {
    withTempDir("sw-log-test-", (tmp) => {
      const logFile = path.join(tmp, "nested", "dir", "decisions.tsv");

      const r1 = runNode(LOG_SCRIPT, [
        logFile,
        "=SUM(A1:A2)",
        "+1+1",
        "-2",
        "@cmd",
        '"quoted"',
      ]);
      assert.equal(r1.status, 0, r1.stderr);

      const r2 = runNode(LOG_SCRIPT, [
        logFile,
        "build\tphase",
        "line1\nline2\rline3",
        "plain why",
        "commit abc123",
        "tests\tgreen\nnow",
      ]);
      assert.equal(r2.status, 0, r2.stderr);

      const raw = fs.readFileSync(logFile, "utf8");
      const lines = raw.trimEnd().split("\n");
      assert.equal(lines.length, 3, `expected header + 2 rows, got:\n${raw}`);
      assert.equal(lines[0], "ts\tphase\tdecision\twhy\tevidence\tresult");

      const row1 = lines[1].split("\t");
      assert.equal(row1.length, 6);
      assert.match(row1[0], /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      assert.equal(row1[1], "'=SUM(A1:A2)");
      assert.equal(row1[2], "'+1+1");
      assert.equal(row1[3], "'-2");
      assert.equal(row1[4], "'@cmd");
      assert.equal(row1[5], '\'"quoted"');

      const row2 = lines[2].split("\t");
      assert.equal(row2.length, 6);
      assert.match(row2[0], /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      assert.equal(row2[1], "build phase");
      assert.equal(row2[2], "line1 line2 line3");
      assert.equal(row2[3], "plain why");
      assert.equal(row2[4], "commit abc123");
      assert.equal(row2[5], "tests green now");
    });
  });

  it("auto-excludes log in .git/info/exclude with forward slashes without modifying .gitignore", () => {
    withTempDir("sw-log-git-", (tmp) => {
      initTempGitRepo(tmp);

      const relLog = path.join(".audit", "sub", "decisions.tsv");
      const absLog = path.join(tmp, relLog);

      const r1 = runNode(
        LOG_SCRIPT,
        [relLog, "plan", "picked approach", "simplest", "plan.md", "ok"],
        { cwd: tmp },
      );
      assert.equal(r1.status, 0, r1.stderr);
      assert.equal(fs.existsSync(absLog), true);

      // .gitignore must not be created or modified
      assert.equal(fs.existsSync(path.join(tmp, ".gitignore")), false);

      // .git/info/exclude must contain normalized forward-slash entry
      const excludeFile = path.join(tmp, ".git", "info", "exclude");
      const excludeContent1 = fs.readFileSync(excludeFile, "utf8");
      const matches1 = excludeContent1
        .split(/\r?\n/)
        .filter((line) => line === "/.audit/sub/decisions.tsv");
      assert.equal(matches1.length, 1, `unexpected info/exclude:\n${excludeContent1}`);

      // git status should be clean
      assert.equal(runGit(tmp, ["status", "--porcelain"]), "");

      // Appending a second row must not duplicate the exclude entry
      const r2 = runNode(
        LOG_SCRIPT,
        [relLog, "verify", "ran tests", "proof", "test.log", "green"],
        { cwd: tmp },
      );
      assert.equal(r2.status, 0, r2.stderr);
      const excludeContent2 = fs.readFileSync(excludeFile, "utf8");
      const matches2 = excludeContent2
        .split(/\r?\n/)
        .filter((line) => line === "/.audit/sub/decisions.tsv");
      assert.equal(matches2.length, 1);

      // Already tracked log file is left untouched in info/exclude
      const trackedLog = path.join(tmp, "tracked.tsv");
      fs.writeFileSync(trackedLog, "ts\tphase\tdecision\twhy\tevidence\tresult\n", "utf8");
      runGit(tmp, ["add", "tracked.tsv"]);
      runGit(tmp, ["commit", "-m", "track log"]);
      const r3 = runNode(
        LOG_SCRIPT,
        ["tracked.tsv", "ship", "done", "ready", "sha", "ok"],
        { cwd: tmp },
      );
      assert.equal(r3.status, 0, r3.stderr);
      const excludeContent3 = fs.readFileSync(excludeFile, "utf8");
      assert.equal(excludeContent3.includes("/tracked.tsv"), false);
    });
  });
});

describe("references/cleanup/worktree-audit.ts", () => {
  it("prints help text on --help and -h and rejects unknown options", () => {
    for (const flag of ["--help", "-h"]) {
      const res = runNode(AUDIT_SCRIPT, [flag]);
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /worktree-audit\.ts/);
      assert.match(res.stdout, /-b\|--base/);
    }

    const badOpt = runNode(AUDIT_SCRIPT, ["--no-such-flag"]);
    assert.equal(badOpt.status, 2);
    assert.match(badOpt.stderr, /unknown option/);

    const missingRef = runNode(AUDIT_SCRIPT, ["-b"]);
    assert.equal(missingRef.status, 2);
    assert.match(missingRef.stderr, /needs a ref/);
  });

  it("classifies secondary worktrees accurately, sorts by size descending, and scans transcripts", () => {
    withTempDir("sw-audit-test-", (tmp) => {
      const originBare = path.join(tmp, "origin.git");
      const mainRepo = path.join(tmp, "main-repo");
      const fakeHome = path.join(tmp, "fake-home");
      fs.mkdirSync(originBare);
      fs.mkdirSync(mainRepo);
      fs.mkdirSync(fakeHome);

      runGit(originBare, ["init", "--bare", "-b", "main"]);
      initTempGitRepo(mainRepo);
      runGit(mainRepo, ["remote", "add", "origin", originBare]);
      runGit(mainRepo, ["push", "-u", "origin", "main"]);
      runGit(mainRepo, ["remote", "set-head", "origin", "main"]);

      // 1) Clean + merged + pushed worktree
      const wtSafe = path.join(tmp, "wt-safe");
      runGit(mainRepo, ["worktree", "add", "-b", "feat/merged", wtSafe, "main"]);
      runGit(wtSafe, ["push", "origin", "feat/merged"]);

      // 2) Unmerged + tracked WIP edit
      const wtWip = path.join(tmp, "wt-wip");
      runGit(mainRepo, ["worktree", "add", "-b", "feat/wip", wtWip, "main"]);
      fs.writeFileSync(path.join(wtWip, "wip-commit.txt"), "committed\n", "utf8");
      runGit(wtWip, ["add", "wip-commit.txt"]);
      runGit(wtWip, ["commit", "-m", "unmerged commit"]);
      fs.writeFileSync(path.join(wtWip, "README.md"), "modified tracked file\n", "utf8");

      // 3) Unmerged + untracked scratch files + large payload so it sorts first
      const wtScratch = path.join(tmp, "wt-scratch");
      runGit(mainRepo, ["worktree", "add", "-b", "feat/scratch", wtScratch, "main"]);
      fs.writeFileSync(path.join(wtScratch, "feature.txt"), "feature\n", "utf8");
      runGit(wtScratch, ["add", "feature.txt"]);
      runGit(wtScratch, ["commit", "-m", "unmerged scratch branch"]);
      fs.writeFileSync(path.join(wtScratch, "scratch1.tmp"), "x".repeat(64 * 1024), "utf8");
      fs.writeFileSync(path.join(wtScratch, "scratch2.tmp"), "y".repeat(64 * 1024), "utf8");

      // 4) Detached + merged + recent transcript reference -> verify-recent-chat
      const wtRecent = path.join(tmp, "wt-recent");
      runGit(mainRepo, ["worktree", "add", "--detach", wtRecent, "main"]);

      // Resolve git's exact reported worktree path so transcript matches regardless of OS path casing/slashes
      const wtListRaw = runGit(mainRepo, ["worktree", "list", "--porcelain"]);
      const reportedPaths = wtListRaw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("worktree "))
        .map((l) => l.slice("worktree ".length));
      const reportedMain = reportedPaths[0];
      const reportedRecent = reportedPaths.find((p) => p.endsWith("wt-recent"))!;
      const reportedSafe = reportedPaths.find((p) => p.endsWith("wt-safe"))!;

      const claudeSlug = reportedMain.replace(/[^A-Za-z0-9]/g, "-");
      const claudeDir = path.join(fakeHome, ".claude", "projects", claudeSlug);
      fs.mkdirSync(claudeDir, { recursive: true });
      // Reference wt-recent/ AND a decoy wt-safe-other/ (must NOT match wt-safe)
      fs.writeFileSync(
        path.join(claudeDir, "session.jsonl"),
        JSON.stringify({ cwd: `${reportedRecent}/sub`, decoy: `${reportedSafe}-other/file` }) + "\n",
        "utf8",
      );

      const env = {
        ...process.env,
        HOME: fakeHome,
        USERPROFILE: fakeHome,
      };

      const res = runNode(AUDIT_SCRIPT, [mainRepo], { env });
      assert.equal(res.status, 0, `stderr:\n${res.stderr}`);
      assert.match(res.stderr, /warn: no -b given; MERGED checks against origin\/main/);

      const lines = res.stdout.trimEnd().split(/\r?\n/);
      assert.equal(lines[0], "# base: origin/main");
      assert.equal(lines[1], "SIZE\tAGE\tMERGED\tDIRTY\tREMOTE\tPR\tLAST_CHAT\tBUCKET\tWORKTREE");

      const dataRows = lines.slice(2).map((line) => {
        const [size, age, merged, dirty, remote, pr, lastChat, bucket, worktree] = line.split("\t");
        return { size, age, merged, dirty, remote, pr, lastChat, bucket, worktree };
      });
      assert.equal(dataRows.length, 4, `unexpected rows:\n${res.stdout}`);

      // Largest worktree (wt-scratch with ~128KB payload) must sort first
      assert.equal(path.basename(dataRows[0].worktree), "wt-scratch");

      const byName = new Map(dataRows.map((r) => [path.basename(r.worktree), r]));

      const safeRow = byName.get("wt-safe")!;
      assert.equal(safeRow.merged, "YES");
      assert.equal(safeRow.dirty, "clean");
      assert.equal(safeRow.remote, "pushed");
      assert.equal(safeRow.lastChat, "-");
      assert.equal(safeRow.bucket, "safe");
      assert.match(safeRow.age, /^\d+d$/);

      const wipRow = byName.get("wt-wip")!;
      assert.equal(wipRow.merged, "no");
      assert.equal(wipRow.dirty, "wip:1");
      assert.equal(wipRow.remote, "no-remote");
      assert.equal(wipRow.bucket, "hold-wip");

      const scratchRow = byName.get("wt-scratch")!;
      assert.equal(scratchRow.merged, "no");
      assert.equal(scratchRow.dirty, "scratch:2");
      assert.equal(scratchRow.remote, "no-remote");
      assert.equal(scratchRow.bucket, "review");

      const recentRow = byName.get("wt-recent")!;
      assert.equal(recentRow.merged, "YES");
      assert.equal(recentRow.dirty, "clean");
      assert.equal(recentRow.remote, "detached");
      assert.match(recentRow.lastChat, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(recentRow.bucket, "verify-recent-chat");

      // Verify explicit -b flag works without "no -b given" warning
      const customBase = runNode(AUDIT_SCRIPT, ["-b", "main", mainRepo], { env });
      assert.equal(customBase.status, 0, customBase.stderr);
      assert.doesNotMatch(customBase.stderr, /no -b given/);
      assert.equal(customBase.stdout.split(/\r?\n/)[0], "# base: main");

      // Read-only guarantee: all worktrees still exist untouched
      for (const wtDir of [wtSafe, wtWip, wtScratch, wtRecent]) {
        assert.equal(fs.existsSync(wtDir), true);
      }
    });
  });
});
