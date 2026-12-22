#!/usr/bin/env node
// Append a well-formed row to a show-me-your-work decision log (TSV).
// Usage: node references/trail/log.ts <logfile> <phase> <decision> <why> <evidence> <result>

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const HEADER = "ts\tphase\tdecision\twhy\tevidence\tresult\n";

function cleanCell(value: string): string {
  // Strip tabs/newlines/CR so cells stay on one line, and prefix any cell
  // whose first char a spreadsheet would parse as a formula (=, +, -, @, ")
  // with a single quote.
  const singleLine = value.replace(/[\t\n\r]/g, " ");
  if (/^[=+\-@"]/.test(singleLine)) {
    return `'${singleLine}`;
  }
  return singleLine;
}

function fileNeedsHeader(filePath: string): boolean {
  try {
    return fs.statSync(filePath).size === 0;
  } catch {
    return true;
  }
}

function runGit(cwd: string, args: string[]): { status: number | null; stdout: string } {
  const res = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  });
  return {
    status: res.error ? null : res.status,
    stdout: typeof res.stdout === "string" ? res.stdout : "",
  };
}

function ensureLocalExclude(logfile: string): void {
  const logdirAbs = path.resolve(path.dirname(logfile));
  const inside = runGit(logdirAbs, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") {
    return;
  }

  const logname = path.basename(logfile);
  const tracked = runGit(logdirAbs, ["ls-files", "--error-unmatch", "--", logname]);
  if (tracked.status === 0) {
    return;
  }

  const ignored = runGit(logdirAbs, ["check-ignore", "-q", "--", logname]);
  if (ignored.status === 0) {
    return;
  }

  try {
    const excludeRes = runGit(logdirAbs, [
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "info/exclude",
    ]);
    if (excludeRes.status !== 0) {
      throw new Error("git rev-parse --git-path info/exclude failed");
    }
    const excludePath = excludeRes.stdout.trim();
    if (!excludePath) {
      throw new Error("empty info/exclude path");
    }

    const prefixRes = runGit(logdirAbs, ["rev-parse", "--show-prefix"]);
    if (prefixRes.status !== 0) {
      throw new Error("git rev-parse --show-prefix failed");
    }
    const rawPrefix = prefixRes.stdout.replace(/[\r\n]+$/, "").replace(/\\/g, "/");
    const normalizedPrefix = rawPrefix && !rawPrefix.endsWith("/") ? `${rawPrefix}/` : rawPrefix;
    const normalizedName = logname.replace(/\\/g, "/");
    const entry = `/${normalizedPrefix}${normalizedName}`;

    fs.mkdirSync(path.dirname(excludePath), { recursive: true });

    let leadingNewline = "";
    try {
      const existing = fs.readFileSync(excludePath, "utf8");
      if (existing.length > 0 && !existing.endsWith("\n")) {
        leadingNewline = "\n";
      }
    } catch {
      // info/exclude may not exist yet
    }

    fs.appendFileSync(excludePath, `${leadingNewline}${entry}\n`, "utf8");
  } catch {
    process.stderr.write(
      `log.ts: could not add ${logfile} to info/exclude, so git status lists it\n`,
    );
  }
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.length !== 6) {
    process.stderr.write(
      "usage: node references/trail/log.ts <logfile> <phase> <decision> <why> <evidence> <result>\n",
    );
    process.exit(1);
  }

  const [logfile, phase, decision, why, evidence, result] = args;

  const logdir = path.dirname(logfile);
  if (logdir && logdir !== "." && !fs.existsSync(logdir)) {
    fs.mkdirSync(logdir, { recursive: true });
  }

  // Always append, never overwrite. On flaky/network filesystems a failed stat
  // would at worst add a stray header line rather than destroying prior rows.
  if (fileNeedsHeader(logfile)) {
    fs.appendFileSync(logfile, HEADER, "utf8");
  }

  // Keep a log inside a git worktree out of `git status` without editing `.gitignore`.
  ensureLocalExclude(logfile);

  const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const row = `${[ts, phase, decision, why, evidence, result].map((v, idx) => (idx === 0 ? v : cleanCell(v))).join("\t")}\n`;
  fs.appendFileSync(logfile, row, "utf8");
}

main();
