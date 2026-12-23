#!/usr/bin/env node
/**
 * Run OpenCode with explicit project verification and exact-session resumption.
 *
 * Edit runs prepare the canonical work item before launching OpenCode. The
 * child receives explicit check and finish instructions. The wrapper validates
 * the resulting evidence and may resume only the session observed in its JSON
 * events. Review logs go into system temp and project mutations fail the review.
 * The `run --dir` flag is probed per command: hosts that removed it select the
 * project through the process working directory instead.
 */

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";

const THIS_FILE = fileURLToPath(import.meta.url);
export const CORE_PATH = path.join(path.dirname(THIS_FILE), "verification_state.ts");

export interface VerificationCore {
  VerificationError: new (message?: string) => Error;
  trace_event(root: string, event: string, fields?: Record<string, unknown>): unknown;
  task_slug(task: string): string;
  state_path(project: string, task: string): string;
  load_state(project: string, task: string): Record<string, any>;
  session_status(project: string, sessionId: string): Record<string, any>;
  finish_session(project: string, sessionId: string): Record<string, any>;
  finish(project: string, task: string): Record<string, any>;
  current_snapshot(project: string): Record<string, any>;
  prepare(project: string, task: string): Record<string, any>;
}

let _coreCache: VerificationCore | null = null;

export function setCoreForTest(mock: VerificationCore | null): void {
  _coreCache = mock;
}

export async function getCore(): Promise<VerificationCore> {
  if (_coreCache !== null) {
    return _coreCache;
  }
  const moduleUrl = pathToFileURL(CORE_PATH).href;
  const loaded = (await import(moduleUrl)) as unknown as VerificationCore;
  _coreCache = loaded;
  return loaded;
}

export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_ABSENT = 3;
export const EXIT_BLOCKED = 4;
export const EXIT_PROCESS = 5;
export const EXIT_TIMEOUT = 6;
export const EXIT_READ_ONLY_MUTATION = 7;
export const EXIT_NO_SESSION = 8;
export const EXIT_CANCELLED = 9;
export const EXIT_SUSPENDED = 10;

export const CMD_EXE_FALLBACK = "/mnt/c/Windows/System32/cmd.exe";
export const DIR_PROBE_TIMEOUT = 5.0;
export const DIR_FLAG = /--dir(?![\w-])/;
export const WSL_DRIVE_PATH = /^\/mnt\/([a-z])(\/.*)?$/i;
export const WINDOWS_SHIM_SUFFIXES = new Set([".cmd", ".bat", ".exe"]);
export const _DIR_FLAG_CACHE = new Map<string, boolean>();

export function dirCacheKey(command: readonly string[]): string {
  return JSON.stringify(command);
}

export interface SyncRunResult {
  returncode: number;
  stdout: string;
  stderr: string;
}

export interface SpawnedProcessLike {
  stdout: Readable | AsyncIterable<string | Buffer> | null;
  stderr?: Readable | AsyncIterable<string | Buffer> | null;
  kill(): void;
  waitExit(): Promise<number>;
}

export interface RunOnceResult {
  returncode: number;
  session_id: string | null;
  timed_out: boolean;
  log: string;
  duration_seconds: number;
  attempt?: number;
  resumed?: boolean;
}

export interface Summary {
  ok: boolean;
  verification_passed: boolean;
  status: string;
  task: string;
  mode: string;
  session_id: string | null;
  attempts: RunOnceResult[];
  reasons: string[];
  logs: string[];
  detail: string;
  lifecycle?: Record<string, any>;
  trace_run_id?: string;
}

export interface BuildRunArgsOptions {
  dir_arg?: string | null;
  agent?: string | null;
  model?: string | null;
  auto?: boolean;
  files?: string[] | null;
}

function monotonicSeconds(): number {
  return Number(process.hrtime.bigint()) / 1e9;
}

function isFile(filePath: string): boolean {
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

function expandUser(rawPath: string): string {
  if (rawPath === "~") {
    return os.homedir();
  }
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return path.join(os.homedir(), rawPath.slice(2));
  }
  return rawPath;
}

function defaultResolvePath(rawPath: string): string {
  return path.resolve(expandUser(rawPath));
}

function defaultWhich(name: string): string | null {
  const envPath = hooks.getEnv().PATH ?? hooks.getEnv().Path ?? "";
  const dirs = envPath.split(path.delimiter).filter(Boolean);
  const isWin = hooks.getPlatform() === "win32";
  const pathExt = isWin
    ? (hooks.getEnv().PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .filter(Boolean)
    : [""];
  const hasExt = isWin && path.extname(name) !== "";
  const candidates = hasExt ? [""] : pathExt;

  for (const dir of dirs) {
    for (const ext of candidates) {
      const full = path.join(dir, `${name}${ext}`);
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile()) {
          continue;
        }
        if (!isWin) {
          fs.accessSync(full, fs.constants.X_OK);
        }
        return full;
      } catch {
        continue;
      }
    }
  }
  return null;
}

