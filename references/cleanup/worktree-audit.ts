#!/usr/bin/env node
// Read-only worktree prune audit. Classifies every git worktree by size, merge
// state, uncommitted work, remote/PR state, and the most recent chat that
// operated in it. Emits a table sorted by size with a suggested bucket. Never
// deletes anything; deletion stays a human-gated step in the playbook.
//
// Usage: node references/cleanup/worktree-audit.ts [-b|--base <ref>] [repo-path]

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HELP_TEXT = [
  "Read-only worktree prune audit. Classifies every git worktree by size, merge",
  "state, uncommitted work, remote/PR state, and the most recent chat that",
  "operated in it. Emits a table sorted by size with a suggested bucket. Never",
  "deletes anything; deletion stays a human-gated step in the playbook.",
  "",
  "Usage: node references/cleanup/worktree-audit.ts [-b|--base <ref>] [repo-path]",
  "  repo-path defaults to the current repo.",
  "  -b sets the ref the MERGED column checks against (e.g. origin/integration).",
  "  Without it the base is origin/HEAD, then origin/main, then origin/master.",
  "  origin/HEAD is the remote's default branch, not necessarily the branch PRs",
  "  merge into; pass -b when they differ.",
].join("\n");

interface PrRecord {
  number: number | string;
  state: string;
  head: string;
}

interface AuditRow {
  sizeBytes: number;
  size: string;
  age: string;
  merged: string;
  dirty: string;
  remote: string;
  pr: string;
  lastChat: string;
  bucket: string;
  worktree: string;
}

function runCommand(
  cmd: string,
  args: string[],
  cwd?: string,
): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  return {
    status: res.error ? null : res.status,
    stdout: typeof res.stdout === "string" ? res.stdout : "",
    stderr: typeof res.stderr === "string" ? res.stderr : "",
  };
}

function runGit(repoDir: string, args: string[]): { status: number | null; stdout: string } {
  const res = runCommand("git", ["-C", repoDir, ...args]);
  return { status: res.status, stdout: res.stdout };
}

function parseArgs(argv: string[]): { base: string; repoArg: string | undefined } {
  let base = "";
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-b" || arg === "--base") {
      if (i + 1 >= argv.length) {
        process.stderr.write(`error: ${arg} needs a ref\n`);
        process.exit(2);
      }
      base = argv[i + 1];
      i += 2;
    } else if (arg === "-h" || arg === "--help") {
      process.stdout.write(`${HELP_TEXT}\n`);
      process.exit(0);
    } else if (arg === "--") {
      i += 1;
      break;
    } else if (arg.startsWith("-")) {
      process.stderr.write(`error: unknown option: ${arg}\n`);
      process.exit(2);
    } else {
      break;
    }
  }
  return { base, repoArg: argv[i] };
}

function dirSizeBytes(rootDir: string): number {
  let total = 0;
  const seenInodes = new Set<string>();
  const stack: string[] = [rootDir];

  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(fullPath);
      } catch {
        continue;
      }
      if (stat.nlink > 1 && stat.ino !== 0) {
        const key = `${stat.dev}:${stat.ino}`;
        if (seenInodes.has(key)) {
          continue;
        }
        seenInodes.add(key);
      }
      total += stat.size;
    }
  }
  return total;
}

function formatHumanSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes}B`;
  }
  const units = ["K", "M", "G", "T", "P"];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  if (value >= 10) {
    return `${Math.round(value)}${units[unitIdx]}`;
  }
  return `${value.toFixed(1)}${units[unitIdx]}`;
}

function formatLocalDay(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function fetchPrs(repoDir: string): PrRecord[] {
  const originRes = runCommand(
    "origin",
    ["pr", "list", "--author", "@me", "--state", "all", "--limit", "1000", "--json", "number,status,headRef"],
    repoDir,
  );
  if (originRes.status === 0 && originRes.stdout.trim()) {
    try {
      const parsed = JSON.parse(originRes.stdout);
      if (Array.isArray(parsed)) {
        return parsed.map((item: Record<string, unknown>) => ({
          number: (item.number as number | string) ?? "",
          state: String(item.status ?? ""),
          head: String(item.headRef ?? ""),
        }));
      }
    } catch {
      // Fall through to gh / empty
    }
  }

  const ghRes = runCommand(
    "gh",
    ["pr", "list", "--author", "@me", "--state", "all", "--limit", "1000", "--json", "number,state,headRefName"],
    repoDir,
  );
  if (ghRes.status === 0 && ghRes.stdout.trim()) {
    try {
      const parsed = JSON.parse(ghRes.stdout);
      if (Array.isArray(parsed)) {
        return parsed.map((item: Record<string, unknown>) => ({
          number: (item.number as number | string) ?? "",
          state: String(item.state ?? "").toLowerCase(),
          head: String(item.headRefName ?? ""),
        }));
      }
    } catch {
      // Fall through to empty
    }
  }

  return [];
}

function getHomeDir(): string {
  return process.env.HOME || process.env.USERPROFILE || os.homedir();
}

function slashSlug(dirPath: string): string {
  return dirPath.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\//g, "-");
}

function claudeSlug(dirPath: string): string {
  return dirPath.replace(/[^A-Za-z0-9]/g, "-");
}

function transcriptDirs(targetPath: string, homeDir: string): string[] {
  const sSlug = slashSlug(targetPath);
  const cSlug = claudeSlug(targetPath);
  const candidates = [
    path.join(homeDir, ".cursor", "projects", sSlug, "agent-transcripts"),
    path.join(homeDir, ".claude", "projects", cSlug),
    path.join(homeDir, ".pi", "agent", "sessions", `--${sSlug}--`),
  ];

  // Also check colon-free slug on Windows drive paths (e.g. C-Users-...)
  const winSlug = targetPath.replace(/\\/g, "/").replace(/^\/+/, "").replace(/[:/]/g, "-");
  if (winSlug !== sSlug) {
    candidates.push(
      path.join(homeDir, ".cursor", "projects", winSlug, "agent-transcripts"),
      path.join(homeDir, ".pi", "agent", "sessions", `--${winSlug}--`),
    );
  }

  const existing: string[] = [];
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isDirectory()) {
        existing.push(candidate);
      }
    } catch {
      // Directory does not exist
    }
  }
  return existing;
}

function buildSearchNeedles(wtPath: string): string[] {
  // Match path followed by path separator or quote so glint-482 does not match glint-482-r37.
  const needles = new Set<string>();
  const posix = wtPath.replace(/\\/g, "/");
  needles.add(`${posix}/`);
  needles.add(`${posix}"`);

  const win = wtPath.replace(/\//g, "\\");
  if (win !== posix) {
    needles.add(`${win}\\`);
    needles.add(`${win}"`);
    const escaped = win.replace(/\\/g, "\\\\");
    needles.add(`${escaped}\\\\`);
    needles.add(`${escaped}"`);
  }
  return Array.from(needles);
}

function findLatestTranscriptMtimeSec(dirs: string[], needles: string[]): number {
  if (dirs.length === 0 || needles.length === 0) {
    return 0;
  }

  const files: Array<{ filePath: string; mtimeMs: number }> = [];
  const stack = [...dirs];

  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        try {
          const stat = fs.statSync(fullPath);
          files.push({ filePath: fullPath, mtimeMs: stat.mtimeMs });
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  // Sort newest first so we can stop at the first matching transcript.
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const file of files) {
    let content: string;
    try {
      content = fs.readFileSync(file.filePath, "utf8");
    } catch {
      continue;
    }
    for (const needle of needles) {
      if (content.includes(needle)) {
        return Math.floor(file.mtimeMs / 1000);
      }
    }
  }

  return 0;
}

