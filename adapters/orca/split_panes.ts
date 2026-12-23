#!/usr/bin/env node
/**
 * Orca split-pane orchestration: a Lead tab plus split Worker panes over OpenCode JSONL logs.
 *
 * `layout` opens the tabs through the Orca CLI and `watch` renders one pane. Everything
 * printed or echoed is sanitized first: bearer tokens, `sk-` keys, `apiKey`/`token`/
 * `secret`/`password` values and every `http(s)://` URL become `[REDACTED]`.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

function realpathOrResolve(target: string): string {
  const resolved = path.resolve(target);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

export const SCRIPT = realpathOrResolve(fileURLToPath(import.meta.url));
export const NODE = "node";
export const LEAD_TITLE = "Lead (Neon)";
export const WORKERS_TITLE = "Workers (glm-5.4)";
export const MAX_WORKERS_PER_TAB = 4;
export const REDUCED = "[REDACTED]";
export const CLEAR = "\x1b[2J\x1b[H";
export const HANDLE = /^term_[A-Za-z0-9_-]+$/;
export const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
export const WINDOWS_GITDIR = /^gitdir:\s*[a-z]:[/\\]/im;
export const GIT_EXE_FALLBACK = "/mnt/c/Program Files/Git/cmd/git.exe";

const KEYS = "api[_-]?key|access[_-]?key|secret|password|passwd|token";
const KEY = `[A-Za-z0-9_]*(?:${KEYS})`;
const KV = `(?<![A-Za-z0-9])(${KEY}(?![A-Za-z0-9])\\\\?["']?\\s*[:=]\\s*`;
const AUTH = `(?<![A-Za-z0-9])(authorization\\\\?["']?\\s*[:=]\\s*`;
const FLAG = `(--[A-Za-z0-9_-]*(?:${KEYS})(?![A-Za-z0-9-])\\s+`;
const DQUOTE = `(?:\\\\.|[^"\\\\\\r\\n])*`;
const SQUOTE = `(?:\\\\.|[^'\\\\\\r\\n])*`;
const ESCAPED_QUOTE = `\\\\"`;
const ESCAPED = DQUOTE + ESCAPED_QUOTE + DQUOTE;
const OUTER = `(?:\\\\\\\\\\\\"|\\\\[^"\\r\\n]|[^"\\\\\\r\\n])*(?:(?=\\\\")|(?=[\\r\\n]|$))`;
const UNESCAPED = `(?!\\\\")`;

const REDACTIONS: readonly [RegExp, string][] = [
  [new RegExp(`\\b(Bearer)\\s+[A-Za-z0-9._~+/=-]{3,}`, "gi"), `$1 ${REDUCED}`],
  [new RegExp(`${AUTH}${ESCAPED_QUOTE})${OUTER}`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${AUTH}")${DQUOTE}`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${AUTH}')${SQUOTE}`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${AUTH})${UNESCAPED}[^"'\\s][^"'\\r\\n]*`, "gi"), `$1${REDUCED}`],
  [new RegExp(`https?://[^\\s"'<>\\)\\]}]+`, "gi"), REDUCED],
  [new RegExp(`(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{4,}`, "g"), REDUCED],
  [new RegExp(`${KV}")${ESCAPED}`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${KV}${ESCAPED_QUOTE})${OUTER}`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${KV}")${DQUOTE}`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${KV}')${SQUOTE}`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${KV})${UNESCAPED}(\\[[^\\]]*\\]|[^"'\\s,;}\\]]+)`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${FLAG}${ESCAPED_QUOTE})${OUTER}`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${FLAG}")${DQUOTE}`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${FLAG}')${SQUOTE}`, "gi"), `$1${REDUCED}`],
  [new RegExp(`${FLAG})${UNESCAPED}[^"'\\s]\\S*`, "gi"), `$1${REDUCED}`],
];

export type JsonRecord = Record<string, unknown>;

export interface Receipt {
  exit: number | null;
  stdout: string;
  stderr: string;
  transport?: string;
}

export type InvokeFn = (argv: string[]) => Receipt;

export interface SplitPanesDeps {
  which?: (name: string) => string | null;
  resolveCli?: (explicit?: string | null, env?: Record<string, string | undefined>) => string | null;
  invoke?: InvokeFn;
  isWsl?: () => boolean;
  needsWindowsGit?: (repo: string) => boolean;
  gitExeFallback?: string;
  absolute?: (text: string) => string;
  writeStdout?: (text: string) => void;
  writeStderr?: (text: string) => void;
  env?: Record<string, string | undefined>;
}

export class OrcaFailed extends Error {
  verb: string;
  code: string;
  detail: string;

  constructor(verb: string, code: string, detail = "") {
    super(`${verb}: ${code}`);
    this.name = "OrcaFailed";
    this.verb = verb;
    this.code = code;
    this.detail = detail;
  }
}

function isPlainObject(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function envGet(env: Record<string, string | undefined>, key: string): string | undefined {
  if (env[key] !== undefined) return env[key];
  if (process.platform === "win32") {
    const lower = key.toLowerCase();
    for (const [k, v] of Object.entries(env)) {
      if (k.toLowerCase() === lower) return v;
    }
  }
  return undefined;
}

export function which(
  cmd: string,
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (!cmd) return null;
  const hasSep = cmd.includes("/") || cmd.includes("\\");
  const isWin = platform === "win32";
  const exts = isWin
    ? (envGet(env, "PATHEXT") || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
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

  const pathEnv = envGet(env, "PATH") || "";
  const sep = isWin ? ";" : ":";
  for (const dir of pathEnv.split(sep)) {
    if (!dir) continue;
    const cleaned = dir.replace(/^"(.*)"$/, "$1");
    for (const candidate of candidatesFor(path.join(cleaned, cmd))) {
      if (canExec(candidate)) return candidate;
    }
  }
  return null;
}

export function sanitize(text: unknown): string {
  let value = String(text);
  for (let i = 0; i < 3; i += 1) {
    let next = value;
    for (const [pattern, replacement] of REDACTIONS) {
      next = next.replace(pattern, replacement);
    }
    if (next === value) {
      break;
    }
    value = next;
  }
  return value;
}

export function resolve_cli(
  explicit: string | null = null,
  env: Record<string, string | undefined> | null = null,
  whichFn: (name: string) => string | null = (name) => which(name, env ?? process.env),
): string | null {
  const activeEnv = env === null ? process.env : env;
  for (const candidate of [explicit, activeEnv.ORCA_CLI_COMMAND]) {
    if (candidate) {
      const found = whichFn(candidate);
      if (found) return found;
    }
  }
  for (const name of ["orca-ide", "orca"]) {
    const found = whichFn(name);
    if (found) return found;
  }
  return null;
}

function decodeStream(stream: string | Buffer | null | undefined): string {
  if (Buffer.isBuffer(stream)) return stream.toString("utf8");
  return stream ?? "";
}

export function invoke(argv: string[]): Receipt {
  try {
    const command = argv[0];
    const args = argv.slice(1);
    const options = {
      encoding: "utf8" as const,
      timeout: 120_000,
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
    };
    const res =
      process.platform === "win32" && /\.(?:cmd|bat)$/i.test(command)
        ? spawnSync(process.env.ComSpec || process.env.COMSPEC || "cmd.exe", ["/d", "/c", command, ...args], options)
        : spawnSync(command, args, options);
    if (res.error) {
      if ((res.error as NodeJS.ErrnoException).code === "ETIMEDOUT") {
        return {
          exit: null,
          stdout: decodeStream(res.stdout),
          stderr: decodeStream(res.stderr),
          transport: "timeout",
        };
      }
      return {
        exit: null,
        stdout: "",
        stderr: res.error.message || String(res.error),
        transport: "launch-error",
      };
    }
    return {
      exit: res.status ?? null,
      stdout: decodeStream(res.stdout),
      stderr: decodeStream(res.stderr),
    };
  } catch (error) {
    return {
      exit: null,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
      transport: "launch-error",
    };
  }
}

export function response(receipt: Receipt, verb: string): unknown {
  let parsed: JsonRecord = {};
  try {
    const raw: unknown = JSON.parse(receipt.stdout || "");
    if (isPlainObject(raw)) parsed = raw;
  } catch {
    parsed = {};
  }
  const error = isPlainObject(parsed.error) ? parsed.error : {};
  if (receipt.exit !== 0 || parsed.ok === false) {
    const detail = (receipt.stderr || "").trim() || String(error.message ?? "");
    const code = String(error.code ?? receipt.transport ?? `exit_${receipt.exit}`);
    throw new OrcaFailed(verb, code, detail);
  }
  return parsed.result;
}

export function find_handle(value: unknown, depth = 0): string | null {
  if (depth > 8) return null;
  let current: unknown = value;
  if (isPlainObject(current)) {
    const own = current.handle;
    if (typeof own === "string" && HANDLE.test(own)) {
      return own;
    }
    current = Object.values(current);
  }
  if (Array.isArray(current)) {
    for (const item of current) {
      const found = find_handle(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  return typeof current === "string" && HANDLE.test(current) ? current : null;
}

export interface OrcaOptions {
  environment?: string;
  worktree?: string;
  shell?: string;
}

export class Orca {
  cli: string;
  call: InvokeFn;
  environment: string;
  worktree: string;
  shell: string;

  constructor(cli: string, call: InvokeFn | null = null, options: OrcaOptions = {}) {
    this.cli = cli;
    this.call = call === null ? invoke : call;
    this.environment = options.environment ?? "local";
    this.worktree = options.worktree ?? "current";
    this.shell = options.shell ?? "wsl.exe";
  }

  scope(): string[] {
    return this.environment ? ["--environment", this.environment] : [];
  }

  run(args: string[]): unknown {
    return response(this.call([this.cli, ...args, ...this.scope(), "--json"]), args[1]);
  }

  handle(args: string[]): string {
    const found = find_handle(this.run(args));
    if (!found) {
      throw new OrcaFailed(args[1], "handle_missing", "Orca returned no term_ handle");
    }
    return found;
  }

  create(title: string, command: string, focus = false): string {
    const args = ["terminal", "create"];
    if (this.worktree) {
      args.push("--worktree", this.worktree);
    }
    args.push("--title", title, "--command", command);
    if (this.shell) {
      args.push("--shell", this.shell);
    }
    if (focus) {
      args.push("--focus");
    }
    return this.handle(args);
  }

  split(handle: string, direction: string, command: string): string {
    return this.handle([
      "terminal",
      "split",
      "--terminal",
      handle,
      "--direction",
      direction,
      "--command",
      command,
    ]);
  }

  set_pane_title(handle: string, title: string): void {
    this.run(["terminal", "set-pane-title", "--terminal", handle, "--title", title]);
  }
}

export type SplitStep = [number, "horizontal" | "vertical"];

/** Split steps for workers 2..count inside one tab (at most 2x2 = 4 panes). */
export function topology(count: number): SplitStep[] {
  if (count < 1) {
    throw new RangeError("at least one worker is required");
  }
  if (count > MAX_WORKERS_PER_TAB) {
    throw new RangeError(`a single worker tab supports at most ${MAX_WORKERS_PER_TAB} panes (2x2)`);
  }
  const steps: SplitStep[] = count >= 2 ? [[0, "horizontal"]] : [];
  const tails = [0, 1];
  for (let index = 2; index < count; index += 1) {
    const column = (index - 2) % 2;
    steps.push([tails[column], "vertical"]);
    tails[column] = index;
  }
  return steps;
}