function defaultSubprocessRun(
  command: string[],
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv },
): SyncRunResult {
  const res = spawnSync(command[0], command.slice(1), {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    timeout: options.timeoutMs,
    env: options.env,
    windowsHide: true,
  });
  if (res.error) {
    throw res.error;
  }
  return {
    returncode: res.status ?? 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function defaultSpawnProcess(
  command: string[],
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd: string | null,
): SpawnedProcessLike {
  const child = spawn(command[0], [...command.slice(1), ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    env,
    cwd: cwd ?? undefined,
    windowsHide: true,
  });

  const exitPromise = new Promise<number>((resolve, reject) => {
    child.once("error", (err) => reject(err));
    child.once("close", (code, signal) => {
      if (code !== null) {
        resolve(code);
      } else if (signal) {
        resolve(1);
      } else {
        resolve(1);
      }
    });
  });

  return {
    stdout: child.stdout,
    stderr: child.stderr,
    kill: () => {
      try {
        child.kill("SIGKILL");
      } catch {
        try {
          child.kill();
        } catch {
          // Process already exited.
        }
      }
    },
    waitExit: () => exitPromise,
  };
}

export interface RuntimeHooks {
  getPlatform: () => NodeJS.Platform;
  getEnv: () => NodeJS.ProcessEnv;
  readProcVersion: () => string;
  which: (name: string) => string | null;
  resolvePath: (rawPath: string) => string;
  subprocessRun: (
    command: string[],
    options: { timeoutMs?: number; env?: NodeJS.ProcessEnv },
  ) => SyncRunResult;
  spawnProcess: (
    command: string[],
    args: string[],
    env: NodeJS.ProcessEnv,
    cwd: string | null,
  ) => SpawnedProcessLike;
  is_wsl: () => boolean;
  to_windows_path: (inputPath: string) => string;
  opencode_command: (value: string, extra: string[]) => string[];
  supports_dir_flag: (command: string[], env: NodeJS.ProcessEnv) => boolean;
  log_folder: (project: string, task: string, mode: string) => Promise<string>;
  trace: (project: string, event: string, fields?: Record<string, unknown>) => Promise<void>;
  run_once: (
    command: string[],
    args: string[],
    env: NodeJS.ProcessEnv,
    logPath: string,
    timeout: number,
    cwd?: string | null,
  ) => Promise<RunOnceResult>;
  lifecycle_result: (
    project: string,
    task: string,
    session_id: string | null,
    attempts: RunOnceResult[],
    options?: { before_run?: boolean },
  ) => Promise<[Summary, number] | null>;
  continuation_scope_reasons: (
    project: string,
    task: string,
    session_id: string | null,
    generation: number | null,
  ) => Promise<string[]>;
  run_review: (
    project: string,
    task: string,
    command: string[],
    base_args: string[],
    env: NodeJS.ProcessEnv,
    timeout: number,
    folders: string,
    options?: { cwd?: string | null },
  ) => Promise<[Summary, number]>;
  run_edit: (
    project: string,
    task: string,
    command: string[],
    base_args: string[],
    env: NodeJS.ProcessEnv,
    attempts_allowed: number,
    timeout: number,
    folders: string,
    options?: { cwd?: string | null; message_index?: number },
  ) => Promise<[Summary, number]>;
  writeStdout: (text: string) => void;
  writeStderr: (text: string) => void;
}

function defaultHooks(): RuntimeHooks {
  return {
    getPlatform: () => process.platform,
    getEnv: () => process.env,
    readProcVersion: () => fs.readFileSync("/proc/version", "utf8"),
    which: defaultWhich,
    resolvePath: defaultResolvePath,
    subprocessRun: defaultSubprocessRun,
    spawnProcess: defaultSpawnProcess,
    is_wsl: (...args) => is_wsl(...args),
    to_windows_path: (...args) => to_windows_path(...args),
    opencode_command: (...args) => opencode_command(...args),
    supports_dir_flag: (...args) => supports_dir_flag(...args),
    log_folder: (...args) => log_folder(...args),
    trace: (...args) => trace(...args),
    run_once: (...args) => run_once(...args),
    lifecycle_result: (...args) => lifecycle_result(...args),
    continuation_scope_reasons: (...args) => continuation_scope_reasons(...args),
    run_review: (...args) => run_review(...args),
    run_edit: (...args) => run_edit(...args),
    writeStdout: (s) => process.stdout.write(s),
    writeStderr: (s) => process.stderr.write(s),
  };
}

export const hooks: RuntimeHooks = defaultHooks();

export function resetHooks(): void {
  Object.assign(hooks, defaultHooks());
}

export async function trace(
  project: string,
  event: string,
  fields: Record<string, unknown> = {},
): Promise<void> {
  try {
    const core = await getCore();
    core.trace_event(project, event, fields);
  } catch {
    // Tracing is best-effort.
  }
}

export function is_wsl(): boolean {
  if (hooks.getPlatform() === "win32") {
    return false;
  }
  try {
    const version = hooks.readProcVersion();
    return version.toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
}

export function to_windows_path(inputPath: string): string {
  const text = String(inputPath).replace(/\\/g, "/");
  const wslpath = hooks.which("wslpath");
  if (wslpath) {
    const result = hooks.subprocessRun([wslpath, "-w", text], {});
    if (result.returncode === 0 && result.stdout.trim()) {
      return result.stdout.trim();
    }
  }
  const drive = WSL_DRIVE_PATH.exec(text);
  if (drive) {
    return `${drive[1].toUpperCase()}:${drive[2] || "/"}`.replace(/\//g, "\\");
  }
  throw new Error(`${text} is not a Windows drive path`);
}

/** Probe `run --help` once per command; an unknown answer relies on the process working directory. */
export function supports_dir_flag(
  command: string[],
  env: NodeJS.ProcessEnv,
): boolean {
  const key = dirCacheKey(command);
  if (!_DIR_FLAG_CACHE.has(key)) {
    try {
      const probe = hooks.subprocessRun([...command, "run", "--help"], {
        timeoutMs: DIR_PROBE_TIMEOUT * 1000,
        env,
      });
      _DIR_FLAG_CACHE.set(key, DIR_FLAG.test(probe.stdout + probe.stderr));
    } catch {
      _DIR_FLAG_CACHE.set(key, false);
    }
  }
  return _DIR_FLAG_CACHE.get(key) ?? false;
}

export function opencode_command(value: string, extra: string[]): string[] {
  let resolved = value;
  const lower = value.toLowerCase();
  if (
    lower.endsWith(".ts") ||
    lower.endsWith(".js") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".cjs")
  ) {
    return [process.execPath, value, ...extra];
  }
  if (value.includes("/") || value.includes("\\")) {
    resolved = hooks.resolvePath(value);
  } else {
    const found = hooks.which(value);
    if (found) {
      resolved = found;
    }
  }
  const resolvedLower = resolved.toLowerCase();
  if (lower.endsWith(".ps1") || resolvedLower.endsWith(".ps1")) {
    const shell = hooks.which("pwsh") || hooks.which("powershell") || "powershell";
    return [shell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resolved, ...extra];
  }
  if (
    lower.endsWith(".cmd") ||
    lower.endsWith(".bat") ||
    resolvedLower.endsWith(".cmd") ||
    resolvedLower.endsWith(".bat")
  ) {
    if (hooks.is_wsl()) {
      // WSL cannot execute a batch shim directly; cmd.exe can, given a Windows path.
      const shell = hooks.which("cmd.exe") || CMD_EXE_FALLBACK;
      return [shell, "/d", "/c", hooks.to_windows_path(resolved), ...extra];
    }
    return [hooks.getEnv().COMSPEC || "cmd.exe", "/d", "/c", resolved, ...extra];
  }
  return [resolved, ...extra];
}

/** Return the `opencode run` arguments and the index of the message slot that a resume replaces. */
export function build_run_args(
  message: string,
  options: BuildRunArgsOptions = {},
): [string[], number] {
  const opts: string[] = [];
  if (options.dir_arg !== undefined && options.dir_arg !== null) {
    opts.push("--dir", options.dir_arg);
  }
  if (options.agent) {
    opts.push("--agent", options.agent);
  }
  if (options.model) {
    opts.push("--model", options.model);
  }
  if (options.auto) {
    opts.push("--auto");
  }
  if (options.files && options.files.length > 0) {
    // `--` keeps the positional message out of the file list.
    const attached = options.files.flatMap((filePath) => ["-f", filePath]);
    const args = ["run", "--format", "json", ...opts, ...attached, "--", message];
    return [args, args.length - 1];
  }
  return [["run", message, "--format", "json", ...opts], 1];
}

export async function log_folder(
  project: string,
  task: string,
  mode: string,
): Promise<string> {
  const core = await getCore();
  const slug = core.task_slug(task);
  const folder =
    mode === "review"
      ? path.join(os.tmpdir(), "shipwright-opencode-runs", slug)
      : path.join(project, ".shipwright", "state", "opencode-runs", slug);
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

export function child_env(): NodeJS.ProcessEnv {
  return { ...hooks.getEnv() };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function session_from(value: unknown, depth = 0): string | null {
  if (depth > 8) {
    return null;
  }
  if (isRecord(value)) {
    const eventType = String(value.type ?? "");
    const properties = value.properties;
    const propsRecord = isRecord(properties) ? properties : null;
    const infoRecord =
      propsRecord && isRecord(propsRecord.info) ? propsRecord.info : null;
    const candidates: unknown[] = [
      value.sessionID,
      value.session_id,
      propsRecord ? propsRecord.sessionID : null,
      propsRecord ? propsRecord.session_id : null,
      infoRecord ? infoRecord.id : null,
      infoRecord ? infoRecord.sessionID : null,
    ];
    if (eventType.includes("session") && infoRecord) {
      candidates.push(infoRecord.id);
    }
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate.length > 0) {
        return candidate;
      }
    }
    for (const item of Object.values(value)) {
      const found = session_from(item, depth + 1);
      if (found) {
        return found;
      }
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      const found = session_from(item, depth + 1);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

export async function run_once(
  command: string[],
  args: string[],
  env: NodeJS.ProcessEnv,
  logPath: string,
  timeout: number,
  cwd: string | null = null,
): Promise<RunOnceResult> {
  const started = monotonicSeconds();
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const logFd = fs.openSync(logPath, "w");
  let sessionId: string | null = null;
  let timedOut = false;

  const processLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed) {
      return;
    }
    try {
      const event = JSON.parse(trimmed);
      const found = session_from(event);
      if (found) {
        sessionId = found;
      }
    } catch {
      // Non-JSON line; already logged verbatim.
    }
  };

  const drainStream = async (
    stream: Readable | AsyncIterable<string | Buffer> | null | undefined,
  ): Promise<void> => {
    if (!stream) {
      return;
    }
    let buffered = "";
    try {
      for await (const chunk of stream) {
        const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
        fs.writeSync(logFd, text, undefined, "utf8");
        buffered += text;
        let nl = buffered.indexOf("\n");
        while (nl !== -1) {
          const line = buffered.slice(0, nl + 1);
          buffered = buffered.slice(nl + 1);
          processLine(line);
          nl = buffered.indexOf("\n");
        }
      }
      if (buffered.length > 0) {
        processLine(buffered);
      }
    } catch {
      // Stream aborted on kill/timeout.
    }
  };

  let returncode = 1;
  try {
    const child = hooks.spawnProcess(command, args, env, cwd);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill();
        resolve("timeout");
      }, Math.max(0, timeout * 1000));
    });

    const stdoutDone = drainStream(child.stdout);
    const stderrDone = drainStream(child.stderr);
    const exitDone = child.waitExit();

    const race = await Promise.race([
      Promise.all([stdoutDone, stderrDone, exitDone]).then(([, , code]) => code),
      timeoutPromise,
    ]);
    if (timer !== null) {
      clearTimeout(timer);
    }

    if (race === "timeout") {
      // Wait briefly for killed child exit status.
      returncode = await Promise.race([
        exitDone.catch(() => 1),
        new Promise<number>((resolve) => setTimeout(() => resolve(1), 2000)),
      ]);
    } else {
      returncode = race;
    }
  } finally {
    fs.closeSync(logFd);
  }

  return {
    returncode,
    session_id: sessionId,
    timed_out: timedOut,
    log: logPath,
    duration_seconds: Math.round((monotonicSeconds() - started) * 100) / 100,
  };
}