function main(): void {
  const { base: baseArg, repoArg } = parseArgs(process.argv.slice(2));
  let base = baseArg;

  let repo = repoArg ?? "";
  if (!repo) {
    const top = runCommand("git", ["rev-parse", "--show-toplevel"]);
    repo = top.status === 0 ? top.stdout.trim() : "";
  }
  if (!repo) {
    process.stderr.write("not in a git repo; pass a repo path\n");
    process.exit(1);
  }
  repo = path.resolve(repo);

  if (!fs.existsSync(repo) || runGit(repo, ["rev-parse", "--git-dir"]).status !== 0) {
    process.stderr.write(`error: not a git repo: ${repoArg ?? repo}\n`);
    process.exit(1);
  }

  // Keep NUL-delimited paths intact and reject unreadable inventory.
  const wtListRes = runGit(repo, ["worktree", "list", "--porcelain", "-z"]);
  if (wtListRes.status !== 0) {
    process.stderr.write("error: cannot read worktree inventory\n");
    process.exit(1);
  }

  const tokens = wtListRes.stdout.split("\0");
  const firstToken = tokens.find((t) => t.length > 0);
  if (!firstToken || !firstToken.startsWith("worktree ")) {
    process.stderr.write("error: empty worktree inventory\n");
    process.exit(1);
  }
  const mainWt = firstToken.slice("worktree ".length);

  if (!base) {
    const originHeadRes = runGit(repo, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
    const candidates = [
      originHeadRes.status === 0 ? originHeadRes.stdout.trim() : "",
      "origin/main",
      "origin/master",
    ];
    for (const cand of candidates) {
      if (!cand) {
        continue;
      }
      if (runGit(repo, ["rev-parse", "--verify", "--quiet", `${cand}^{commit}`]).status === 0) {
        base = cand;
        break;
      }
    }
    if (!base) {
      process.stderr.write(
        "error: no base ref (origin/HEAD, origin/main, origin/master all missing); pass -b <ref>\n",
      );
      process.exit(1);
    }
    process.stderr.write(`warn: no -b given; MERGED checks against ${base}\n`);
  }

  // Best-effort fetch when base starts with origin/.
  if (base.startsWith("origin/")) {
    const branchName = base.slice("origin/".length);
    const fetchRes = runGit(repo, [
      "fetch",
      "origin",
      `+refs/heads/${branchName}:refs/remotes/${base}`,
      "--quiet",
    ]);
    if (fetchRes.status !== 0) {
      process.stderr.write(`warn: could not fetch ${base}; merged column may be stale\n`);
    }
  }

  if (runGit(repo, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]).status !== 0) {
    process.stderr.write(`error: base ref not found: ${base}\n`);
    process.exit(1);
  }

  const prs = fetchPrs(repo);
  const homeDir = getHomeDir();
  const mainTranscriptDirs = transcriptDirs(mainWt, homeDir);
  const nowSec = Math.floor(Date.now() / 1000);

  const rows: AuditRow[] = [];
  const mainWtResolved = path.resolve(mainWt);

  for (const field of tokens) {
    if (!field.startsWith("worktree ")) {
      continue;
    }
    const wt = field.slice("worktree ".length);
    if (wt === mainWt || path.resolve(wt) === mainWtResolved) {
      continue;
    }

    const sizeBytes = dirSizeBytes(wt);
    const size = formatHumanSize(sizeBytes);

    const headRes = runGit(wt, ["rev-parse", "HEAD"]);
    const head = headRes.status === 0 ? headRes.stdout.trim() : "";

    const headTsRes = runGit(wt, ["log", "-1", "--format=%ct", "HEAD"]);
    const headTs = headTsRes.status === 0 ? Number.parseInt(headTsRes.stdout.trim(), 10) : 0;
    const age = Number.isFinite(headTs) && headTs > 0 ? `${Math.floor((nowSec - headTs) / 86400)}d` : "?";

    // Squash-merged branches are not ancestors of the base, so PR state is the
    // real signal; merge-base only catches fast-forward/rebase merges.
    let merged = "unknown";
    if (head) {
      const anc = runGit(repo, ["merge-base", "--is-ancestor", head, base]);
      if (anc.status === 0) {
        merged = "YES";
      } else if (anc.status === 1) {
        merged = "no";
      }
    }

    // Distinguish real WIP (tracked edits) from disposable untracked scratch.
    let dirty = "unknown";
    const statusRes = runGit(wt, ["status", "--porcelain"]);
    if (statusRes.status === 0) {
      const lines = statusRes.stdout.split(/\r?\n/).filter((line) => line.length > 0);
      if (lines.length === 0) {
        dirty = "clean";
      } else {
        let wipCount = 0;
        let scratchCount = 0;
        for (const line of lines) {
          if (line.startsWith("??")) {
            scratchCount += 1;
          } else {
            wipCount += 1;
          }
        }
        dirty = wipCount > 0 ? `wip:${wipCount}` : `scratch:${scratchCount}`;
      }
    }

    const branchRes = runGit(wt, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    const branch = branchRes.status === 0 ? branchRes.stdout.trim() : "";

    let remote: string;
    if (!branch) {
      remote = "detached";
    } else if (runGit(wt, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${branch}`]).status === 0) {
      const remoteHeadRes = runGit(wt, ["rev-parse", `origin/${branch}`]);
      const remoteHead = remoteHeadRes.status === 0 ? remoteHeadRes.stdout.trim() : "";
      if (remoteHead === head) {
        remote = "pushed";
      } else {
        const aheadRes = runGit(wt, ["rev-list", "--count", `origin/${branch}..HEAD`]);
        const aheadCount = aheadRes.status === 0 ? aheadRes.stdout.trim() : "";
        remote = `ahead${aheadCount}`;
      }
    } else {
      remote = "no-remote";
    }

    let pr = "-";
    if (branch) {
      const match = prs.find((item) => item.head === branch);
      if (match) {
        pr = `#${match.number}/${match.state}`;
      }
    }

    const uniqueDirs = Array.from(new Set([...mainTranscriptDirs, ...transcriptDirs(wt, homeDir)]));
    const lastTs = findLatestTranscriptMtimeSec(uniqueDirs, buildSearchNeedles(wt));
    const lastChat = lastTs > 0 ? formatLocalDay(lastTs) : "-";
    const recent = lastTs > 0 && Math.floor((nowSec - lastTs) / 86400) <= 4;

    let bucket: string;
    if (dirty === "unknown" || merged === "unknown") {
      bucket = "hold-unknown";
    } else if (dirty.startsWith("wip:")) {
      bucket = "hold-wip";
    } else if (pr.endsWith("/open") || pr.endsWith("/draft")) {
      bucket = "hold-open-pr";
    } else if (recent) {
      bucket = "verify-recent-chat";
    } else if (merged === "YES" || pr !== "-") {
      bucket = "safe";
    } else {
      bucket = "review";
    }

    rows.push({
      sizeBytes,
      size,
      age,
      merged,
      dirty,
      remote,
      pr,
      lastChat,
      bucket,
      worktree: wt,
    });
  }

  rows.sort((a, b) => b.sizeBytes - a.sizeBytes || a.worktree.localeCompare(b.worktree));

  process.stdout.write(`# base: ${base}\n`);
  process.stdout.write("SIZE\tAGE\tMERGED\tDIRTY\tREMOTE\tPR\tLAST_CHAT\tBUCKET\tWORKTREE\n");
  for (const row of rows) {
    process.stdout.write(
      `${row.size}\t${row.age}\t${row.merged}\t${row.dirty}\t${row.remote}\t${row.pr}\t${row.lastChat}\t${row.bucket}\t${row.worktree}\n`,
    );
  }
}

main();