/** Partition workers into per-tab batches of at most max_per_tab (default 4, 2x2). */
export function chunk_workers(workers: readonly string[], max_per_tab = MAX_WORKERS_PER_TAB): string[][] {
  if (max_per_tab < 1 || max_per_tab > MAX_WORKERS_PER_TAB) {
    throw new RangeError(`max_per_tab must be between 1 and ${MAX_WORKERS_PER_TAB}`);
  }
  const batches: string[][] = [];
  for (let i = 0; i < workers.length; i += max_per_tab) {
    batches.push(workers.slice(i, i + max_per_tab));
  }
  return batches;
}

/** Number worker tabs (#1, #2, ...) whenever more than one worker tab is created. */
export function worker_tab_title(base_title: string, tab_index: number, total_tabs: number): string {
  return total_tabs > 1 ? `${base_title} #${tab_index}` : base_title;
}

export function is_wsl(): boolean {
  if (process.platform === "win32") return false;
  try {
    return fs.readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
}

export function to_wsl_path(text: string): string {
  const drive = /^([A-Za-z]):[/\\](.*)$/.exec(text);
  if (!drive) {
    return text.replace(/\\/g, "/");
  }
  return `/mnt/${drive[1].toLowerCase()}/${drive[2].replace(/\\/g, "/")}`;
}

export function to_windows_path(text: string): string {
  const drive = /^\/mnt\/([A-Za-z])(\/.*)?$/.exec(text);
  if (!drive) {
    throw new Error(`${text} is not a WSL drive path`);
  }
  return `${drive[1].toUpperCase()}:${drive[2] || "/"}`.replace(/\//g, "\\");
}

export function absolute(text: string): string {
  let expanded = text;
  if (expanded === "~") {
    expanded = os.homedir();
  } else if (expanded.startsWith("~/") || expanded.startsWith("~\\")) {
    expanded = path.join(os.homedir(), expanded.slice(2));
  }
  return path.isAbsolute(expanded) ? expanded : path.resolve(expanded);
}

const SAFE_SHELL = /^[a-zA-Z0-9_@%+=:,./-]+$/;

export function shlex_quote(value: string): string {
  if (value === "") return "''";
  if (SAFE_SHELL.test(value)) return value;
  return `'${value.replace(/'/g, "'\"'\"'")}'`;
}

export interface WatchCommandOptions {
  name?: string | null;
  workers?: readonly string[];
  repo?: string | null;
  lead_log?: string | null;
  shell?: string;
  absoluteFn?: (text: string) => string;
}

export function watch_command(
  mode: "lead" | "worker",
  log_dir: string,
  options: WatchCommandOptions = {},
): string {
  const shell = options.shell ?? "";
  const wsl = shell.toLowerCase().startsWith("wsl");
  const abs = options.absoluteFn ?? absolute;

  const formatPath = (text: string): string => (wsl ? to_wsl_path(String(text)) : String(text));

  const args = [NODE, formatPath(SCRIPT), "watch", "--mode", mode];
  if (mode === "lead") {
    args.push("--repo", formatPath(abs(options.repo ?? "")), "--log-dir", formatPath(abs(log_dir)));
    if (options.lead_log) {
      args.push("--lead-log", formatPath(abs(options.lead_log)));
    }
    args.push("--workers", (options.workers ?? []).join(","));
  } else {
    args.push("--log-dir", formatPath(abs(log_dir)), "--name", options.name ?? "");
  }
  return args.map((arg) => shlex_quote(arg)).join(" ");
}

export interface LayoutWorkerEntry {
  name: string;
  handle: string;
}

export interface LayoutTabEntry {
  index: number;
  title: string;
  workers: LayoutWorkerEntry[];
}

export interface LayoutResult {
  ok: true;
  lead_handle: string;
  workers: LayoutWorkerEntry[];
  worker_tabs: LayoutTabEntry[];
}

export function layout(
  orca: Orca,
  repo: string,
  log_dir: string,
  workers: readonly string[],
  options: {
    lead_log?: string | null;
    lead_title?: string;
    workers_title?: string;
    max_per_tab?: number;
    absoluteFn?: (text: string) => string;
  } = {},
): LayoutResult {
  const leadTitle = options.lead_title ?? LEAD_TITLE;
  const workersTitle = options.workers_title ?? WORKERS_TITLE;
  const maxPerTab = options.max_per_tab ?? MAX_WORKERS_PER_TAB;

  const leadCommand = watch_command("lead", log_dir, {
    workers,
    repo,
    lead_log: options.lead_log ?? null,
    shell: orca.shell,
    absoluteFn: options.absoluteFn,
  });
  const leadHandle = orca.create(leadTitle, leadCommand);
  const batches = chunk_workers(workers, maxPerTab);
  const totalTabs = batches.length;
  const allWorkers: LayoutWorkerEntry[] = [];
  const workerTabs: LayoutTabEntry[] = [];

  for (let i = 0; i < batches.length; i += 1) {
    const tabIndex = i + 1;
    const group = batches[i];
    const tabTitle = worker_tab_title(workersTitle, tabIndex, totalTabs);
    const firstCmd = watch_command("worker", log_dir, {
      name: group[0],
      shell: orca.shell,
      absoluteFn: options.absoluteFn,
    });
    const handles = [orca.create(tabTitle, firstCmd, tabIndex === 1)];
    const steps = topology(group.length);
    for (let idx = 0; idx < steps.length; idx += 1) {
      const [source, direction] = steps[idx];
      const command = watch_command("worker", log_dir, {
        name: group[idx + 1],
        shell: orca.shell,
        absoluteFn: options.absoluteFn,
      });
      handles.push(orca.split(handles[source], direction, command));
    }
    const tabEntries: LayoutWorkerEntry[] = [];
    for (let j = 0; j < group.length; j += 1) {
      const slug = group[j];
      const handle = handles[j];
      orca.set_pane_title(handle, slug);
      const entry: LayoutWorkerEntry = { name: slug, handle };
      allWorkers.push(entry);
      tabEntries.push(entry);
    }
    workerTabs.push({ index: tabIndex, title: tabTitle, workers: tabEntries });
  }
  return { ok: true, lead_handle: leadHandle, workers: allWorkers, worker_tabs: workerTabs };
}

export function needs_windows_git(repo: string): boolean {
  const pointer = path.join(repo, ".git");
  try {
    return isFile(pointer) && WINDOWS_GITDIR.test(fs.readFileSync(pointer, "utf8"));
  } catch {
    return false;
  }
}

export function git_target(
  repo: string,
  deps: Pick<SplitPanesDeps, "isWsl" | "needsWindowsGit" | "which" | "gitExeFallback"> = {},
): [string, string] {
  const isWslFn = deps.isWsl ?? is_wsl;
  const needsWinGitFn = deps.needsWindowsGit ?? needs_windows_git;
  const whichFn = deps.which ?? ((name: string) => which(name));
  const fallback = deps.gitExeFallback ?? GIT_EXE_FALLBACK;

  let exe = "git";
  let target = String(repo);
  if (isWslFn() && needsWinGitFn(repo)) {
    exe = whichFn("git.exe") || (isFile(fallback) ? fallback : "git");
    if (exe !== "git") {
      target = to_windows_path(String(repo));
    }
  }
  return [exe, target];
}

export function branch_summary(
  repo: string,
  deps: Pick<SplitPanesDeps, "isWsl" | "needsWindowsGit" | "which" | "gitExeFallback"> = {},
): string[] {
  try {
    const [exe, target] = git_target(repo, deps);
    const res = spawnSync(exe, ["--no-optional-locks", "-C", target, "branch", "-vv", "--no-color"], {
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (res.error) {
      return [`(git unavailable: ${res.error.name || "Error"})`];
    }
    if (res.status !== 0) {
      return [`(git failed: ${(res.stderr || res.stdout || "").trim()})`];
    }
    const lines = splitLines((res.stdout || "").replace(/\n$/, ""));
    return lines.length > 0 ? lines : ["(no branches)"];
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    return [`(git unavailable: ${name})`];
  }
}

export function format_time(value: unknown): string {
  if (value === null || value === undefined || typeof value === "boolean") {
    return "--:--:--";
  }
  if (typeof value === "string" && value.trim() === "") {
    return "--:--:--";
  }
  const seconds = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(seconds)) {
    return "--:--:--";
  }
  const ms = seconds > 1e11 ? seconds : seconds * 1000;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    return "--:--:--";
  }
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function clip(text: string, width = 400): string {
  return text.length <= width ? text : `${text.slice(0, width - 1)}…`;
}

export function one_line(text: unknown): string {
  return clip(sanitize(String(text).trim().split(/\s+/).filter(Boolean).join(" ")));
}

export function tool_summary(part: JsonRecord, event: JsonRecord): string {
  const state = isPlainObject(part.state) ? part.state : {};
  const rawInputs = isPlainObject(state.input) ? state.input : event.input;
  const inputs: JsonRecord = isPlainObject(rawInputs) ? rawInputs : {};
  for (const key of ["command", "filePath", "file_path", "path", "pattern", "query", "description"]) {
    const val = inputs[key];
    if (typeof val === "string" && val.trim()) {
      return val;
    }
  }
  const title = state.title || part.title;
  if (typeof title === "string" && title.trim()) {
    return title;
  }
  for (const item of Object.values(inputs)) {
    if (typeof item === "string" && item.trim()) {
      return item;
    }
  }
  return "";
}

export function error_message(event: JsonRecord): string {
  const errors = event.errors;
  if (Array.isArray(errors)) {
    for (const item of errors) {
      const obj = isPlainObject(item) ? item : null;
      const data = obj && isPlainObject(obj.data) ? obj.data : null;
      const candidates = [
        data ? data.message : null,
        obj ? obj.message : null,
        obj ? obj.name : null,
        typeof item === "string" ? item : null,
      ];
      for (const candidate of candidates) {
        if (typeof candidate === "string" && candidate.trim()) {
          return candidate;
        }
      }
    }
  }
  const error = event.error;
  if (isPlainObject(error) && typeof error.message === "string" && error.message.trim()) {
    return error.message;
  }
  if (typeof error === "string" && error.trim()) {
    return error;
  }
  const message = event.message;
  return typeof message === "string" && message.trim() ? message : JSON.stringify(event);
}

export function format_event(event: JsonRecord): string[] {
  const kind = event.type;
  const stamp = format_time(event.timestamp);
  const part = isPlainObject(event.part) ? event.part : {};
  let rows: string[];
  if (kind === "step_start") {
    rows = ["step_start"];
  } else if (kind === "tool_use") {
    const tool = part.tool || event.tool || "?";
    const state = isPlainObject(part.state) ? part.state : {};
    const status = state.status || event.status || "";
    rows = [`tool_use   ${String(tool)}  ${one_line(tool_summary(part, event))}${status ? `  [${String(status)}]` : ""}`];
  } else if (kind === "text") {
    const rawText = String(part.text || event.text || "").replace(ANSI, "").trim();
    if (!rawText) return [];
    const [first, ...rest] = splitLines(rawText);
    rows = [`text       ${one_line(first)}`, ...rest.map((row) => `           ${one_line(row)}`)];
  } else if (kind === "error") {
    rows = [`error      ${one_line(error_message(event))}`];
  } else if (kind === "step_finish") {
    const finish = part.reason || part.finish || event.finish || event.reason || "-";
    const tokens = isPlainObject(part.tokens)
      ? part.tokens
      : isPlainObject(event.tokens)
        ? event.tokens
        : {};
    const cost = part.cost !== undefined && part.cost !== null ? part.cost : event.cost;
    const costPart = typeof cost === "number" ? ` cost=${cost}` : "";
    rows = [
      `step_finish finish=${String(finish)} in=${String(tokens.input ?? "-")} out=${String(tokens.output ?? "-")}${costPart}`,
    ];
  } else {
    return [];
  }
  return rows.map((row) => `${stamp} ${row}`);
}

export function read_lines(filePath: string): string[] {
  try {
    return splitLines(stripBom(fs.readFileSync(filePath, "utf8")));
  } catch {
    return [];
  }
}

export function read_events(filePath: string): JsonRecord[] {
  const events: JsonRecord[] = [];
  for (const line of read_lines(filePath)) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isPlainObject(parsed)) {
        events.push(parsed);
      }
    } catch {
      continue;
    }
  }
  return events;
}