export function verification_message(
  reasons: string[],
  project: string,
  task: string,
): string {
  const shown = reasons.slice(0, 12);
  const more = reasons.length - shown.length;
  const lines: string[] = [
    "Run the explicit Shipwright verification steps.",
    ...shown.map((reason) => `- ${reason}`),
  ];
  if (more > 0) {
    lines.push(`- ... ${more} more`);
  }
  lines.push(
    "",
    "Commands:",
    `node "${CORE_PATH}" --project "${project}" status --task "${task}"`,
    `For a new check: node "${CORE_PATH}" --project "${project}" check --task "${task}" --spec -`,
    `Rerun only when needed: node "${CORE_PATH}" --project "${project}" check --task "${task}" --id <check-id>`,
    "Review every maintenance class and whether new assets or knowledge are needed; absence alone is not a decision.",
    "Submit the current maintenance.view_ref, reviewed_all_assets, basis, new_assets and required status/note decisions. Evidence paths and runtime upkeep are derived.",
    `node "${CORE_PATH}" --project "${project}" finish --task "${task}" --review -`,
    "finish validates existing evidence without rerunning checks. Report unresolved findings when it fails.",
  );
  return lines.join("\n");
}

export function dirty_signature(
  snapshot: Record<string, any>,
): Record<string, [unknown, unknown, boolean]> {
  const sig: Record<string, [unknown, unknown, boolean]> = {};
  for (const item of snapshot.dirty ?? []) {
    sig[item.path] = [item.status ?? null, item.sha256 ?? null, Boolean(item.deleted)];
  }
  return sig;
}

