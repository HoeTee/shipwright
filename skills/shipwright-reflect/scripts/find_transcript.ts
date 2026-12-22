#!/usr/bin/env node
/**
 * Find this workspace's transcript without scanning other projects.
 *
 * Known layouts: Claude Code's project slug directory, Codex rollout files
 * whose first line names this workspace, and an optional OpenCode directory
 * passed with --extra-dir.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

function pathKey(targetPath: string): string {
  const resolved = resolveBestEffort(targetPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function slugifyPath(rawPath: string): string {
  return rawPath.replace(/[^A-Za-z0-9]/g, "-");
}

export function claudeSlug(workspace: string): string {
  return slugifyPath(resolveBestEffort(workspace));
}

export function firstText(filePath: string, limit = 40): string {
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, "r");
    const chunkSize = 8192;
    const buf = Buffer.allocUnsafe(chunkSize);
    const chunks: Buffer[] = [];
    let total = 0;
    let linesFound = 0;
    while (linesFound < limit) {
      const bytesRead = fs.readSync(fd, buf, 0, chunkSize, null);
      if (bytesRead === 0) break;
      const slice = buf.subarray(0, bytesRead);
      let start = 0;
      let cutAt = -1;
      while (linesFound < limit) {
        const nl = slice.indexOf(0x0a, start);
        if (nl < 0) break;
        linesFound += 1;
        start = nl + 1;
        if (linesFound === limit) {
          cutAt = start;
          break;
        }
      }
      if (cutAt >= 0) {
        chunks.push(Buffer.from(slice.subarray(0, cutAt)));
        total += cutAt;
        break;
      }
      chunks.push(Buffer.from(slice));
      total += bytesRead;
    }
    return Buffer.concat(chunks, total).toString("utf8");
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

export function jsonObjects(text: string): unknown[] {
  const rows: unknown[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      continue;
    }
  }
  return rows;
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectStrings(item, out);
    }
  } else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value as Record<string, unknown>)) {
      collectStrings(item, out);
    }
  }
}

export function openingText(filePath: string): string {
  const blob = firstText(filePath);
  const parts: string[] = [blob];
  for (const row of jsonObjects(blob)) {
    collectStrings(row, parts);
  }
  return parts.join("\n");
}

export function codexCwd(filePath: string): string {
  let first = "";
  try {
    first = firstText(filePath, 1);
  } catch {
    return "";
  }
  let row: unknown;
  try {
    row = JSON.parse(first);
  } catch {
    return "";
  }
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    return "";
  }
  const rec = row as Record<string, unknown>;
  const payload = rec.payload;
  if (typeof payload === "object" && payload !== null && !Array.isArray(payload)) {
    const cwd = (payload as Record<string, unknown>).cwd;
    if (typeof cwd === "string") return cwd;
  }
  if (typeof rec.cwd === "string") {
    return rec.cwd;
  }
  return "";
}

function isDirSafe(targetPath: string): boolean {
  try {
    return fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

function sortByMtimeDesc(files: string[]): string[] {
  const withTime = files.map((filePath) => {
    let mtimeMs = 0;
    try {
      mtimeMs = fs.statSync(filePath).mtimeMs;
    } catch {
      mtimeMs = 0;
    }
    return { filePath, mtimeMs };
  });
  withTime.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return withTime.map((item) => item.filePath);
}

export function claudeCandidates(workspace: string, home: string): string[] {
  const root = path.join(home, ".claude", "projects", claudeSlug(workspace));
  if (!isDirSafe(root)) return [];
  const matches: string[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.name.endsWith(".jsonl")) continue;
    const full = path.join(root, entry.name);
    if (entry.isFile() || (entry.isSymbolicLink() && safeIsFile(full))) {
      matches.push(full);
    }
  }
  return sortByMtimeDesc(matches);
}

function safeIsFile(targetPath: string): boolean {
  try {
    return fs.statSync(targetPath).isFile();
  } catch {
    return false;
  }
}

function walkRolloutFiles(rootDir: string): string[] {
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
      } else if (
        entry.name.startsWith("rollout-") &&
        entry.name.endsWith(".jsonl") &&
        (entry.isFile() || (entry.isSymbolicLink() && safeIsFile(full)))
      ) {
        results.push(full);
      } else if (entry.isSymbolicLink() && isDirSafe(full)) {
        stack.push(full);
      }
    }
  }
  return results;
}

export function codexCandidates(workspace: string, home: string, scanLimit: number): string[] {
  const root = path.join(home, ".codex", "sessions");
  if (!isDirSafe(root)) return [];
  const wanted = pathKey(workspace);
  const files = sortByMtimeDesc(walkRolloutFiles(root));
  const matched: string[] = [];
  const limit = Math.max(0, scanLimit);
  for (const filePath of files.slice(0, limit)) {
    const cwd = codexCwd(filePath);
    if (cwd && pathKey(cwd) === wanted) {
      matched.push(filePath);
    }
  }
  return matched;
}

export function extraCandidates(extraDir: string): string[] {
  if (!isDirSafe(extraDir)) return [];
  const matches: string[] = [];
  for (const entry of fs.readdirSync(extraDir, { withFileTypes: true })) {
    if (!entry.name.endsWith(".jsonl")) continue;
    const full = path.join(extraDir, entry.name);
    if (entry.isFile() || (entry.isSymbolicLink() && safeIsFile(full))) {
      matches.push(full);
    }
  }
  return sortByMtimeDesc(matches);
}

export function matching(paths: string[], prompt: string): string[] {
  if (!prompt) return paths;
  return paths.filter((filePath) => openingText(filePath).includes(prompt));
}

export interface FindTranscriptOptions {
  home: string;
  extraDir: string | null;
  scanLimit: number;
}

export function findTranscripts(
  workspace: string,
  prompt: string,
  options: FindTranscriptOptions,
): string[] {
  const found: string[] = [];
  found.push(...matching(claudeCandidates(workspace, options.home), prompt));
  found.push(...matching(codexCandidates(workspace, options.home, options.scanLimit), prompt));
  if (options.extraDir !== null) {
    found.push(...matching(extraCandidates(options.extraDir), prompt));
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const filePath of found) {
    const resolved = resolveBestEffort(filePath);
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(resolved);
    }
  }
  return unique;
}

function expandHome(targetPath: string): string {
  if (targetPath === "~") return os.homedir();
  if (targetPath.startsWith("~/") || targetPath.startsWith("~\\")) {
    return path.join(os.homedir(), targetPath.slice(2));
  }
  return targetPath;
}

export function selfTest(): number {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-find-transcript-"));
  try {
    const home = path.join(tmp, "home");
    const workspace = path.join(tmp, "proj");
    const other = path.join(tmp, "other");
    fs.mkdirSync(workspace);
    fs.mkdirSync(other);
    const prompt = "shipwright reflect unique opening";
    const good = path.join(home, ".claude", "projects", claudeSlug(workspace));
    fs.mkdirSync(good, { recursive: true });
    fs.writeFileSync(
      path.join(good, "sess.jsonl"),
      `${JSON.stringify({ message: { content: [{ text: prompt }] } })}\n`,
      "utf8",
    );
    const foreign = path.join(home, ".claude", "projects", claudeSlug(other));
    fs.mkdirSync(foreign, { recursive: true });
    fs.writeFileSync(
      path.join(foreign, "nope.jsonl"),
      `${JSON.stringify({ message: { content: [{ text: prompt }] } })}\n`,
      "utf8",
    );
    const day = path.join(home, ".codex", "sessions", "2026", "11", "11");
    fs.mkdirSync(day, { recursive: true });
    fs.writeFileSync(
      path.join(day, "rollout-a.jsonl"),
      `${JSON.stringify({ payload: { cwd: resolveBestEffort(workspace) } })}\n${JSON.stringify({ text: prompt })}\n`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(day, "rollout-b.jsonl"),
      `${JSON.stringify({ payload: { cwd: resolveBestEffort(other) } })}\n${JSON.stringify({ text: prompt })}\n`,
      "utf8",
    );
    const extra = path.join(tmp, "opencode");
    fs.mkdirSync(extra);
    fs.writeFileSync(path.join(extra, "s.jsonl"), `${JSON.stringify({ text: prompt })}\n`, "utf8");

    const rows = findTranscripts(workspace, prompt, { home, extraDir: extra, scanLimit: 20 });
    const names = new Set(rows.map((p) => path.basename(p)));
    assert.deepEqual(names, new Set(["sess.jsonl", "rollout-a.jsonl", "s.jsonl"]));
    assert.equal(slugifyPath("/tmp/My Proj"), "-tmp-My-Proj");
    if (process.platform !== "win32") {
      assert.equal(claudeSlug("/tmp/My Proj"), "-tmp-My-Proj");
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  process.stdout.write("find_transcript self-test ok\n");
  return 0;
}

const HELP_TEXT = [
  "usage: find_transcript.ts [-h] [--workspace WORKSPACE] [--prompt PROMPT]",
  "                          [--extra-dir EXTRA_DIR] [--home HOME]",
  "                          [--scan-limit SCAN_LIMIT] [--self-test]",
  "",
  "Find this workspace's session transcript.",
  "",
  "options:",
  "  -h, --help            show this help message and exit",
  "  --workspace WORKSPACE",
  "  --prompt PROMPT       Opening user prompt to confirm the file",
  "  --extra-dir EXTRA_DIR OpenCode (or other host) session directory for this workspace only",
  "  --home HOME",
  "  --scan-limit SCAN_LIMIT",
  "  --self-test",
].join("\n");

interface ParsedArgs {
  help: boolean;
  workspace: string;
  prompt: string;
  extraDir?: string;
  home: string;
  scanLimit: number;
  selfTest: boolean;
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
    workspace: ".",
    prompt: "",
    home: os.homedir(),
    scanLimit: 200,
    selfTest: false,
  };
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      out.help = true;
      return out;
    }
    if (arg === "--self-test") {
      out.selfTest = true;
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
    } else if (flag === "--prompt") {
      out.prompt = takeValue();
    } else if (flag === "--extra-dir") {
      out.extraDir = takeValue();
    } else if (flag === "--home") {
      out.home = takeValue();
    } else if (flag === "--scan-limit") {
      out.scanLimit = parseIntArg("--scan-limit", takeValue());
    } else {
      throw new Error(`unrecognized arguments: ${arg}`);
    }
  }
  return out;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`find_transcript.ts: error: ${message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }
  if (args.selfTest) {
    return selfTest();
  }
  const workspace = resolveBestEffort(args.workspace);
  const extra = args.extraDir ? resolveBestEffort(args.extraDir) : null;
  const rows = findTranscripts(workspace, args.prompt, {
    home: expandHome(args.home),
    extraDir: extra,
    scanLimit: args.scanLimit,
  });
  if (rows.length === 0) {
    process.stdout.write("No transcript matched this workspace. Pass a tight digest of the session.\n");
    return 2;
  }
  for (const filePath of rows) {
    process.stdout.write(`${filePath}\n`);
  }
  return 0;
}

function isMain(metaUrl: string): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  return pathKey(argv1) === pathKey(selfPath);
}

if (isMain(import.meta.url)) {
  process.exit(main());
}