export function size_text(size: number): string {
  if (size < 1024) return `${size.toFixed(0)} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export type WorkerLogEntry = [string, number, JsonRecord[]];

export function worker_logs(log_dir: string, name: string): WorkerLogEntry[] {
  if (!isDirectory(log_dir)) return [];
  let entries: string[];
  try {
    entries = fs.readdirSync(log_dir);
  } catch {
    return [];
  }
  const matched = entries
    .filter((entry) => entry.startsWith(name) && entry.endsWith(".jsonl"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const logs: WorkerLogEntry[] = [];
  for (const entry of matched) {
    const full = path.join(log_dir, entry);
    let size: number;
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      size = stat.size;
    } catch {
      continue;
    }
    logs.push([full, size, read_events(full)]);
  }
  return logs;
}

export function worker_snapshot(log_dir: string, name: string, limit: number): string[] {
  const lines = [`== worker ${name || "*"} ==`];
  const logs = worker_logs(log_dir, name);
  if (logs.length === 0) {
    return [...lines, "(no log yet)"];
  }
  for (const [filePath, size, events] of logs) {
    lines.push(`-- ${path.basename(filePath)}  ${size_text(size)}  ${events.length} events`);
    const slice = limit > 0 ? events.slice(-limit) : [];
    for (const event of slice) {
      lines.push(...format_event(event));
    }
  }
  return lines;
}

export function lead_snapshot(
  repo: string | null,
  log_dir: string,
  workers: readonly string[],
  lead_log: string | null,
  tail: number,
  deps: Pick<SplitPanesDeps, "isWsl" | "needsWindowsGit" | "which" | "gitExeFallback"> = {},
): string[] {
  const lines = ["== branches =="];
  lines.push(...(repo ? branch_summary(repo, deps) : ["(no --repo)"]));
  lines.push("== workers ==");
  if (workers.length === 0) {
    lines.push("(no --workers)");
  }
  for (const name of workers) {
    const logs = worker_logs(log_dir, name);
    if (logs.length === 0) {
      lines.push(`${name}  (no log yet)`);
    }
    for (const [filePath, size, events] of logs) {
      const rows: string[] = [];
      for (let i = events.length - 1; i >= 0; i -= 1) {
        rows.push(...format_event(events[i]));
      }
      lines.push(
        `${name}  ${path.basename(filePath)}  ${size_text(size)}  ${events.length} events` +
          (rows.length > 0 ? `  last: ${rows[0]}` : ""),
      );
    }
  }
  if (lead_log !== null) {
    lines.push(`== lead log ${path.basename(lead_log)} (tail ${tail}) ==`);
    const tailLines = tail > 0 ? read_lines(lead_log).slice(-tail) : [];
    lines.push(...(tailLines.length > 0 ? tailLines : ["(empty)"]));
  }
  return lines;
}

export function emit(text: string, writeStdout: (s: string) => void = (s) => process.stdout.write(s)): void {
  writeStdout(`${sanitize(text)}\n`);
}

function jsonStringifyAscii(value: unknown, indent = 2): string {
  const raw = JSON.stringify(value, null, indent);
  return raw.replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

interface LayoutCliOptions {
  command: "layout";
  repo: string;
  log_dir: string;
  worker: string[];
  lead_title: string;
  workers_title: string;
  lead_log?: string;
  shell: string;
  orca_cli?: string;
  environment: string;
  worktree: string;
}

interface WatchCliOptions {
  command: "watch";
  mode: "lead" | "worker";
  log_dir: string;
  name?: string;
  workers?: string;
  repo?: string;
  lead_log?: string;
  once: boolean;
  interval: number;
  limit: number;
  tail: number;
}

type ParsedCommand = { command: "help"; helpText: string } | LayoutCliOptions | WatchCliOptions;

const TOP_HELP = `usage: split_panes.ts [-h] {layout,watch} ...

Orca split-pane orchestration: a Lead tab plus split Worker panes over OpenCode JSONL logs.

\`layout\` opens the tabs through the Orca CLI and \`watch\` renders one pane. Everything
printed or echoed is sanitized first: bearer tokens, \`sk-\` keys, \`apiKey\`/\`token\`/
\`secret\`/\`password\` values and every \`http(s)://\` URL become \`[REDACTED]\`.

positional arguments:
  {layout,watch}
    layout        open a Lead tab and a split Worker tab in Orca
    watch         render one Lead or Worker pane

options:
  -h, --help      show this help message and exit`;

const LAYOUT_HELP = `usage: split_panes.ts layout [-h] --repo REPO --log-dir LOG_DIR --worker WORKER
                             [--lead-title LEAD_TITLE] [--workers-title WORKERS_TITLE]
                             [--lead-log LEAD_LOG] [--shell SHELL] [--orca-cli ORCA_CLI]
                             [--environment ENVIRONMENT] [--worktree WORKTREE]

options:
  -h, --help            show this help message and exit
  --repo REPO
  --log-dir LOG_DIR
  --worker WORKER       worker slug; repeat per worker
  --lead-title LEAD_TITLE
  --workers-title WORKERS_TITLE
  --lead-log LEAD_LOG
  --shell SHELL         pane shell; wsl.exe rewrites C:\\ paths to /mnt/c/
  --orca-cli ORCA_CLI
  --environment ENVIRONMENT
  --worktree WORKTREE`;

const WATCH_HELP = `usage: split_panes.ts watch [-h] --mode {lead,worker} --log-dir LOG_DIR
                            [--name NAME] [--workers WORKERS] [--repo REPO]
                            [--lead-log LEAD_LOG] [--once] [--interval INTERVAL]
                            [--limit LIMIT] [--tail TAIL]

options:
  -h, --help           show this help message and exit
  --mode {lead,worker}
  --log-dir LOG_DIR
  --name NAME          worker slug; matches <log-dir>/<name>*.jsonl
  --workers WORKERS    comma-separated worker slugs for the Lead summary
  --repo REPO
  --lead-log LEAD_LOG
  --once               render one snapshot and exit
  --interval INTERVAL  seconds between refreshes
  --limit LIMIT        worker events shown per log file
  --tail TAIL          lead log lines shown`;

function parseCliArgs(argv: readonly string[]): ParsedCommand {
  if (argv.length === 0) {
    throw new Error("the following arguments are required: command");
  }
  if (argv[0] === "-h" || argv[0] === "--help") {
    return { command: "help", helpText: TOP_HELP };
  }
  const sub = argv[0];
  const rest = argv.slice(1);
  if (sub === "layout") {
    if (rest.includes("-h") || rest.includes("--help")) {
      return { command: "help", helpText: LAYOUT_HELP };
    }
    const out: Partial<LayoutCliOptions> & { command: "layout"; worker: string[] } = {
      command: "layout",
      worker: [],
      lead_title: LEAD_TITLE,
      workers_title: WORKERS_TITLE,
      shell: "wsl.exe",
      environment: "local",
      worktree: "current",
    };
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i];
      if (!arg.startsWith("--")) {
        throw new Error(`unrecognized arguments: ${arg}`);
      }
      const eq = arg.indexOf("=");
      const flag = eq === -1 ? arg : arg.slice(0, eq);
      const takeValue = (): string => {
        if (eq !== -1) return arg.slice(eq + 1);
        if (i + 1 >= rest.length) throw new Error(`argument ${flag}: expected one argument`);
        i += 1;
        return rest[i];
      };
      if (flag === "--repo") out.repo = takeValue();
      else if (flag === "--log-dir") out.log_dir = takeValue();
      else if (flag === "--worker") out.worker.push(takeValue());
      else if (flag === "--lead-title") out.lead_title = takeValue();
      else if (flag === "--workers-title") out.workers_title = takeValue();
      else if (flag === "--lead-log") out.lead_log = takeValue();
      else if (flag === "--shell") out.shell = takeValue();
      else if (flag === "--orca-cli") out.orca_cli = takeValue();
      else if (flag === "--environment") out.environment = takeValue();
      else if (flag === "--worktree") out.worktree = takeValue();
      else throw new Error(`unrecognized arguments: ${arg}`);
    }
    const missing: string[] = [];
    if (!out.repo) missing.push("--repo");
    if (!out.log_dir) missing.push("--log-dir");
    if (out.worker.length === 0) missing.push("--worker");
    if (missing.length > 0) {
      throw new Error(`the following arguments are required: ${missing.join(", ")}`);
    }
    return out as LayoutCliOptions;
  }
  if (sub === "watch") {
    if (rest.includes("-h") || rest.includes("--help")) {
      return { command: "help", helpText: WATCH_HELP };
    }
    const out: Partial<WatchCliOptions> & { command: "watch" } = {
      command: "watch",
      once: false,
      interval: 2.0,
      limit: 40,
      tail: 20,
    };
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i];
      if (arg === "--once") {
        out.once = true;
        continue;
      }
      if (!arg.startsWith("--")) {
        throw new Error(`unrecognized arguments: ${arg}`);
      }
      const eq = arg.indexOf("=");
      const flag = eq === -1 ? arg : arg.slice(0, eq);
      const takeValue = (): string => {
        if (eq !== -1) return arg.slice(eq + 1);
        if (i + 1 >= rest.length) throw new Error(`argument ${flag}: expected one argument`);
        i += 1;
        return rest[i];
      };
      if (flag === "--mode") {
        const val = takeValue();
        if (val !== "lead" && val !== "worker") {
          throw new Error(`argument --mode: invalid choice: '${val}' (choose from 'lead', 'worker')`);
        }
        out.mode = val;
      } else if (flag === "--log-dir") out.log_dir = takeValue();
      else if (flag === "--name") out.name = takeValue();
      else if (flag === "--workers") out.workers = takeValue();
      else if (flag === "--repo") out.repo = takeValue();
      else if (flag === "--lead-log") out.lead_log = takeValue();
      else if (flag === "--interval") {
        const val = Number(takeValue());
        if (!Number.isFinite(val)) throw new Error("argument --interval: invalid float value");
        out.interval = val;
      } else if (flag === "--limit") {
        const raw = takeValue();
        if (!/^-?\d+$/.test(raw)) throw new Error("argument --limit: invalid int value");
        out.limit = Number.parseInt(raw, 10);
      } else if (flag === "--tail") {
        const raw = takeValue();
        if (!/^-?\d+$/.test(raw)) throw new Error("argument --tail: invalid int value");
        out.tail = Number.parseInt(raw, 10);
      } else {
        throw new Error(`unrecognized arguments: ${arg}`);
      }
    }
    const missing: string[] = [];
    if (!out.mode) missing.push("--mode");
    if (!out.log_dir) missing.push("--log-dir");
    if (missing.length > 0) {
      throw new Error(`the following arguments are required: ${missing.join(", ")}`);
    }
    return out as WatchCliOptions;
  }
  throw new Error(`argument command: invalid choice: '${sub}' (choose from 'layout', 'watch')`);
}