export function summarize(
  status: string,
  options: {
    task: string;
    mode: string;
    session_id: string | null;
    attempts: RunOnceResult[];
    reasons?: string[];
    logs?: string[];
    detail?: string;
  },
): Summary {
  return {
    ok: status === "completed" || status === "read_only_no_change",
    verification_passed: status === "completed",
    status,
    task: options.task,
    mode: options.mode,
    session_id: options.session_id,
    attempts: options.attempts,
    reasons: options.reasons ?? [],
    logs: options.logs ?? [],
    detail: options.detail ?? "",
  };
}

/** A user's stop decision takes precedence over another automatic run. */
export async function lifecycle_result(
  project: string,
  task: string,
  session_id: string | null,
  attempts: RunOnceResult[],
  options: { before_run?: boolean } = {},
): Promise<[Summary, number] | null> {
  const core = await getCore();
  const statePath = core.state_path(project, task);
  if (!isFile(statePath)) {
    return null;
  }
  const lifecycle = core.load_state(project, task).lifecycle ?? {};
  const status: string = lifecycle.status ?? "active";
  const reason: string = lifecycle.reason ?? "";
  let resultStatus: string;
  let code: number;
  if (status === "suspended") {
    resultStatus = "suspended";
    code = EXIT_SUSPENDED;
  } else if (status === "closed" && reason !== "verified_complete") {
    resultStatus = "cancelled";
    code = EXIT_CANCELLED;
  } else if (status === "closed" && options.before_run) {
    resultStatus = "absent_verification_state";
    code = EXIT_ABSENT;
  } else {
    return null;
  }
  const summary = summarize(resultStatus, {
    task,
    mode: "edit",
    session_id,
    attempts,
    reasons: [`lifecycle_${status}:${reason}`],
    logs: attempts.map((item) => item.log),
    detail:
      status === "closed" && reason === "verified_complete"
        ? "An explicit user resume is required for a completed work item."
        : "No automatic continuation was started; lifecycle status is independent of verification.",
  });
  summary.lifecycle = lifecycle;
  return [summary, code];
}

