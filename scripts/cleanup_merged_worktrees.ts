#!/usr/bin/env node
/** Remove task-created worker worktrees that a verified local landing already merged. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const WINDOWS_GITDIR = /^gitdir:\s*[a-z]:[/\\]/im;
export const WSL_DRIVE_PATH = /^\/mnt\/([a-z])(\/.*)?$/i;
export const WINDOWS_DRIVE_PATH = /^([a-z]):(\/.*)?$/i;
export const GIT_EXE_FALLBACK = "/mnt/c/Program Files/Git/cmd/git.exe";
export const TRANSIENT_LOCK =
  /permission denied|access is denied|being used by another process|used by another process|open in another program|resource busy|sharing violation|device or resource busy|directory not empty/i;
export const RETRY_SECONDS = 0.5;

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface WorktreeEntry {
  path: string;
  head: string;
  branch: string;
  locked: boolean;
  prunable: boolean;
}

export interface SkipEntry {
  path: string;
  reason: string;
}

export interface ErrorEntry {
  path?: string;
  error: string;
  detail?: string;
}

export interface CleanupResult {
  ok: boolean;
  destination: string;
  branch: string;
  landed: string;
  dry_run: boolean;
  deleted: string[];
  skipped: SkipEntry[];
  would_delete: string[];
  pruned: boolean;
  reason?: string;
  errors?: ErrorEntry[];
}

export interface CleanupDeps {
  platform?: NodeJS.Platform;
  readText?: (filePath: string) => string;
  isFile?: (filePath: string) => boolean;
  which?: (cmd: string) => string | null;
  run?: (command: string[], options: { stdio: "ignore-pipe" }) => RunResult;
  sleep?: (seconds: number) => void;
  isWsl?: () => boolean;
  resolveGitExe?: () => string | null;
  toWindowsPath?: (inputPath: string) => string;
  fromWindowsPath?: (text: string) => string;
  abspath?: (text: string) => string;
  realpath?: (text: string) => string;
  normcase?: (text: string) => string;
  writeStdout?: (text: string) => void;
  writeStderr?: (text: string) => void;
}

export function which(cmd: string): string | null {
  if (!cmd) return null;
  const hasSep = cmd.includes("/") || cmd.includes("\\");
  const isWin = process.platform === "win32";
  const exts = isWin
    ? (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
    : [""];

  const canExec = (candidate: string): boolean => {
    try {
      const stat = fs.statSync(candidate);
      if (!stat.isFile()) return false;
      if (!isWin) {
        fs.accessSync(candidate, fs.constants.X_OK);
      }
      return true;
    } catch {
      return false;
    }
  };

  const candidatesFor = (base: string): string[] => {
    if (!isWin) return [base];
    const list = [base];
    const lower = base.toLowerCase();
    for (const ext of exts) {
      if (!lower.endsWith(ext.toLowerCase())) {
        list.push(base + ext);
      }
    }
    return list;
  };

  if (hasSep) {
    for (const candidate of candidatesFor(cmd)) {
      if (canExec(candidate)) return candidate;
    }
    return null;
  }

  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const cleaned = dir.replace(/^"(.*)"$/, "$1");
    for (const candidate of candidatesFor(path.join(cleaned, cmd))) {
      if (canExec(candidate)) return candidate;
    }
  }
  return null;
}

function defaultIsFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDir(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function lexists(targetPath: string): boolean {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

export function defaultRun(command: string[]): RunResult {
  const res = spawnSync(command[0], command.slice(1), {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: res.error ? 1 : res.status,
    stdout: typeof res.stdout === "string" ? res.stdout : "",
    stderr: typeof res.stderr === "string" ? res.stderr : "",
  };
}

function defaultSleep(seconds: number): void {
  const ms = Math.max(0, Math.round(seconds * 1000));
  if (ms === 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function isWsl(deps: CleanupDeps = {}): boolean {
  if (deps.isWsl) return deps.isWsl();
  const platform = deps.platform ?? process.platform;
  if (platform === "win32") return false;
  try {
    const readText = deps.readText ?? ((p: string) => fs.readFileSync(p, "utf8"));
    const version = readText("/proc/version");
    return version.toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
}

export function needsWindowsGit(worktree: string, deps: CleanupDeps = {}): boolean {
  if (!isWsl(deps)) return false;
  const pointer = path.join(worktree, ".git");
  const isFile = deps.isFile ?? defaultIsFile;
  const readText = deps.readText ?? ((p: string) => fs.readFileSync(p, "utf8"));
  try {
    if (isFile(pointer)) {
      return WINDOWS_GITDIR.test(readText(pointer));
    }
    const worktreesDir = path.join(pointer, "worktrees");
    if (!isDir(worktreesDir)) return false;
    const targets: string[] = [];
    for (const entry of fs.readdirSync(worktreesDir)) {
      const gitdirFile = path.join(worktreesDir, entry, "gitdir");
      if (isFile(gitdirFile)) {
        targets.push(readText(gitdirFile));
      }
    }
    return targets.some((text) => WINDOWS_DRIVE_PATH.test(text.trim().replace(/\\/g, "/")));
  } catch {
    return false;
  }
}

export function toWindowsPath(inputPath: string, deps: CleanupDeps = {}): string {
  if (deps.toWindowsPath) return deps.toWindowsPath(inputPath);
  const text = String(inputPath).replace(/\\/g, "/");
  const whichFn = deps.which ?? which;
  const wslpath = whichFn("wslpath");
  if (wslpath) {
    const runFn = deps.run ?? defaultRun;
    const result = runFn([wslpath, "-w", text], { stdio: "ignore-pipe" });
    if (result.status === 0 && result.stdout.trim()) {
      return result.stdout.trim();
    }
  }
  const drive = text.match(WSL_DRIVE_PATH);
  if (drive) {
    return `${drive[1].toUpperCase()}:${drive[2] || "/"}`.replace(/\//g, "\\");
  }
  throw new Error(`${text} is not a Windows drive path`);
}

export function fromWindowsPath(text: string, deps: CleanupDeps = {}): string {
  if (deps.fromWindowsPath) return deps.fromWindowsPath(text);
  const drive = text.trim().replace(/\\/g, "/").match(WINDOWS_DRIVE_PATH);
  if (!drive) {
    throw new Error(`${text} is not a Windows drive path`);
  }
  return "/mnt/" + drive[1].toLowerCase() + (drive[2] || "/");
}

export function resolveGitExe(deps: CleanupDeps = {}): string | null {
  if (deps.resolveGitExe) return deps.resolveGitExe();
  const whichFn = deps.which ?? which;
  const isFile = deps.isFile ?? defaultIsFile;
  return whichFn("git.exe") || (isFile(GIT_EXE_FALLBACK) ? GIT_EXE_FALLBACK : null);
}

function realpathBestEffort(absPath: string): string {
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
        // keep walking up
      }
    }
  }
}

export function pathKey(text: string, deps: CleanupDeps = {}): string {
  const platform = deps.platform ?? process.platform;
  const abspath = deps.abspath ?? ((p: string) => path.resolve(p));
  const realpath = deps.realpath ?? realpathBestEffort;
  const normcase =
    deps.normcase ??
    ((p: string) => (platform === "win32" ? p.replace(/\//g, "\\").toLowerCase() : p));
  let key: string;
  try {
    key = normcase(realpath(abspath(text)));
  } catch {
    key = normcase(abspath(text));
  }
  return WSL_DRIVE_PATH.test(key) && isWsl(deps) ? key.toLowerCase() : key;
}

export function parseWorktrees(text: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      current = {
        path: line.slice("worktree ".length),
        head: "",
        branch: "",
        locked: false,
        prunable: false,
      };
      entries.push(current);
    } else if (current === null) {
      continue;
    } else if (!line.trim()) {
      current = null;
    } else if (line.startsWith("HEAD ")) {
      current.head = line.slice("HEAD ".length).trim();
    } else if (line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).trim();
    } else if (line.startsWith("locked")) {
      current.locked = true;
    } else if (line.startsWith("prunable")) {
      current.prunable = true;
    }
  }
  return entries;
}

export function cleanup(
  destination: string,
  branch: string,
  landed: string,
  requested: readonly string[],
  dryRun = false,
  deps: CleanupDeps = {},
): CleanupResult {
  const uniqueRequested = Array.from(new Set(requested));
  const trimmedLanded = landed.trim();
  const result: CleanupResult = {
    ok: false,
    destination,
    branch,
    landed: trimmedLanded,
    dry_run: dryRun,
    deleted: [],
    skipped: [],
    would_delete: [],
    pruned: false,
  };
  const errors: ErrorEntry[] = [];

  const skip = (targetPath: string, reason: string): void => {
    result.skipped.push({ path: targetPath, reason });
  };

  const fail = (reason: string): CleanupResult => {
    result.reason = reason;
    for (const reqPath of uniqueRequested) {
      skip(path.resolve(reqPath), "destination_validation_failed");
    }
    return result;
  };

  if (!path.isAbsolute(destination) || !branch) {
    return fail("explicit_destination_required");
  }
  if (!SHA.test(trimmedLanded)) {
    return fail("full_commit_pins_required");
  }
  if (!isDir(destination)) {
    return fail("destination_not_found");
  }
  const resolvedDest = fs.realpathSync(destination);
  result.destination = resolvedDest;

  const crossHost =
    isWsl(deps) &&
    (needsWindowsGit(resolvedDest, deps) ||
      uniqueRequested.some((p) => needsWindowsGit(p, deps)));

  let exe: string;
  let home: string;
  if (crossHost) {
    const resolvedExe = resolveGitExe(deps);
    if (!resolvedExe) {
      return fail("git_exe_required");
    }
    exe = resolvedExe;
    home = toWindowsPath(resolvedDest, deps);
  } else {
    exe = "git";
    home = resolvedDest;
  }

  const runFn = deps.run ?? defaultRun;
  const sleepFn = deps.sleep ?? defaultSleep;

  const git = (cwd: string, ...args: string[]): RunResult =>
    runFn([exe, "--no-optional-locks", "-C", cwd, ...args], { stdio: "ignore-pipe" });

  const local = (text: string): string => (crossHost ? fromWindowsPath(text, deps) : text);

  const root = git(home, "rev-parse", "--show-toplevel");
  if (
    root.status !== 0 ||
    pathKey(local(root.stdout.replace(/[\r\n]+$/, "")), deps) !== pathKey(resolvedDest, deps)
  ) {
    return fail("destination_is_not_worktree_root");
  }
  const liveBranch = git(home, "branch", "--show-current");
  if (liveBranch.status !== 0 || liveBranch.stdout.replace(/[\r\n]+$/, "") !== branch) {
    return fail("destination_branch_mismatch");
  }
  const head = git(home, "rev-parse", "HEAD");
  if (head.status !== 0 || head.stdout.trim().toLowerCase() !== trimmedLanded.toLowerCase()) {
    return fail("destination_head_mismatch");
  }
  const listing = git(home, "worktree", "list", "--porcelain");
  if (listing.status !== 0) {
    return fail("worktree_list_failed");
  }

  const registeredKeys = (): Set<string> | null => {
    const listed = git(home, "worktree", "list", "--porcelain");
    if (listed.status !== 0) return null;
    return new Set(parseWorktrees(listed.stdout).map((e) => pathKey(local(e.path), deps)));
  };

  const entries = parseWorktrees(listing.stdout);
  const byKey = new Map<string, WorktreeEntry>();
  for (const entry of entries) {
    byKey.set(pathKey(local(entry.path), deps), entry);
  }
  const mainKey = entries.length > 0 ? pathKey(local(entries[0].path), deps) : null;
  const destKey = pathKey(resolvedDest, deps);

  for (const raw of uniqueRequested) {
    const display = path.resolve(raw);
    const wanted = pathKey(raw, deps);
    const entry = byKey.get(wanted);
    if (wanted === destKey || wanted === mainKey) {
      skip(display, "destination_or_main_worktree");
      continue;
    }
    if (!entry) {
      skip(display, "not_a_registered_worktree");
      continue;
    }
    if (entry.locked) {
      skip(display, "worktree_locked");
      continue;
    }
    if (entry.prunable) {
      skip(display, "worktree_prunable");
      continue;
    }
    if (!entry.branch) {
      skip(display, "detached_head");
      continue;
    }
    if (!SHA.test(entry.head) || /^0+$/.test(entry.head)) {
      skip(display, "not_merged_into_landed");
      continue;
    }
    const ancestry = git(home, "merge-base", "--is-ancestor", entry.head, trimmedLanded);
    if (ancestry.status !== 0) {
      skip(display, ancestry.status === 1 ? "not_merged_into_landed" : "ancestry_check_failed");
      continue;
    }
    const status = git(entry.path, "status", "--porcelain", "--untracked-files=all");
    if (status.status !== 0) {
      skip(display, "status_check_failed");
      continue;
    }
    if (status.stdout.trim()) {
      skip(display, "dirty_or_untracked_files");
      continue;
    }
    if (dryRun) {
      result.would_delete.push(display);
      continue;
    }
    let removal: RunResult = { status: 1, stdout: "", stderr: "" };
    let detail = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      removal = git(home, "worktree", "remove", "--force", entry.path);
      if (removal.status === 0) break;
      detail =
        removal.stderr.trim() ||
        removal.stdout.trim() ||
        `git worktree remove exited ${removal.status}`;
      if (attempt === 0 && TRANSIENT_LOCK.test(detail)) {
        sleepFn(RETRY_SECONDS);
      } else {
        break;
      }
    }
    const leftover = local(entry.path);
    if (lexists(leftover)) {
      try {
        fs.rmdirSync(leftover);
      } catch {
        // leave non-empty or busy directories untouched
      }
    }
    const keys = removal.status !== 0 ? registeredKeys() : new Set<string>();
    if (removal.status !== 0 && (keys === null || keys.has(wanted))) {
      errors.push({ path: display, error: "worktree_remove_failed", detail });
    } else if (lexists(leftover)) {
      errors.push({ path: display, error: "directory_left_behind" });
    } else {
      result.deleted.push(display);
    }
  }

  if (!dryRun && result.deleted.length > 0) {
    const pruned = git(home, "worktree", "prune");
    result.pruned = pruned.status === 0;
    if (pruned.status !== 0) {
      errors.push({
        path: resolvedDest,
        error: "worktree_prune_failed",
        detail: pruned.stderr.trim(),
      });
    }
  }
  if (errors.length > 0) {
    result.errors = errors;
  } else {
    result.ok = true;
  }
  return result;
}

const HELP_TEXT = [
  "usage: cleanup_merged_worktrees.ts [-h] --destination DESTINATION --branch BRANCH",
  "                                   --landed LANDED --worktree PATH [--dry-run]",
  "",
  "Remove task-created worker worktrees that a verified local landing already merged.",
  "",
  "options:",
  "  -h, --help            show this help message and exit",
  "  --destination DESTINATION",
  "  --branch BRANCH",
  "  --landed LANDED",
  "  --worktree PATH       Absolute path of a task-created worker worktree. Repeat for each worktree.",
  "  --dry-run",
].join("\n");

interface ParsedArgs {
  help: boolean;
  destination?: string;
  branch?: string;
  landed?: string;
  worktrees: string[];
  dryRun: boolean;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = { help: false, worktrees: [], dryRun: false };
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      out.help = true;
      return out;
    }
    if (arg === "--dry-run") {
      out.dryRun = true;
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
    if (flag === "--destination") {
      out.destination = takeValue();
    } else if (flag === "--branch") {
      out.branch = takeValue();
    } else if (flag === "--landed") {
      out.landed = takeValue();
    } else if (flag === "--worktree") {
      out.worktrees.push(takeValue());
    } else {
      throw new Error(`unrecognized arguments: ${arg}`);
    }
  }
  const missing: string[] = [];
  if (out.destination === undefined) missing.push("--destination");
  if (out.branch === undefined) missing.push("--branch");
  if (out.landed === undefined) missing.push("--landed");
  if (out.worktrees.length === 0) missing.push("--worktree");
  if (missing.length > 0) {
    throw new Error(`the following arguments are required: ${missing.join(", ")}`);
  }
  return out;
}

export function main(argv: string[] = process.argv.slice(2), deps: CleanupDeps = {}): number {
  const writeStdout = deps.writeStdout ?? ((s: string) => process.stdout.write(s));
  const writeStderr = deps.writeStderr ?? ((s: string) => process.stderr.write(s));
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    writeStderr(`cleanup_merged_worktrees.ts: error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (args.help) {
    writeStdout(`${HELP_TEXT}\n`);
    return 0;
  }
  let result: CleanupResult;
  try {
    result = cleanup(args.destination!, args.branch!, args.landed!, args.worktrees, args.dryRun, deps);
  } catch (exc) {
    result = {
      ok: false,
      destination: args.destination!,
      branch: args.branch!,
      landed: args.landed!,
      dry_run: args.dryRun,
      deleted: [],
      would_delete: [],
      pruned: false,
      reason: "cleanup_failed",
      skipped: args.worktrees.map((p) => ({ path: path.resolve(p), reason: "cleanup_failed" })),
      errors: [{ error: exc instanceof Error ? exc.message : String(exc) }],
    };
  }
  writeStdout(`${JSON.stringify(result)}\n`);
  return result.ok ? 0 : 1;
}

function isMain(metaUrl: string): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  const normalize = (p: string): string => {
    try {
      const real = fs.realpathSync(path.resolve(p));
      return process.platform === "win32" ? real.toLowerCase() : real;
    } catch {
      const resolved = path.resolve(p);
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    }
  };
  return normalize(argv1) === normalize(selfPath);
}

if (isMain(import.meta.url)) {
  process.exit(main());
}