export function run_layout(options: LayoutCliOptions, deps: SplitPanesDeps = {}): number {
  const writeStdout = deps.writeStdout ?? ((s: string) => process.stdout.write(s));
  const resolveCliFn =
    deps.resolveCli ??
    ((explicit?: string | null) =>
      resolve_cli(
        explicit ?? null,
        deps.env ?? null,
        deps.which ?? ((name: string) => which(name, deps.env ?? process.env)),
      ));
  const abs = deps.absolute ?? absolute;
  let output: JsonRecord;
  try {
    const workers = [...options.worker];
    for (const slug of workers) {
      if (!SLUG.test(slug)) {
        throw new Error(`Invalid worker slug: '${slug}'`);
      }
    }
    if (new Set(workers).size !== workers.length) {
      throw new Error("Worker slugs must be unique");
    }
    const cli = resolveCliFn(options.orca_cli ?? null);
    if (!cli) {
      output = { ok: false, reason: "orca_cli_unavailable" };
    } else {
      const orca = new Orca(cli, deps.invoke ?? invoke, {
        environment: options.environment,
        worktree: options.worktree,
        shell: options.shell,
      });
      output = layout(orca, abs(options.repo), abs(options.log_dir), workers, {
        lead_log: options.lead_log ? abs(options.lead_log) : null,
        lead_title: options.lead_title,
        workers_title: options.workers_title,
        absoluteFn: abs,
      }) as unknown as JsonRecord;
    }
  } catch (error) {
    if (error instanceof OrcaFailed) {
      output = {
        ok: false,
        reason: "orca_command_failed",
        command: error.verb,
        code: sanitize(error.code),
        detail: sanitize(error.detail).slice(0, 500),
      };
    } else {
      output = {
        ok: false,
        reason: "layout_failed",
        detail: sanitize(error instanceof Error ? error.message : String(error)).slice(0, 500),
      };
    }
  }
  writeStdout(`${jsonStringifyAscii(output, 2)}\n`);
  return output.ok ? 0 : 1;
}