export async function continuation_scope_reasons(
  project: string,
  task: string,
  session_id: string | null,
  generation: number | null,
): Promise<string[]> {
  const core = await getCore();
  const state = core.load_state(project, task);
  if (
    generation !== null &&
    (state.lifecycle?.generation ?? 0) !== generation
  ) {
    return ["stale_continuation_generation"];
  }
  if (!session_id) {
    return [];
  }
  const sess = core.session_status(project, session_id);
  if (sess.state === "none") {
    return [];
  }
  const current = sess.current_turn ?? {};
  const scope = state.scope ?? {};
  const workItemIds: string[] = Array.isArray(current.work_item_ids)
    ? current.work_item_ids
    : [];
  if (
    (current.purpose !== "edit" && current.purpose !== "verify") ||
    !workItemIds.includes(task) ||
    scope.session_id !== session_id ||
    scope.turn_id !== current.id
  ) {
    return ["stale_continuation_turn"];
  }
  return [];
}

export async function run_edit(
  project: string,
  task: string,
  command: string[],
  base_args: string[],
  env: NodeJS.ProcessEnv,
  attempts_allowed: number,
  timeout: number,
  folders: string,
  options: { cwd?: string | null; message_index?: number } = {},
): Promise<[Summary, number]> {
  const core = await getCore();
  const cwd = options.cwd ?? null;
  const messageIndex = options.message_index ?? 1;
  let currentBaseArgs = base_args;
  const attempts: RunOnceResult[] = [];
  const deadline = monotonicSeconds() + timeout;
  let session_id: string | null = null;
  let reasons: string[] = [];
  let generation: number = isFile(core.state_path(project, task))
    ? (core.load_state(project, task).lifecycle?.generation ?? 0)
    : 0;

  for (let attempt = 0; attempt < 1 + Math.max(0, attempts_allowed); attempt += 1) {
    let stopped = await hooks.lifecycle_result(project, task, session_id, attempts, {
      before_run: true,
    });
    if (stopped) {
      return stopped;
    }
    const remaining = deadline - monotonicSeconds();
    if (remaining <= 0) {
      return [
        summarize("timeout", {
          task,
          mode: "edit",
          session_id,
          attempts,
          reasons,
          logs: attempts.map((item) => item.log),
          detail: "The total wrapper budget, including resumes, was exhausted",
        }),
        EXIT_TIMEOUT,
      ];
    }
    if (attempt > 0) {
      reasons = await hooks.continuation_scope_reasons(
        project,
        task,
        session_id,
        generation,
      );
      if (reasons.length > 0) {
        return [
          summarize("validator_failure", {
            task,
            mode: "edit",
            session_id,
            attempts,
            reasons,
            logs: attempts.map((item) => item.log),
            detail:
              "The current user turn or resume generation changed; no automatic resume was started.",
          }),
          EXIT_BLOCKED,
        ];
      }
    }
    const resume = Boolean(session_id);
    const args = [...currentBaseArgs];
    if (resume && session_id) {
      const at = args.includes("--") ? args.indexOf("--") : 1;
      args.splice(at, 0, "--session", session_id);
    }
    const logPath = path.join(folders, `attempt-${attempt + 1}.jsonl`);
    await hooks.trace(project, "process.started", {
      session_id,
      metadata: {
        attempt: attempt + 1,
        budget_remaining: Math.round(remaining * 1000) / 1000,
      },
    });
    const result = await hooks.run_once(command, args, env, logPath, remaining, cwd);
    const attemptEntry: RunOnceResult = {
      ...result,
      attempt: attempt + 1,
      resumed: resume,
    };
    attempts.push(attemptEntry);
    session_id = result.session_id || session_id;
    await hooks.trace(project, "process.finished", {
      session_id,
      duration_ms: Math.round(result.duration_seconds * 1000),
      evidence_refs: [logPath],
      metadata: {
        attempt: attempt + 1,
        exit_code: result.returncode,
        budget_remaining: Math.max(
          0,
          Math.round((deadline - monotonicSeconds()) * 1000) / 1000,
        ),
      },
    });
    stopped = await hooks.lifecycle_result(project, task, session_id, attempts);
    if (stopped) {
      return stopped;
    }
    if (result.timed_out || monotonicSeconds() >= deadline) {
      return [
        summarize("timeout", {
          task,
          mode: "edit",
          session_id,
          attempts,
          logs: attempts.map((item) => item.log),
          detail: "OpenCode exceeded the total wrapper budget, including resumes",
        }),
        EXIT_TIMEOUT,
      ];
    }
    if (result.returncode !== 0) {
      return [
        summarize("process_failure", {
          task,
          mode: "edit",
          session_id,
          attempts,
          logs: attempts.map((item) => item.log),
          detail: `OpenCode exited with ${result.returncode}`,
        }),
        EXIT_PROCESS,
      ];
    }
    if (!isFile(core.state_path(project, task))) {
      return [
        summarize("absent_verification_state", {
          task,
          mode: "edit",
          session_id,
          attempts,
          logs: attempts.map((item) => item.log),
          detail: "The prepared work item is missing",
        }),
        EXIT_ABSENT,
      ];
    }
    let state = core.load_state(project, task);
    if (state.mode !== "edit") {
      reasons = [`wrong_mode:${state.mode}`];
      return [
        summarize("validator_failure", {
          task,
          mode: "edit",
          session_id,
          attempts,
          reasons,
          logs: attempts.map((item) => item.log),
        }),
        EXIT_BLOCKED,
      ];
    }
    const checksObj = isRecord(state.checks) ? state.checks : {};
    const hasRequired = Object.values(checksObj).some(
      (check) => !isRecord(check) || check.required !== false,
    );
    if (!hasRequired) {
      reasons = ["no_required_checks"];
      return [
        summarize("validator_failure", {
          task,
          mode: "edit",
          session_id,
          attempts,
          reasons,
          logs: attempts.map((item) => item.log),
          detail: "an edit task needs at least one required executable check",
        }),
        EXIT_BLOCKED,
      ];
    }
    reasons = await hooks.continuation_scope_reasons(
      project,
      task,
      session_id,
      generation,
    );
    if (reasons.length > 0) {
      return [
        summarize("validator_failure", {
          task,
          mode: "edit",
          session_id,
          attempts,
          reasons,
          logs: attempts.map((item) => item.log),
          detail: "The captured run no longer owns the current work-item scope.",
        }),
        EXIT_BLOCKED,
      ];
    }
    generation = state.lifecycle?.generation ?? 0;
    const session = session_id
      ? core.session_status(project, session_id)
      : { state: "none" };
    const finished =
      session.state !== "none"
        ? core.finish_session(project, session_id!)
        : core.finish(project, task);
    const passed =
      session.state !== "none"
        ? finished.reply_allowed === true && finished.verification_passed === true
        : finished.ok === true;
    stopped = await hooks.lifecycle_result(project, task, session_id, attempts);
    if (stopped) {
      return stopped;
    }
    if (monotonicSeconds() >= deadline) {
      return [
        summarize("timeout", {
          task,
          mode: "edit",
          session_id,
          attempts,
          reasons: finished.reasons ?? [],
          logs: attempts.map((item) => item.log),
          detail: "The total wrapper budget, including final validation, was exhausted",
        }),
        EXIT_TIMEOUT,
      ];
    }
    if (passed) {
      return [
        summarize("completed", {
          task,
          mode: "edit",
          session_id,
          attempts,
          logs: attempts.map((item) => item.log),
        }),
        EXIT_OK,
      ];
    }
    reasons = finished.reasons ?? [];
    state = core.load_state(project, task);
    if ((state.lifecycle?.status ?? "active") !== "active") {
      return [
        summarize("validator_failure", {
          task,
          mode: "edit",
          session_id,
          attempts,
          reasons: reasons.length > 0 ? reasons : ["work_item_not_active"],
          logs: attempts.map((item) => item.log),
        }),
        EXIT_BLOCKED,
      ];
    }
    if (attempt >= attempts_allowed) {
      return [
        summarize("validator_failure", {
          task,
          mode: "edit",
          session_id,
          attempts,
          reasons,
          logs: attempts.map((item) => item.log),
          detail: "bounded retries exhausted",
        }),
        EXIT_BLOCKED,
      ];
    }
    if (!session_id) {
      return [
        summarize("session_not_captured", {
          task,
          mode: "edit",
          session_id,
          attempts,
          reasons,
          logs: attempts.map((item) => item.log),
          detail: "no session id was captured for an exact-session resume",
        }),
        EXIT_NO_SESSION,
      ];
    }
    currentBaseArgs = [...currentBaseArgs];
    await hooks.trace(project, "continuation.queued", {
      session_id,
      metadata: {
        attempt: attempt + 2,
        budget_remaining: Math.max(
          0,
          Math.round((deadline - monotonicSeconds()) * 1000) / 1000,
        ),
      },
    });
    currentBaseArgs[messageIndex] = verification_message(reasons, project, task);
  }

  return [
    summarize("validator_failure", {
      task,
      mode: "edit",
      session_id,
      attempts,
      reasons,
      logs: attempts.map((item) => item.log),
    }),
    EXIT_BLOCKED,
  ];
}

