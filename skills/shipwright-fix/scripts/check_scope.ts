#!/usr/bin/env node
/** Check committed, staged, unstaged and untracked paths against an explicit scope. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const WINDOWS_GITDIR = /^gitdir:\s*[a-z]:[/\\]/im;
export const WSL_DRIVE_PATH = /^\/mnt\/([a-z])(\/.*)?$/i;
export const GIT_EXE_FALLBACK = "/mnt/c/Program Files/Git/cmd/git.exe";

export interface RunResult {
  status: number | null;
  stdout: Buffer | string;
  stderr: Buffer | string;
  error?: Error;
}

export interface ScopeDeps {
  platform?: NodeJS.Platform;
  readFileText?: (filePath: string) => string;
  isFile?: (filePath: string) => boolean;
  which?: (command: string) => string | null;
  runCommand?: (
    command: string,
    args: readonly string[],
    options: { text?: boolean },
  ) => RunResult;
  isWslFn?: () => boolean;
  resolveGitExeFn?: () => string | null;
  toWindowsPathFn?: (inputPath: string) => string;
}

function defaultIsFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function defaultReadFileText(filePath: string): string {
  return fs.readFileSync(filePath, "utf8");
}

export function defaultWhich(command: string): string | null {
  if (command.includes("/") || command.includes("\\")) {
    return defaultIsFile(command) ? command : null;
  }
  const envPath = process.env.PATH ?? "";
  const dirs = envPath.split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
      : [""];
  for (const dir of dirs) {
    const exact = path.join(dir, command);
    if (defaultIsFile(exact)) {
      return exact;
    }
    if (process.platform === "win32") {
      for (const ext of exts) {
        const candidate = path.join(dir, `${command}${ext}`);
        if (defaultIsFile(candidate)) {
          return candidate;
        }
      }
    }
  }
  return null;
}

function defaultRunCommand(
  command: string,
  args: readonly string[],
  options: { text?: boolean },
): RunResult {
  if (options.text) {
    const res = spawnSync(command, [...args], {
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    return {
      status: res.status,
      stdout: res.stdout ?? "",
      stderr: res.stderr ?? "",
      error: res.error,
    };
  }
  const res = spawnSync(command, [...args], {
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? Buffer.alloc(0),
    stderr: res.stderr ?? Buffer.alloc(0),
    error: res.error,
  };
}

export function isWsl(deps: ScopeDeps = {}): boolean {
  const platform = deps.platform ?? process.platform;
  if (platform === "win32") {
    return false;
  }
  const readFileText = deps.readFileText ?? defaultReadFileText;
  try {
    const version = readFileText("/proc/version");
    return version.toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
}

export function needsWindowsGit(repo: string, deps: ScopeDeps = {}): boolean {
  const checkWsl = deps.isWslFn ?? (() => isWsl(deps));
  if (!checkWsl()) {
    return false;
  }
  const isFile = deps.isFile ?? defaultIsFile;
  const readFileText = deps.readFileText ?? defaultReadFileText;
  const pointer = path.join(repo, ".git");
  try {
    return isFile(pointer) && WINDOWS_GITDIR.test(readFileText(pointer));
  } catch {
    return false;
  }
}

export function toWindowsPath(inputPath: string, deps: ScopeDeps = {}): string {
  const text = inputPath.replaceAll("\\", "/");
  const which = deps.which ?? defaultWhich;
  const runCommand = deps.runCommand ?? defaultRunCommand;
  const wslpath = which("wslpath");
  if (wslpath) {
    const result = runCommand(wslpath, ["-w", text], { text: true });
    const stdoutText =
      typeof result.stdout === "string" ? result.stdout : result.stdout.toString("utf8");
    if (!result.error && result.status === 0 && stdoutText.trim()) {
      return stdoutText.trim();
    }
  }
  const drive = WSL_DRIVE_PATH.exec(text);
  if (drive) {
    return `${drive[1].toUpperCase()}:${drive[2] || "/"}`.replaceAll("/", "\\");
  }
  throw new Error(`${text} is not a Windows drive path`);
}

export function resolveGitExe(deps: ScopeDeps = {}): string | null {
  const which = deps.which ?? defaultWhich;
  const isFile = deps.isFile ?? defaultIsFile;
  return which("git.exe") || (isFile(GIT_EXE_FALLBACK) ? GIT_EXE_FALLBACK : null);
}

export function git(repo: string, args: readonly string[], deps: ScopeDeps = {}): Buffer {
  const runCommand = deps.runCommand ?? defaultRunCommand;
  let command: string;
  let commandArgs: string[];
  if (needsWindowsGit(repo, deps)) {
    const resolveExe = deps.resolveGitExeFn ?? (() => resolveGitExe(deps));
    const exe = resolveExe();
    if (!exe) {
      throw new Error(
        "git.exe is required because the worktree .git file points at a Windows drive",
      );
    }
    const convert = deps.toWindowsPathFn ?? ((p: string) => toWindowsPath(p, deps));
    command = exe;
    commandArgs = ["-C", convert(repo), ...args];
  } else {
    command = "git";
    commandArgs = ["-C", repo, ...args];
  }
  const result = runCommand(command, commandArgs, { text: false });
  if (result.error) {
    throw new Error(result.error.message || "git failed");
  }
  if (result.status !== 0) {
    const stderrText =
      typeof result.stderr === "string"
        ? result.stderr
        : result.stderr.toString("utf8");
    throw new Error(stderrText.trim() || "git failed");
  }
  return Buffer.isBuffer(result.stdout)
    ? result.stdout
    : Buffer.from(result.stdout, "utf8");
}

export function commit(repo: string, ref: string, deps: ScopeDeps = {}): string {
  return git(repo, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`], deps)
    .toString("utf8")
    .trim();
}

function splitNullBuffer(buf: Buffer): string[] {
  const items: string[] = [];
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0) {
      if (i > start) {
        items.push(buf.subarray(start, i).toString("utf8"));
      }
      start = i + 1;
    }
  }
  if (start < buf.length) {
    items.push(buf.subarray(start).toString("utf8"));
  }
  return items;
}

export function changedPaths(
  repo: string,
  baseline: string,
  candidate: string,
  deps: ScopeDeps = {},
): [string, string, string[]] {
  const baseSha = commit(repo, baseline, deps);
  const candSha = commit(repo, candidate, deps);
  if (commit(repo, "HEAD", deps) !== candSha) {
    throw new Error("HEAD moved away from the pinned candidate; repin and review again");
  }
  const paths = new Set<string>();
  const queries: ReadonlyArray<readonly string[]> = [
    ["diff", "--name-only", "--no-renames", "-z", baseSha, candSha, "--"],
    ["diff", "--cached", "--name-only", "--no-renames", "-z", candSha, "--"],
    ["diff", "--name-only", "--no-renames", "-z", "--"],
    ["ls-files", "--others", "--exclude-standard", "-z"],
  ];
  for (const args of queries) {
    for (const p of splitNullBuffer(git(repo, args, deps))) {
      paths.add(p);
    }
  }
  const sorted = [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return [baseSha, candSha, sorted];
}

function escapeRegExpChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Match Python fnmatch.fnmatchcase semantics exactly (case-sensitive, * matches /). */
export function fnmatchcase(name: string, pattern: string): boolean {
  let i = 0;
  const n = pattern.length;
  let regex = "^";
  while (i < n) {
    const ch = pattern[i++];
    if (ch === "*") {
      regex += ".*";
    } else if (ch === "?") {
      regex += ".";
    } else if (ch === "[") {
      let j = i;
      if (j < n && pattern[j] === "!") j++;
      if (j < n && pattern[j] === "]") j++;
      while (j < n && pattern[j] !== "]") j++;
      if (j >= n) {
        regex += "\\[";
      } else {
        let stuff = pattern.slice(i, j);
        if (stuff.startsWith("!")) {
          stuff = "^" + stuff.slice(1);
        } else if (stuff.startsWith("^")) {
          stuff = "\\" + stuff;
        }
        stuff = stuff.replaceAll("\\", "\\\\").replaceAll("[", "\\[");
        regex += `[${stuff}]`;
        i = j + 1;
      }
    } else {
      regex += escapeRegExpChar(ch);
    }
  }
  regex += "$";
  return new RegExp(regex, "s").test(name);
}

