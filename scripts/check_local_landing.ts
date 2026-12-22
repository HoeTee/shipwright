#!/usr/bin/env node
/** Verify the checked-out result of a local landing without changing Git state. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const WINDOWS_GITDIR = /^gitdir:\s*[a-z]:[/\\]/im;
export const WSL_DRIVE_PATH = /^\/mnt\/([a-z])(\/.*)?$/i;
export const WINDOWS_DRIVE_PATH = /^([a-z]):(\/.*)?$/i;
export const GIT_EXE_FALLBACK = "/mnt/c/Program Files/Git/cmd/git.exe";

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface LandingDeps {
  platform?: NodeJS.Platform;
  readText?: (filePath: string) => string;
  isFile?: (filePath: string) => boolean;
  which?: (cmd: string) => string | null;
  runText?: (command: string[], options: { stdio: "ignore-pipe" }) => RunResult;
  checkOutput?: (command: string[], options: { stdio: "ignore-pipe" }) => Buffer;
  isWsl?: () => boolean;
  resolveGitExe?: () => string | null;
  toWindowsPath?: (inputPath: string) => string;
  fromWindowsPath?: (text: string) => string;
  writeStdout?: (text: string) => void;
  writeStderr?: (text: string) => void;
}

export type LandingResult =
  | {
      verified: true;
      worktree: string;
      branch: string;
      before: string;
      candidate: string;
      head: string;
      checked_paths: number;
      required_commits: string[];
    }
  | {
      verified: false;
      reason: string;
      head?: string;
      missing_commits?: string[];
      paths?: string[];
    };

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

function defaultRunText(command: string[]): RunResult {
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

function defaultCheckOutput(command: string[]): Buffer {
  const res = spawnSync(command[0], command.slice(1), {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    const err = new Error(`Command failed (${res.status}): ${command.join(" ")}`);
    (err as Error & { status?: number | null; stderr?: Buffer | string }).status = res.status;
    (err as Error & { stderr?: Buffer | string }).stderr = res.stderr;
    throw err;
  }
  return Buffer.isBuffer(res.stdout) ? res.stdout : Buffer.from(res.stdout ?? "", "utf8");
}

export function isWsl(deps: LandingDeps = {}): boolean {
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

export function needsWindowsGit(worktree: string, deps: LandingDeps = {}): boolean {
  if (!isWsl(deps)) return false;
  const pointer = path.join(worktree, ".git");
  const isFile = deps.isFile ?? defaultIsFile;
  const readText = deps.readText ?? ((p: string) => fs.readFileSync(p, "utf8"));
  try {
    return isFile(pointer) && WINDOWS_GITDIR.test(readText(pointer));
  } catch {
    return false;
  }
}

export function toWindowsPath(inputPath: string, deps: LandingDeps = {}): string {
  if (deps.toWindowsPath) return deps.toWindowsPath(inputPath);
  const text = String(inputPath).replace(/\\/g, "/");
  const whichFn = deps.which ?? which;
  const wslpath = whichFn("wslpath");
  if (wslpath) {
    const runText = deps.runText ?? defaultRunText;
    const result = runText([wslpath, "-w", text], { stdio: "ignore-pipe" });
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

export function fromWindowsPath(text: string, deps: LandingDeps = {}): string {
  if (deps.fromWindowsPath) return deps.fromWindowsPath(text);
  const drive = text.trim().replace(/\\/g, "/").match(WINDOWS_DRIVE_PATH);
  if (!drive) {
    throw new Error(`${text} is not a Windows drive path`);
  }
  return "/mnt/" + drive[1].toLowerCase() + (drive[2] || "/");
}

export function resolveGitExe(deps: LandingDeps = {}): string | null {
  if (deps.resolveGitExe) return deps.resolveGitExe();
  const whichFn = deps.which ?? which;
  const isFile = deps.isFile ?? defaultIsFile;
  return whichFn("git.exe") || (isFile(GIT_EXE_FALLBACK) ? GIT_EXE_FALLBACK : null);
}

function resolveBestEffort(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

function splitNulPaths(buf: Buffer): Set<string> {
  const result = new Set<string>();
  let start = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0) {
      if (i > start) {
        result.add(buf.subarray(start, i).toString("utf8"));
      }
      start = i + 1;
    }
  }
  if (start < buf.length) {
    result.add(buf.subarray(start).toString("utf8"));
  }
  return result;
}

export function check(
  destination: string,
  branch: string,
  before: string,
  candidate: string,
  landed: string,
  requiredCommits: readonly string[] = [],
  deps: LandingDeps = {},
): LandingResult {
  if (!path.isAbsolute(destination) || !branch) {
    return { verified: false, reason: "explicit_destination_required" };
  }
  const uniqueRequired = Array.from(new Set(requiredCommits));
  for (const pin of [before, candidate, landed, ...uniqueRequired]) {
    if (typeof pin !== "string" || !SHA.test(pin)) {
      return { verified: false, reason: "full_commit_pins_required" };
    }
  }
  const resolvedDest = fs.realpathSync(destination);
  const crossHost = needsWindowsGit(resolvedDest, deps);
  let exe: string;
  let worktree: string;
  if (crossHost) {
    const resolvedExe = resolveGitExe(deps);
    if (!resolvedExe) {
      throw new Error("git.exe is required because the worktree .git file points at a Windows drive");
    }
    exe = resolvedExe;
    worktree = toWindowsPath(resolvedDest, deps);
  } else {
    exe = "git";
    worktree = resolvedDest;
  }

  const checkOutput = deps.checkOutput ?? defaultCheckOutput;
  const git = (...args: string[]): Buffer =>
    checkOutput([exe, "--no-optional-locks", "-C", worktree, ...args], { stdio: "ignore-pipe" });

  const paths = (...args: string[]): Set<string> => splitNulPaths(git(...args));

  let rootText = git("rev-parse", "--show-toplevel").toString("utf8").replace(/[\r\n]+$/, "");
  if (crossHost) {
    rootText = fromWindowsPath(rootText, deps);
  }
  const root = resolveBestEffort(rootText);
  if (root !== resolvedDest) {
    return { verified: false, reason: "destination_is_not_worktree_root" };
  }
  if (git("branch", "--show-current").toString("utf8").replace(/[\r\n]+$/, "") !== branch) {
    return { verified: false, reason: "destination_branch_mismatch" };
  }
  const head = git("rev-parse", "HEAD").toString("ascii").trim();
  if (head !== landed) {
    return { verified: false, reason: "destination_head_mismatch", head };
  }
  try {
    git("merge-base", "--is-ancestor", before, head);
    git("merge-base", "--is-ancestor", candidate, head);
  } catch {
    return { verified: false, reason: "destination_lineage_mismatch", head };
  }

  const missing: string[] = [];
  for (const commit of uniqueRequired) {
    try {
      git("merge-base", "--is-ancestor", commit, head);
    } catch {
      missing.push(commit);
    }
  }
  if (missing.length > 0) {
    return { verified: false, reason: "required_commits_missing", head, missing_commits: missing };
  }

  const commonBase = git("merge-base", before, candidate).toString("ascii").trim();
  const changed = new Set<string>([
    ...paths("diff", "--no-renames", "--name-only", "-z", before, head),
    ...paths("diff", "--no-renames", "--name-only", "-z", commonBase, candidate),
  ]);
  const dirty = new Set<string>([
    ...paths("diff", "--no-renames", "--name-only", "-z"),
    ...paths("diff", "--cached", "--no-renames", "--name-only", "-z", head),
  ]);
  const tracked = paths("ls-tree", "-r", "-t", "--name-only", "-z", head);
  const directoryNames = new Map<string, Set<string>>();

  const onDisk = (relPath: string): boolean => {
    const full = path.join(resolvedDest, relPath);
    try {
      fs.lstatSync(full);
    } catch {
      return false;
    }
    let parent = resolvedDest;
    const parts = relPath.split("/").filter(Boolean);
    for (const name of parts) {
      let names = directoryNames.get(parent);
      if (!names) {
        names = new Set(fs.readdirSync(parent));
        directoryNames.set(parent, names);
      }
      if (!names.has(name)) return false;
      parent = path.join(parent, name);
    }
    return true;
  };

  const mismatches = new Set<string>();
  for (const p of changed) {
    if (dirty.has(p) || onDisk(p) !== tracked.has(p)) {
      mismatches.add(p);
    }
  }
  const hidden = paths("ls-files", "-v", "-z");
  for (const entry of hidden) {
    if (entry.length > 0 && ((entry[0] >= "a" && entry[0] <= "z") || entry[0] === "S")) {
      const p = entry.slice(2);
      if (changed.has(p)) {
        mismatches.add(p);
      }
    }
  }
  if (mismatches.size > 0) {
    return {
      verified: false,
      reason: "destination_files_mismatch",
      paths: Array.from(mismatches).sort(),
    };
  }
  return {
    verified: true,
    worktree: resolvedDest,
    branch,
    before,
    candidate,
    head,
    checked_paths: changed.size,
    required_commits: uniqueRequired,
  };
}

const HELP_TEXT = [
  "usage: check_local_landing.ts [-h] --destination DESTINATION --branch BRANCH",
  "                              --before BEFORE --candidate CANDIDATE",
  "                              [--landed LANDED] [--require-ancestor SHA]",
  "",
  "Verify the checked-out result of a local landing without changing Git state.",
  "",
  "options:",
  "  -h, --help            show this help message and exit",
  "  --destination DESTINATION",
  "  --branch BRANCH",
  "  --before BEFORE",
  "  --candidate CANDIDATE",
  "  --landed LANDED       Independently verified merge result when it differs from candidate",
  "  --require-ancestor SHA",
  "                        Full SHA of an expected delivered commit. Repeat for each commit.",
].join("\n");

interface ParsedArgs {
  help: boolean;
  destination?: string;
  branch?: string;
  before?: string;
  candidate?: string;
  landed?: string;
  requireAncestor: string[];
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = { help: false, requireAncestor: [] };
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      out.help = true;
      return out;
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
    } else if (flag === "--before") {
      out.before = takeValue();
    } else if (flag === "--candidate") {
      out.candidate = takeValue();
    } else if (flag === "--landed") {
      out.landed = takeValue();
    } else if (flag === "--require-ancestor") {
      out.requireAncestor.push(takeValue());
    } else {
      throw new Error(`unrecognized arguments: ${arg}`);
    }
  }
  const missing: string[] = [];
  if (out.destination === undefined) missing.push("--destination");
  if (out.branch === undefined) missing.push("--branch");
  if (out.before === undefined) missing.push("--before");
  if (out.candidate === undefined) missing.push("--candidate");
  if (missing.length > 0) {
    throw new Error(`the following arguments are required: ${missing.join(", ")}`);
  }
  return out;
}

export function main(argv: string[] = process.argv.slice(2), deps: LandingDeps = {}): number {
  const writeStdout = deps.writeStdout ?? ((s: string) => process.stdout.write(s));
  const writeStderr = deps.writeStderr ?? ((s: string) => process.stderr.write(s));
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    writeStderr(`check_local_landing.ts: error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (args.help) {
    writeStdout(`${HELP_TEXT}\n`);
    return 0;
  }
  let result: LandingResult;
  try {
    result = check(
      args.destination!,
      args.branch!,
      args.before!,
      args.candidate!,
      args.landed || args.candidate!,
      args.requireAncestor,
      deps,
    );
  } catch {
    result = { verified: false, reason: "destination_could_not_be_checked" };
  }
  writeStdout(`${JSON.stringify(result)}\n`);
  return result.verified ? 0 : 1;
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