export async function run_review(
  project: string,
  task: string,
  command: string[],
  base_args: string[],
  env: NodeJS.ProcessEnv,
  timeout: number,
  folders: string,
  options: { cwd?: string | null } = {},
): Promise<[Summary, number]> {
  const core = await getCore();
  const cwd = options.cwd ?? null;
  const before = dirty_signature(core.current_snapshot(project));
  const logPath = path.join(folders, "attempt-1.jsonl");
  const result = await hooks.run_once(command, base_args, env, logPath, timeout, cwd);
  const attemptEntry: RunOnceResult = { ...result, attempt: 1, resumed: false };
  const attempts = [attemptEntry];
  if (result.timed_out) {
    return [
      summarize("timeout", {
        task,
        mode: "review",
        session_id: result.session_id,
        attempts,
        logs: [result.log],
      }),
      EXIT_TIMEOUT,
    ];
  }
  if (result.returncode !== 0) {
    return [
      summarize("process_failure", {
        task,
        mode: "review",
        session_id: result.session_id,
        attempts,
        logs: [result.log],
        detail: `OpenCode exited with ${result.returncode}`,
      }),
      EXIT_PROCESS,
    ];
  }
  const after = dirty_signature(core.current_snapshot(project));
  const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const mutations = [...allKeys]
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .sort();
  if (mutations.length > 0) {
    return [
      summarize("read_only_mutation", {
        task,
        mode: "review",
        session_id: result.session_id,
        attempts,
        reasons: mutations.slice(0, 20).map((p) => `project_modified:${p}`),
        logs: [result.log],
        detail: "a read-only wrapper run changed project files",
      }),
      EXIT_READ_ONLY_MUTATION,
    ];
  }
  return [
    summarize("read_only_no_change", {
      task,
      mode: "review",
      session_id: result.session_id,
      attempts,
      logs: [result.log],
    }),
    EXIT_OK,
  ];
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortKeysDeep(item));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = sortKeysDeep(value[key]);
    }
    return out;
  }
  return value;
}

