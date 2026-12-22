#!/usr/bin/env node
/**
 * List session files for the active workspace. Does not print their bodies.
 *
 * Paths follow shipwright-recall's procedure. Codex, Claude Code, and OpenCode
 * are the hosts this plugin targets. Cursor and Pi directories are included so
 * a transcript stored there is not ignored.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HARNESSES = ["auto", "claude", "codex", "opencode", "cursor", "pi"] as const;
export type Harness = (typeof HARNESSES)[number];
export type ConcreteHarness = Exclude<Harness, "auto">;

export interface SessionRow {
  harness: ConcreteHarness;
  path: string;
  modifiedMs: number;
}

export function resolveBestEffort(targetPath: string): string {
  const absPath = path.resolve(targetPath);
  try {
    return fs.realpathSync(absPath);
  } catch {
    const tail: string[] = [];
    let cur = absPath;
    while (true) {
      const parent = path.dirname(cur);
      if (parent === cur) return absPath;
      tail.unshift(path.basename(cur));
      cur = parent;
      try {
        return path.join(fs.realpathSync(cur), ...tail);
      } catch {
        // Keep walking up until an existing ancestor is found.
      }
    }
  }
}

export function toPosix(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

function samePath(left: string, right: string): boolean {
  const a = toPosix(resolveBestEffort(left));
  const b = toPosix(resolveBestEffort(right));
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export function cursorSlug(workspace: string): string {
  let text = toPosix(resolveBestEffort(workspace));
  if (text.startsWith("/")) {
    text = text.slice(1);
  }
  if (process.platform === "win32") {
    text = text.replace(/:/g, "-");
  }
  return text.replace(/\//g, "-");
}

export function claudeSlug(workspace: string): string {
  return toPosix(resolveBestEffort(workspace)).replace(/[^A-Za-z0-9]/g, "-");
}

export function roots(home: string, workspace: string): Array<[ConcreteHarness, string]> {
  const cursor = cursorSlug(workspace);
  const claude = claudeSlug(workspace);
  return [
    ["claude", path.join(home, ".claude", "projects", claude)],
    ["codex", path.join(home, ".codex", "sessions")],
    ["opencode", path.join(home, ".local", "share", "opencode", "storage", "session")],
    ["cursor", path.join(home, ".cursor", "projects", cursor, "agent-transcripts")],
    ["pi", path.join(home, ".pi", "agent", "sessions", `--${cursor}--`)],
  ];
}

function readFirstLine(filePath: string): string | null {
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, "r");
    const chunkSize = 8192;
    const buf = Buffer.allocUnsafe(chunkSize);
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const bytesRead = fs.readSync(fd, buf, 0, chunkSize, null);
      if (bytesRead === 0) break;
      const slice = buf.subarray(0, bytesRead);
      const newlineIndex = slice.indexOf(0x0a);
      if (newlineIndex >= 0) {
        chunks.push(Buffer.from(slice.subarray(0, newlineIndex + 1)));
        total += newlineIndex + 1;
        break;
      }
      chunks.push(Buffer.from(slice));
      total += bytesRead;
    }
    return Buffer.concat(chunks, total).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors.
      }
    }
  }
}

export function codexMatches(filePath: string, workspace: string): boolean {
  const first = readFirstLine(filePath);
  if (first === null) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(first);
  } catch {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return false;
  }
  const payload = (parsed as Record<string, unknown>).payload;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return false;
  }
  const cwd = (payload as Record<string, unknown>).cwd;
  if (typeof cwd !== "string") {
    return false;
  }
  return samePath(cwd, workspace);
}

export function opencodeMatches(filePath: string, workspace: string): boolean {
  let header: string;
  try {
    header = fs.readFileSync(filePath, "utf8").slice(0, 4096);
  } catch {
    return false;
  }
  let data: unknown = {};
  try {
    data = JSON.parse(header);
  } catch {
    data = {};
  }
  const wanted = toPosix(resolveBestEffort(workspace));
  if (typeof data === "object" && data !== null && !Array.isArray(data)) {
    const record = data as Record<string, unknown>;
    for (const key of ["cwd", "path", "directory", "workspace"] as const) {
      const value = record[key];
      if (typeof value === "string" && samePath(value, workspace)) {
        return true;
      }
    }
  }
  return header.includes(wanted);
}

function isDirSafe(targetPath: string): boolean {
  try {
    return fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

function walkFiles(rootDir: string): string[] {
  const results: string[] = [];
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
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        results.push(full);
      } else if (entry.isSymbolicLink()) {
        try {
          const stat = fs.statSync(full);
          if (stat.isDirectory()) {
            stack.push(full);
          } else if (stat.isFile()) {
            results.push(full);
          }
        } catch {
          // Ignore broken symlinks.
        }
      }
    }
  }
  return results;
}

export function collect(
  home: string,
  workspace: string,
  harness: Harness,
  days: number | null,
): SessionRow[] {
  const cutoffMs = days === null ? null : Date.now() - days * 86_400_000;
  const found: SessionRow[] = [];
  for (const [name, root] of roots(home, workspace)) {
    if ((harness !== "auto" && harness !== name) || !isDirSafe(root)) {
      continue;
    }
    for (const filePath of walkFiles(root)) {
      if (name === "codex" && !codexMatches(filePath, workspace)) {
        continue;
      }
      if (name === "opencode" && path.extname(filePath) !== ".json") {
        continue;
      }
      if (name === "opencode" && !opencodeMatches(filePath, workspace)) {
        continue;
      }
      if ((name === "claude" || name === "cursor" || name === "pi") && path.extname(filePath) !== ".jsonl") {
        continue;
      }
      let modifiedMs: number;
      try {
        modifiedMs = fs.statSync(filePath).mtimeMs;
      } catch {
        continue;
      }
      if (cutoffMs !== null && modifiedMs < cutoffMs) {
        continue;
      }
      found.push({ harness: name, path: filePath, modifiedMs });
    }
  }
  found.sort((a, b) => b.modifiedMs - a.modifiedMs);
  return found;
}

function formatUtcTimestamp(modifiedMs: number): string {
  const wholeSeconds = Math.floor(modifiedMs / 1000) * 1000;
  return new Date(wholeSeconds).toISOString().replace(/\.\d{3}Z$/, "Z");
}

const HELP_TEXT = [
  "usage: find_sessions.ts [-h] --workspace WORKSPACE [--home HOME]",
  "                        [--harness {auto,claude,codex,opencode,cursor,pi}]",
  "                        [--days DAYS] [--all-time]",
  "",
  "List session files for the active workspace. Does not print their bodies.",
  "",
  "options:",
  "  -h, --help            show this help message and exit",
  "  --workspace WORKSPACE",
  "  --home HOME",
  "  --harness {auto,claude,codex,opencode,cursor,pi}",
  "  --days DAYS",
  "  --all-time",
].join("\n");

interface ParsedArgs {
  help: boolean;
  workspace?: string;
  home: string;
  harness: Harness;
  days: number;
  allTime: boolean;
}

function parseIntArg(flag: string, raw: string): number {
  if (!/^[+-]?\d+$/.test(raw.trim())) {
    throw new Error(`argument ${flag}: invalid int value: ${JSON.stringify(raw)}`);
  }
  return Number.parseInt(raw, 10);
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const out: ParsedArgs = {
    help: false,
    home: os.homedir(),
    harness: "auto",
    days: 7,
    allTime: false,
  };
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      out.help = true;
      return out;
    }
    if (arg === "--all-time") {
      out.allTime = true;
      i += 1;
      continue;
    }
    const eq = arg.indexOf("=");
    const flag = eq >= 0 ? arg.slice(0, eq) : arg;
    const takeValue = (): string => {
      if (eq >= 0) {
        i += 1;
        return arg.slice(eq + 1);
      }
      if (i + 1 >= argv.length) {
        throw new Error(`argument ${flag}: expected one argument`);
      }
      const val = argv[i + 1];
      i += 2;
      return val;
    };
    if (flag === "--workspace") {
      out.workspace = takeValue();
    } else if (flag === "--home") {
      out.home = takeValue();
    } else if (flag === "--harness") {
      const value = takeValue();
      if (!(HARNESSES as readonly string[]).includes(value)) {
        throw new Error(
          `argument --harness: invalid choice: ${JSON.stringify(value)} (choose from ${HARNESSES.join(", ")})`,
        );
      }
      out.harness = value as Harness;
    } else if (flag === "--days") {
      out.days = parseIntArg("--days", takeValue());
    } else {
      throw new Error(`unrecognized arguments: ${arg}`);
    }
  }
  if (!out.workspace) {
    throw new Error("the following arguments are required: --workspace");
  }
  return out;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`find_sessions.ts: error: ${message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }
  const workspace = resolveBestEffort(args.workspace!);
  const rows = collect(args.home, workspace, args.harness, args.allTime ? null : args.days);
  for (const row of rows) {
    const stamp = formatUtcTimestamp(row.modifiedMs);
    process.stdout.write(`${stamp}\t${row.harness}\t${row.path}\n`);
  }
  process.stderr.write(`${rows.length} session files\n`);
  return 0;
}

function isMain(metaUrl: string): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  const normalize = (p: string): string => {
    const resolved = resolveBestEffort(p);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return normalize(argv1) === normalize(selfPath);
}

if (isMain(import.meta.url)) {
  process.exit(main());
}