export function run_watch(options: WatchCliOptions, deps: SplitPanesDeps = {}): number {
  const writeStdout = deps.writeStdout ?? ((s: string) => process.stdout.write(s));
  const logDir = options.log_dir;
  const workers = (options.workers || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const repo = options.repo || null;
  const leadLog = options.lead_log || null;

  const renderOnce = (): void => {
    const lines =
      options.mode === "worker"
        ? worker_snapshot(logDir, options.name || "", options.limit)
        : lead_snapshot(repo, logDir, workers, leadLog, options.tail, deps);
    emit(`${options.once ? "" : CLEAR}${lines.join("\n")}`, writeStdout);
  };

  renderOnce();
  if (options.once) {
    return 0;
  }
  const timer = setInterval(renderOnce, Math.max(0, options.interval) * 1000);
  const stop = (): void => {
    clearInterval(timer);
    process.exitCode = 0;
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return 0;
}

export function main(argv: readonly string[] = process.argv.slice(2), deps: SplitPanesDeps = {}): number {
  const writeStdout = deps.writeStdout ?? ((s: string) => process.stdout.write(s));
  const writeStderr = deps.writeStderr ?? ((s: string) => process.stderr.write(s));

  let parsed: ParsedCommand;
  try {
    parsed = parseCliArgs(argv);
  } catch (error) {
    writeStderr(`split_panes.ts: error: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (parsed.command === "help") {
    writeStdout(`${parsed.helpText}\n`);
    return 0;
  }
  return parsed.command === "layout" ? run_layout(parsed, deps) : run_watch(parsed, deps);
}

function isMain(metaUrl: string): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  const norm = (p: string): string => {
    const resolved = realpathOrResolve(p);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return norm(argv1) === norm(selfPath);
}

if (isMain(import.meta.url)) {
  process.exitCode = main();
}