interface ParsedArgs {
  help: boolean;
  project: string;
  task?: string;
  message?: string;
  mode: "edit" | "review";
  opencode: string;
  opencodeArg: string[];
  model: string | null;
  agent: string | null;
  file: string[];
  auto: boolean;
  maxResumes: number;
  timeout: number;
  json: boolean;
}

function takeValue(
  argv: readonly string[],
  index: number,
  flag: string,
): [string, number] {
  const raw = argv[index];
  const eq = raw.indexOf("=");
  if (eq !== -1) {
    return [raw.slice(eq + 1), index];
  }
  if (index + 1 >= argv.length) {
    throw new Error(`argument ${flag}: expected one argument`);
  }
  return [argv[index + 1], index + 1];
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    help: false,
    project: ".",
    mode: "edit",
    opencode: "opencode",
    opencodeArg: [],
    model: null,
    agent: null,
    file: [],
    auto: false,
    maxResumes: 1,
    timeout: 900.0,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--project" || arg.startsWith("--project=")) {
      const [val, next] = takeValue(argv, i, "--project");
      i = next;
      parsed.project = val;
    } else if (arg === "--task" || arg.startsWith("--task=")) {
      const [val, next] = takeValue(argv, i, "--task");
      i = next;
      parsed.task = val;
    } else if (arg === "--message" || arg.startsWith("--message=")) {
      const [val, next] = takeValue(argv, i, "--message");
      i = next;
      parsed.message = val;
    } else if (arg === "--mode" || arg.startsWith("--mode=")) {
      const [val, next] = takeValue(argv, i, "--mode");
      i = next;
      if (val !== "edit" && val !== "review") {
        throw new Error(`argument --mode: invalid choice: '${val}'`);
      }
      parsed.mode = val;
    } else if (arg === "--opencode" || arg.startsWith("--opencode=")) {
      const [val, next] = takeValue(argv, i, "--opencode");
      i = next;
      parsed.opencode = val;
    } else if (arg === "--opencode-arg" || arg.startsWith("--opencode-arg=")) {
      const [val, next] = takeValue(argv, i, "--opencode-arg");
      i = next;
      parsed.opencodeArg.push(val);
    } else if (arg === "--model" || arg.startsWith("--model=")) {
      const [val, next] = takeValue(argv, i, "--model");
      i = next;
      parsed.model = val;
    } else if (arg === "--agent" || arg.startsWith("--agent=")) {
      const [val, next] = takeValue(argv, i, "--agent");
      i = next;
      parsed.agent = val;
    } else if (arg === "--file" || arg.startsWith("--file=")) {
      const [val, next] = takeValue(argv, i, "--file");
      i = next;
      parsed.file.push(val);
    } else if (arg === "--auto") {
      parsed.auto = true;
    } else if (arg === "--max-resumes" || arg.startsWith("--max-resumes=")) {
      const [val, next] = takeValue(argv, i, "--max-resumes");
      i = next;
      if (!/^-?\d+$/.test(val.trim())) {
        throw new Error(`argument --max-resumes: invalid int value: '${val}'`);
      }
      parsed.maxResumes = Number.parseInt(val, 10);
    } else if (arg === "--timeout" || arg.startsWith("--timeout=")) {
      const [val, next] = takeValue(argv, i, "--timeout");
      i = next;
      const num = Number(val);
      if (val.trim() === "" || Number.isNaN(num)) {
        throw new Error(`argument --timeout: invalid float value: '${val}'`);
      }
      parsed.timeout = num;
    } else if (arg === "--json") {
      parsed.json = true;
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }
  if (!parsed.help) {
    const missing: string[] = [];
    if (parsed.task === undefined) missing.push("--task");
    if (parsed.message === undefined) missing.push("--message");
    if (missing.length > 0) {
      throw new Error(`the following arguments are required: ${missing.join(", ")}`);
    }
  }
  return parsed;
}