export function matches(filePath: string, pattern: string): boolean {
  if (pattern.endsWith("/")) {
    return filePath.startsWith(pattern);
  }
  if (pattern.includes("*") || pattern.includes("?") || pattern.includes("[")) {
    return fnmatchcase(filePath, pattern);
  }
  return filePath === pattern || filePath.startsWith(`${pattern}/`);
}

export function allowed(filePath: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => matches(filePath, pattern));
}

function jsonAscii(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (ch) =>
    `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

interface ParsedCli {
  help: boolean;
  repo: string;
  baseline?: string;
  candidate?: string;
  allow: string[];
}

function parseCliArgs(argv: readonly string[]): ParsedCli {
  const parsed: ParsedCli = {
    help: false,
    repo: process.cwd(),
    allow: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--repo") {
      if (i + 1 >= argv.length) throw new Error("--repo requires a value");
      parsed.repo = argv[++i];
    } else if (arg.startsWith("--repo=")) {
      parsed.repo = arg.slice("--repo=".length);
    } else if (arg === "--baseline") {
      if (i + 1 >= argv.length) throw new Error("--baseline requires a value");
      parsed.baseline = argv[++i];
    } else if (arg.startsWith("--baseline=")) {
      parsed.baseline = arg.slice("--baseline=".length);
    } else if (arg === "--candidate") {
      if (i + 1 >= argv.length) throw new Error("--candidate requires a value");
      parsed.candidate = argv[++i];
    } else if (arg.startsWith("--candidate=")) {
      parsed.candidate = arg.slice("--candidate=".length);
    } else if (arg === "--allow") {
      if (i + 1 >= argv.length) throw new Error("--allow requires a value");
      parsed.allow.push(argv[++i]);
    } else if (arg.startsWith("--allow=")) {
      parsed.allow.push(arg.slice("--allow=".length));
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }
  return parsed;
}

export function main(
  argv: readonly string[] = process.argv.slice(2),
  deps: ScopeDeps = {},
  writeStdout: (line: string) => void = (line) => process.stdout.write(line),
): number {
  let args: ParsedCli;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (args.help) {
    writeStdout(
      "Usage: node check_scope.ts [--repo PATH] --baseline REF --candidate REF --allow PATTERN [--allow PATTERN ...]\n\n" +
        "Check committed, staged, unstaged and untracked paths against an explicit scope.\n",
    );
    return 0;
  }
  if (!args.baseline || !args.candidate || args.allow.length === 0) {
    const missing: string[] = [];
    if (!args.baseline) missing.push("--baseline");
    if (!args.candidate) missing.push("--candidate");
    if (args.allow.length === 0) missing.push("--allow");
    process.stderr.write(`missing required arguments: ${missing.join(", ")}\n`);
    return 2;
  }
  try {
    const invalidAllow = args.allow.some(
      (p) =>
        p.startsWith("/") ||
        p.startsWith("\\") ||
        p.includes(":") ||
        p.split("/").includes("..") ||
        p.split("\\").includes(".."),
    );
    if (invalidAllow) {
      throw new Error("scope entries must stay relative to the repository");
    }
    const [baseline, candidate, paths] = changedPaths(
      args.repo,
      args.baseline,
      args.candidate,
      deps,
    );
    const outside = paths.filter((p) => !allowed(p, args.allow));
    writeStdout(
      `${jsonAscii({ baseline, candidate, paths, outside_scope: outside })}\n`,
    );
    return outside.length > 0 ? 1 : 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    writeStdout(`${jsonAscii({ error: message })}\n`);
    return 2;
  }
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      fs.realpathSync(process.argv[1]) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainModule()) {
  process.exitCode = main();
}