const HELP_TEXT = [
  "Usage: node scripts/run_opencode_verified.ts --task <id> --message <msg> [options]",
  "",
  "Run OpenCode noninteractively and require Shipwright H4 completion.",
  "",
  "Options:",
  "  --project <dir>       target project directory (default: .)",
  "  --task <id>           stable verification task id (required)",
  "  --message <msg>       message passed to opencode run (required)",
  "  --mode edit|review    wrapper mode (default: edit)",
  "  --opencode <exe>      OpenCode executable; a .ts/.js/.mjs/.cjs path is run with this Node runtime",
  "  --opencode-arg <arg>  extra argument before opencode run (repeatable)",
  "  --model <model>       model identifier",
  "  --agent <agent>       agent identifier",
  "  --file <path>         file attached with -f before the message (repeatable)",
  "  --auto                auto-approve permissions that OpenCode does not explicitly deny",
  "  --max-resumes <n>     bounded continuation attempts (default: 1)",
  "  --timeout <seconds>   total seconds including internal resumes (default: 900.0)",
  "  --json                accepted for scripting symmetry",
  "  -h, --help            show this help message and exit",
  "",
  "Edit task example:",
  '  node scripts/run_opencode_verified.ts --project DIR --task my-change --mode edit --message "Fix the bug"',
  "Read-only example:",
  '  node scripts/run_opencode_verified.ts --project DIR --task review-1 --mode review --message "Review HEAD"',
  "Attached brief example:",
  '  node scripts/run_opencode_verified.ts --project DIR --task my-change --mode edit --file brief.md --message "Implement the brief"',
  "",
].join("\n");

export async function main(
  argv: readonly string[] = process.argv.slice(2),
): Promise<number> {
  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (err) {
    hooks.writeStderr(`${err instanceof Error ? err.message : String(err)}\n`);
    return EXIT_USAGE;
  }
  if (args.help) {
    hooks.writeStdout(HELP_TEXT);
    return EXIT_OK;
  }

  const core = await getCore();
  let project: string;
  let task: string;
  let command: string[];
  let dirArg: string;
  let files: string[];
  try {
    project = hooks.resolvePath(args.project);
    if (!isDir(project)) {
      throw new core.VerificationError(`project directory does not exist: ${project}`);
    }
    task = core.task_slug(args.task!);
    command = hooks.opencode_command(args.opencode, args.opencodeArg);
    // A Windows shim launched from WSL only reaches Windows drive paths.
    const cross =
      hooks.is_wsl() && WINDOWS_SHIM_SUFFIXES.has(path.extname(command[0]).toLowerCase());
    const toWindows = cross ? (p: string) => hooks.to_windows_path(p) : (p: string) => p;
    dirArg = toWindows(project);
    files = args.file.map((item) => toWindows(hooks.resolvePath(item)));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    hooks.writeStdout(
      `${JSON.stringify({ ok: false, status: "invalid_input", error: message }, null, 2)}\n`,
    );
    return EXIT_USAGE;
  }

  if (args.maxResumes < 0 || !Number.isFinite(args.timeout) || args.timeout <= 0) {
    hooks.writeStdout(
      `${JSON.stringify(
        {
          ok: false,
          status: "invalid_input",
          error: "max-resumes must be nonnegative and timeout must be finite and positive",
        },
        null,
        2,
      )}\n`,
    );
    return EXIT_USAGE;
  }

  const env = child_env();
  let baseArgs: string[];
  let messageIndex: number;
  let cwd: string | null;
  if (hooks.supports_dir_flag(command, env)) {
    [baseArgs, messageIndex] = build_run_args(args.message!, {
      dir_arg: dirArg,
      agent: args.agent,
      model: args.model,
      auto: args.auto,
      files,
    });
    cwd = null;
  } else {
    [baseArgs, messageIndex] = build_run_args(args.message!, {
      agent: args.agent,
      model: args.model,
      auto: args.auto,
      files,
    });
    cwd = project;
  }

  const traceRun = `r-${crypto.randomBytes(16).toString("hex")}`;
  hooks.getEnv().SHIPWRIGHT_TRACE_RUN_ID = traceRun;
  env.SHIPWRIGHT_TRACE_RUN_ID = traceRun;

  if (args.mode === "edit") {
    try {
      if (!isFile(core.state_path(project, task))) {
        core.prepare(project, task);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      hooks.writeStdout(
        `${JSON.stringify({ ok: false, status: "prepare_failed", error: message })}\n`,
      );
      return EXIT_BLOCKED;
    }
    baseArgs[messageIndex] += `\n\n${verification_message([], project, task)}`;
  }

  const folders = await hooks.log_folder(project, task, args.mode);
  await hooks.trace(project, "run.start", {
    run_id: traceRun,
    metadata: { budget_remaining: args.timeout, coverage: "host_events_only" },
  });

  const [summary, code] =
    args.mode === "review"
      ? await hooks.run_review(project, task, command, baseArgs, env, args.timeout, folders, {
          cwd,
        })
      : await hooks.run_edit(
          project,
          task,
          command,
          baseArgs,
          env,
          args.maxResumes,
          args.timeout,
          folders,
          { cwd, message_index: messageIndex },
        );

  await hooks.trace(project, "run.end", {
    run_id: traceRun,
    session_id: summary.session_id,
    status: summary.status,
    metadata: { exit_code: code, outcome: summary.status },
  });
  summary.trace_run_id = traceRun;
  hooks.writeStdout(`${JSON.stringify(sortKeysDeep(summary), null, 2)}\n`);
  return code;
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(THIS_FILE);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(THIS_FILE);
  }
}

if (isMainModule()) {
  main().then((code) => {
    process.exitCode = code;
  });
}
