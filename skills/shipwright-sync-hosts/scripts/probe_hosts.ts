#!/usr/bin/env node
/**
 * Emit one JSON snapshot of the OpenCode, Codex and Claude Code hosts.
 *
 * Read-only: the probe runs only `--version`, `--help` and model catalog
 * commands, then reads the structural fields of the OpenCode config. It never
 * opens credential files and never copies raw command output, local paths,
 * URLs, tokens or unknown config fields into the snapshot.
 *
 * Bounded: every subprocess has a timeout and reads no stdin. Quick calls are
 * capped by --timeout, catalog calls by --budget, and the three hosts run in
 * parallel, so the whole probe stays inside --budget (default 8 s).
 *
 * Usage: node probe_hosts.ts [--timeout 2.5] [--budget 8] [--opencode-config PATH ...]
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

export const SCHEMA_VERSION = 1;
export const HOSTS = ["opencode", "codex", "claude"] as const;
export type HostName = (typeof HOSTS)[number];
export const MAX_ITEMS = 64;
export const MAX_LEVELS = 8;
export const MAX_TEXT = 120;
export const PIPE_DRAIN_SECONDS = 0.25;

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const URL_RE = /\S+:\/\/\S*/;
const NAME_RE = /^[a-z][a-z0-9-]*$/;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/;
const LEVEL = /^[a-z][a-z0-9_-]{0,23}$/;
const KNOWN_LEVELS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "ultra", "max"]);
const FLAG_RE = /(?<![\w-])(--[a-z][A-Za-z0-9-]*)/g;
const CONTROL = /[\s\x00-\x1f\x7f]/;
const WINDOWS_USERS_TO_SKIP = new Set(["public", "default", "default user", "all users"]);

export const WINDOWS_FALLBACKS: Record<string, readonly string[]> = {
  opencode: ["AppData/Roaming/npm/opencode.cmd"],
  codex: ["AppData/Local/Programs/OpenAI/Codex/bin/codex.exe", "AppData/Roaming/npm/codex.cmd"],
  claude: [".local/bin/claude.exe", "AppData/Roaming/npm/claude.cmd"],
};

export const CATALOG_SOURCE: Record<HostName, string> = {
  opencode: "opencode models",
  codex: "codex debug models",
  claude: "interactive-or-sdk",
};

type CallSpec = readonly [string, readonly string[], "quick" | "catalog"];

export const CALLS: Record<HostName, readonly CallSpec[]> = {
  opencode: [
    ["--version", ["--version"], "quick"],
    ["--help", ["--help"], "quick"],
    ["run --help", ["run", "--help"], "quick"],
    ["models", ["models"], "catalog"],
  ],
  codex: [
    ["--version", ["--version"], "quick"],
    ["--help", ["--help"], "quick"],
    ["debug models", ["debug", "models"], "catalog"],
  ],
  claude: [
    ["--version", ["--version"], "quick"],
    ["--help", ["--help"], "quick"],
  ],
};

export const FLAG_SOURCES: Record<HostName, readonly string[]> = {
  opencode: ["--help", "run --help"],
  codex: ["--help"],
  claude: ["--help"],
};

export const CATALOG_CALL: Partial<Record<HostName, string>> = {
  opencode: "models",
  codex: "debug models",
};

export const WATCHED_FLAGS: Record<HostName, readonly string[]> = {
  opencode: [
    "--agent", "--auto", "--attach", "--continue", "--dir", "--file", "--fork",
    "--format", "--model", "--port", "--session", "--title", "--variant",
  ],
  codex: [
    "--ask-for-approval", "--cd", "--config", "--dangerously-bypass-approvals-and-sandbox",
    "--disable", "--enable", "--model", "--profile", "--sandbox", "--strict-config",
  ],
  claude: [
    "--add-dir", "--agent", "--agents", "--allowed-tools", "--allowedTools",
    "--append-system-prompt", "--background", "--bare", "--bg", "--continue",
    "--dangerously-skip-permissions", "--effort", "--max-budget-usd", "--model",
    "--output-format", "--permission-mode", "--print", "--resume", "--session-id",
    "--settings", "--worktree",
  ],
};

export const SKILLS_PATHS_EMPTY = {
  configured_count: 0,
  readable_count: 0,
  all_readable: true,
};

export class CommandTimeoutError extends Error {
  readonly cmd: string | readonly string[];
  readonly timeout: number;
  readonly stdout: Buffer | string | null;
  readonly stderr: Buffer | string | null;

  constructor(
    cmd: string | readonly string[],
    timeout: number,
    stdout: Buffer | string | null = null,
    stderr: Buffer | string | null = null,
  ) {
    super(`Command timed out after ${timeout}s`);
    this.name = "CommandTimeoutError";
    this.cmd = cmd;
    this.timeout = timeout;
    this.stdout = stdout;
    this.stderr = stderr;
  }
}

export class CommandResult {
  readonly returncode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timed_out: boolean;

  constructor(
    returncode: number | null,
    stdout: string,
    stderr: string,
    timed_out = false,
  ) {
    this.returncode = returncode;
    this.stdout = stdout;
    this.stderr = stderr;
    this.timed_out = timed_out;
  }

  get text(): string {
    return `${this.stdout}\n${this.stderr}`;
  }

  get status(): string {
    if (this.timed_out) return "timeout";
    if (this.returncode === null) return "unavailable";
    return this.returncode === 0 ? "ok" : "error";
  }
}

export class HostLocation {
  readonly command: string;
  readonly command_name: string;

  constructor(command: string, command_name: string) {
    this.command = command;
    this.command_name = command_name;
  }

  get program(): string {
    const dot = this.command_name.lastIndexOf(".");
    const base = dot >= 0 ? this.command_name.slice(0, dot) : this.command_name;
    return base.toLowerCase();
  }
}

export function decode(data: Buffer | string | null | undefined): string {
  if (!data) return "";
  if (typeof data === "string") return data;
  return data.toString("utf8");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function toAsciiJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(
    /[^\x00-\x7f]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

// --- JSONC and config inspection -------------------------------------------------

function stripComments(text: string): string {
  const out: string[] = [];
  let index = 0;
  let inString = false;
  while (index < text.length) {
    const char = text[index];
    if (inString) {
      out.push(char);
      if (char === "\\" && index + 1 < text.length) {
        out.push(text[index + 1]);
        index += 2;
        continue;
      }
      if (char === '"') {
        inString = false;
      }
      index += 1;
    } else if (char === '"') {
      inString = true;
      out.push(char);
      index += 1;
    } else if (text.startsWith("//", index)) {
      const end = text.indexOf("\n", index);
      index = end < 0 ? text.length : end;
    } else if (text.startsWith("/*", index)) {
      const end = text.indexOf("*/", index + 2);
      index = end < 0 ? text.length : end + 2;
      out.push(" ");
    } else {
      out.push(char);
      index += 1;
    }
  }
  return out.join("");
}

function stripTrailingCommas(text: string): string {
  const out: string[] = [];
  let index = 0;
  let inString = false;
  while (index < text.length) {
    const char = text[index];
    if (inString) {
      out.push(char);
      if (char === "\\" && index + 1 < text.length) {
        out.push(text[index + 1]);
        index += 2;
        continue;
      }
      if (char === '"') {
        inString = false;
      }
      index += 1;
    } else if (char === '"') {
      inString = true;
      out.push(char);
      index += 1;
    } else if (char === ",") {
      let ahead = index + 1;
      while (ahead < text.length && " \t\r\n".includes(text[ahead])) {
        ahead += 1;
      }
      if (ahead < text.length && (text[ahead] === "}" || text[ahead] === "]")) {
        index += 1;
      } else {
        out.push(char);
        index += 1;
      }
    } else {
      out.push(char);
      index += 1;
    }
  }
  return out.join("");
}

export function strip_jsonc(text: string): string {
  /** Remove // and /* *\/ comments plus trailing commas without touching strings. */
  return stripTrailingCommas(stripComments(text));
}

export function positive_number(value: unknown): number | null {
  /** Return a finite positive number; booleans, strings and non-positive values give null. */
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}

function isIdentifier(key: unknown): key is string {
  return (
    typeof key === "string" &&
    key.length > 0 &&
    key.length <= 80 &&
    !key.includes("://") &&
    !CONTROL.test(key)
  );
}

function expandHome(value: string): string {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function isReadableDir(value: string): boolean {
  try {
    const target = expandHome(value);
    if (!fs.statSync(target).isDirectory()) return false;
    fs.accessSync(target, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export function is_credential_file(name: string): boolean {
  const lowered = name.toLowerCase();
  return lowered === "auth.json" || lowered.startsWith(".env") || lowered.endsWith(".key");
}

export function extract_config_structure(data: Record<string, unknown>): Record<string, unknown> {
  /** Project a decoded OpenCode config onto provider/model limits and skills path counts. */
  const providers: Record<string, { models: Record<string, unknown> }> = {};
  const missing: string[] = [];
  const source = isPlainObject(data.provider) ? data.provider : data.providers;
  if (isPlainObject(source)) {
    for (const [providerName, provider] of Object.entries(source)) {
      if (!isIdentifier(providerName) || !isPlainObject(provider)) continue;
      const modelsOut: Record<string, unknown> = {};
      const models = provider.models;
      if (isPlainObject(models)) {
        for (const [modelName, model] of Object.entries(models)) {
          if (!isIdentifier(modelName) || !isPlainObject(model)) continue;
          const limit = isPlainObject(model.limit) ? model.limit : {};
          const context = positive_number(limit.context);
          const output = positive_number(limit.output);
          modelsOut[modelName] = {
            has_limit_context: context !== null,
            limit_context: context,
            has_limit_output: output !== null,
            limit_output: output,
          };
          if (context === null) {
            missing.push(`${providerName}/${modelName}`);
          }
        }
      }
      providers[providerName] = { models: modelsOut };
    }
  }
  const skills = data.skills;
  const rawPaths = isPlainObject(skills) ? skills.paths : skills;
  const paths = Array.isArray(rawPaths)
    ? rawPaths.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  const readable = paths.filter((item) => isReadableDir(item)).length;
  return {
    providers,
    missing_limit_context_models: missing.sort(),
    skills_paths: {
      configured_count: paths.length,
      readable_count: readable,
      all_readable: readable === paths.length,
    },
  };
}

export function empty_config(status: string): Record<string, unknown> {
  return {
    found: false,
    status,
    providers: {},
    missing_limit_context_models: [],
    skills_paths: { ...SKILLS_PATHS_EMPTY },
  };
}

export function inspect_opencode_config(filePath: string): Record<string, unknown> {
  /** Read one OpenCode config file and keep only allowlisted structural fields. */
  const baseName = path.basename(filePath);
  if (is_credential_file(baseName)) {
    return empty_config("refused");
  }
  try {
    if (!fs.statSync(filePath).isFile()) {
      return empty_config("missing");
    }
  } catch {
    return empty_config("missing");
  }
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return empty_config("unreadable");
  }
  let data: unknown;
  try {
    data = JSON.parse(strip_jsonc(text));
  } catch {
    return empty_config("invalid");
  }
  if (!isPlainObject(data)) {
    return empty_config("invalid");
  }
  return { found: true, status: "ok", ...extract_config_structure(data) };
}

export function inspect_opencode_configs(candidates: readonly string[]): Record<string, unknown> {
  /** Use the first readable candidate; otherwise report the first informative failure. */
  const results = candidates.map((candidate) => inspect_opencode_config(candidate));
  for (const result of results) {
    if (result.found === true) return result;
  }
  for (const result of results) {
    if (result.status !== "missing") return result;
  }
  return results.length > 0 ? results[0] : empty_config("missing");
}

export function default_config_paths(
  home: string | null = null,
  env: Record<string, string | undefined> | null = null,
  wsl: boolean | null = null,
  getWindowsHomes: (env?: Record<string, string | undefined>) => string[] = windows_homes,
): string[] {
  const activeEnv = env ?? process.env;
  const roots: string[] = [];
  if (activeEnv.XDG_CONFIG_HOME) {
    roots.push(path.join(activeEnv.XDG_CONFIG_HOME, "opencode"));
  }
  roots.push(path.join(home || os.homedir(), ".config", "opencode"));
  if (wsl === null ? is_wsl() : wsl) {
    for (const winHome of getWindowsHomes(activeEnv)) {
      roots.push(path.join(winHome, ".config", "opencode"));
    }
  }
  const uniqueRoots = Array.from(new Set(roots));
  const out: string[] = [];
  for (const root of uniqueRoots) {
    for (const name of ["opencode.jsonc", "opencode.json"]) {
      out.push(path.join(root, name));
    }
  }
  return out;
}

// --- Host discovery --------------------------------------------------------------

export function is_wsl(platform: string = process.platform): boolean {
  if (!platform.startsWith("linux")) return false;
  try {
    return fs.readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
}

export function to_wsl_path(windowsPath: string): string {
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(windowsPath);
  if (!match) {
    return windowsPath.replace(/\\/g, "/");
  }
  const rest = match[2].replace(/\\/g, "/");
  return `/mnt/${match[1].toLowerCase()}/${rest}`;
}

function defaultListMntUsers(): string[] {
  try {
    return fs
      .readdirSync("/mnt/c/Users")
      .sort()
      .map((name) => `/mnt/c/Users/${name}`);
  } catch {
    return [];
  }
}

export function windows_homes(
  env: Record<string, string | undefined> | null = null,
  listUsers: () => string[] = defaultListMntUsers,
): string[] {
  const activeEnv = env ?? process.env;
  const homes: string[] = [];
  if (activeEnv.USERPROFILE) {
    homes.push(to_wsl_path(activeEnv.USERPROFILE));
  }
  for (const userPath of [...listUsers()].sort()) {
    const base = userPath.split(/[\\/]/).pop() ?? "";
    if (!WINDOWS_USERS_TO_SKIP.has(base.toLowerCase())) {
      homes.push(userPath);
    }
  }
  return Array.from(new Set(homes));
}

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isExecutableFile(filePath: string, platform: string): boolean {
  if (!isFile(filePath)) return false;
  if (platform === "win32") return true;
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function whichSync(
  command: string,
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
): string | null {
  if (!command) return null;
  const hasSep = command.includes("/") || (platform === "win32" && command.includes("\\"));
  const pathExtList =
    platform === "win32"
      ? (env.PATHEXT || ".COM;.EXE;.BAT;.CMD")
          .split(";")
          .filter(Boolean)
          .map((e) => (e.startsWith(".") ? e : `.${e}`))
      : [""];

  const candidatesFor = (dir: string, name: string): string[] => {
    if (platform !== "win32") {
      return [dir ? path.join(dir, name) : name];
    }
    const lower = name.toLowerCase();
    const hasKnownExt = pathExtList.some((ext) => lower.endsWith(ext.toLowerCase()));
    const list: string[] = [];
    if (hasKnownExt) {
      list.push(dir ? path.join(dir, name) : name);
    }
    for (const ext of pathExtList) {
      list.push(dir ? path.join(dir, `${name}${ext}`) : `${name}${ext}`);
    }
    if (!hasKnownExt) {
      list.push(dir ? path.join(dir, name) : name);
    }
    return list;
  };

  if (hasSep) {
    for (const candidate of candidatesFor("", command)) {
      if (isExecutableFile(candidate, platform)) return candidate;
    }
    return null;
  }

  const rawPath = env.PATH ?? env.Path ?? "";
  const dirs = rawPath.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const cleanDir = dir.replace(/^"(.*)"$/, "$1");
    for (const candidate of candidatesFor(cleanDir, command)) {
      if (isExecutableFile(candidate, platform)) return candidate;
    }
  }
  return null;
}

export function cmd_exe(
  homes: readonly string[] = [],
  opts: {
    platform?: string;
    env?: Record<string, string | undefined>;
    which?: (cmd: string) => string | null;
  } = {},
): string {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const which = opts.which ?? whichSync;
  if (platform === "win32") {
    return env.COMSPEC || "cmd.exe";
  }
  const found = which("cmd.exe") || which("cmd");
  if (found) return found;
  for (const home of homes) {
    const parent1 = path.dirname(home);
    const parent2 = path.dirname(parent1);
    const candidate = path.join(parent2, "Windows", "System32", "cmd.exe");
    if (isFile(candidate)) return candidate;
  }
  return "cmd.exe";
}

export type WhichLookup = ((cmd: string) => string | null | undefined) | Record<string, string>;

export function find_host(
  name: string,
  which: WhichLookup = whichSync,
  wsl: boolean | null = null,
  getWindowsHomes: () => string[] = windows_homes,
): HostLocation | null {
  const lookup =
    typeof which === "function"
      ? which
      : (candidate: string) => (Object.prototype.hasOwnProperty.call(which, candidate) ? which[candidate] : null);
  for (const candidate of [name, `${name}.exe`, `${name}.cmd`]) {
    const found = lookup(candidate);
    if (found) {
      const cmd = String(found);
      const base = cmd.split(/[\\/]/).pop() ?? cmd;
      return new HostLocation(cmd, base);
    }
  }
  if (wsl === null ? is_wsl() : wsl) {
    for (const home of getWindowsHomes()) {
      for (const relative of WINDOWS_FALLBACKS[name] ?? []) {
        const candidate = path.join(home, relative);
        if (isFile(candidate)) {
          return new HostLocation(candidate, path.basename(candidate));
        }
      }
    }
  }
  return null;
}

export function build_argv(
  location: HostLocation,
  args: readonly string[],
  shell: string,
): string[] {
  const lower = location.command_name.toLowerCase();
  if (lower.endsWith(".cmd") || lower.endsWith(".bat")) {
    return [shell, "/d", "/c", location.command, ...args];
  }
  return [location.command, ...args];
}

// --- Command output parsers ------------------------------------------------------

function isPrintable(char: string): boolean {
  const code = char.codePointAt(0);
  if (code === undefined) return false;
  if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return false;
  return true;
}

export function sanitize_line(text: string | null | undefined, limit = MAX_TEXT): string | null {
  /** First line that can be a version: no ANSI escapes, no URL-like token, at least one digit. */
  const cleaned = (text || "").replace(ANSI, "");
  for (const rawLine of splitLines(cleaned)) {
    if (URL_RE.test(rawLine)) continue;
    let printable = "";
    for (const char of rawLine) {
      if (isPrintable(char)) printable += char;
    }
    const collapsed = printable.trim().split(/\s+/).filter(Boolean).join(" ");
    if (collapsed && /\d/.test(collapsed)) {
      return collapsed.slice(0, limit);
    }
  }
  return null;
}

export function parse_help_subcommands(
  text: string | null | undefined,
  program: string | null = null,
  limit = MAX_ITEMS,
): string[] {
  /** List command names under a `Commands:` or `Subcommands:` heading, matched case-insensitively (clap, commander and yargs layouts). */
  const names = new Set<string>();
  let inCommands = false;
  const cleaned = (text || "").replace(ANSI, "");
  for (const line of splitLines(cleaned)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      const heading = line.trim().replace(/:+$/, "").toLowerCase();
      inCommands = heading === "commands" || heading === "subcommands";
      continue;
    }
    if (!inCommands || line.length - line.trimStart().length !== 2) continue;
    const words = line.trim().split(/\s+/);
    if (words.length < 2) continue;
    let name = program && words[0] === program ? words[1] : words[0];
    name = name.split("|")[0].split(",")[0];
    if (NAME_RE.test(name)) {
      names.add(name);
    }
  }
  return Array.from(names).sort().slice(0, limit);
}

export function parse_help_flags(text: string | null | undefined): string[] {
  const cleaned = (text || "").replace(ANSI, "");
  const matches = cleaned.match(FLAG_RE) ?? [];
  return Array.from(new Set(matches)).sort();
}

export function flags_sample(text: string | null | undefined, watched: readonly string[]): string[] {
  /** Watched long flags that the help text still advertises. */
  const watchedSet = new Set(watched);
  return parse_help_flags(text).filter((flag) => watchedSet.has(flag));
}

export function parse_opencode_models(
  text: string | null | undefined,
  limit = MAX_ITEMS,
): { models_count: number; models: string[]; providers: string[] } {
  /** Collect `provider/model` ids from `opencode models` output. */
  const ids = new Set<string>();
  const cleaned = (text || "").replace(ANSI, "");
  for (const token of cleaned.split(/\s+/)) {
    if (token && MODEL_ID.test(token) && token.includes("/")) {
      ids.add(token);
    }
  }
  const ordered = Array.from(ids).sort();
  const providers = Array.from(new Set(ordered.map((token) => token.slice(0, token.indexOf("/"))))).sort();
  return { models_count: ordered.length, models: ordered.slice(0, limit), providers };
}

function rawDecodeJsonAt(text: string, start: number): { ok: true; value: unknown } | { ok: false } {
  const open = text[start];
  if (open !== "{" && open !== "[") return { ok: false };
  const stack: string[] = [open === "{" ? "}" : "]"];
  let inString = false;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      stack.push("}");
    } else if (ch === "[") {
      stack.push("]");
    } else if (ch === "}" || ch === "]") {
      if (stack.length === 0 || stack[stack.length - 1] !== ch) {
        return { ok: false };
      }
      stack.pop();
      if (stack.length === 0) {
        try {
          return { ok: true, value: JSON.parse(text.slice(start, i + 1)) };
        } catch {
          return { ok: false };
        }
      }
    }
  }
  return { ok: false };
}

function findJson(text: string | null | undefined): unknown {
  const cleaned = (text || "").replace(ANSI, "");
  for (let index = 0; index < cleaned.length; index++) {
    const ch = cleaned[index];
    if (ch === "{" || ch === "[") {
      const parsed = rawDecodeJsonAt(cleaned, index);
      if (parsed.ok) return parsed.value;
    }
  }
  return null;
}

function slugRows(value: unknown): Record<string, unknown>[] | null {
  /** Find the first list that carries at least one `{"slug": ...}` row. */
  if (Array.isArray(value)) {
    if (value.some((item) => isPlainObject(item) && "slug" in item)) {
      return value.filter((item): item is Record<string, unknown> => isPlainObject(item));
    }
    for (const item of value) {
      const found = slugRows(item);
      if (found !== null) return found;
    }
  } else if (isPlainObject(value)) {
    for (const item of Object.values(value)) {
      const found = slugRows(item);
      if (found !== null) return found;
    }
  }
  return null;
}

function extractLevel(value: unknown): string | null {
  let candidate: unknown = value;
  if (isPlainObject(value)) {
    candidate = null;
    for (const key of ["effort", "level", "value", "slug", "name"]) {
      if (typeof value[key] === "string") {
        candidate = value[key];
        break;
      }
    }
  }
  return typeof candidate === "string" && LEVEL.test(candidate) ? candidate : null;
}

export function parse_codex_models(
  text: string | null | undefined,
  limit = MAX_ITEMS,
): { models_count: number; models: { slug: string; supported_reasoning_levels: string[] }[] } {
  /** Keep only `slug` and `supported_reasoning_levels` from `codex debug models` output. */
  const entries = new Map<string, { slug: string; supported_reasoning_levels: string[] }>();
  const rows = slugRows(findJson(text));
  if (rows !== null) {
    for (const row of rows) {
      const slug = row.slug;
      if (typeof slug !== "string" || !MODEL_ID.test(slug)) continue;
      const items = Array.isArray(row.supported_reasoning_levels)
        ? row.supported_reasoning_levels
        : [];
      const levels: string[] = [];
      for (const item of items) {
        const level = extractLevel(item);
        if (level && !levels.includes(level)) {
          levels.push(level);
        }
      }
      entries.set(slug, { slug, supported_reasoning_levels: levels.slice(0, MAX_LEVELS) });
    }
  } else {
    const cleaned = (text || "").replace(ANSI, "");
    for (const line of splitLines(cleaned)) {
      const words = line
        .trim()
        .split(/[\s,|]+/)
        .filter(Boolean);
      if (
        words.length < 2 ||
        words[0] === "slug" ||
        words[0].endsWith(":") ||
        !MODEL_ID.test(words[0])
      ) {
        continue;
      }
      const levels = words.slice(1).filter((word) => KNOWN_LEVELS.has(word));
      entries.set(words[0], {
        slug: words[0],
        supported_reasoning_levels: levels.slice(0, MAX_LEVELS),
      });
    }
  }
  const ordered = Array.from(entries.keys())
    .sort()
    .slice(0, limit)
    .map((slug) => entries.get(slug)!);
  return { models_count: entries.size, models: ordered };
}

// --- Probing ---------------------------------------------------------------------

export function run_command(argv: readonly string[], timeoutSeconds: number): Promise<CommandResult> {
  /** Run one read-only command with no stdin, a hard timeout and a bounded pipe drain. */
  return new Promise((resolve) => {
    if (argv.length === 0) {
      resolve(new CommandResult(null, "", ""));
      return;
    }
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch {
      resolve(new CommandResult(null, "", ""));
      return;
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timedOut = false;
    let settled = false;
    let exitCode: number | null = null;
    let drainTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (code: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (drainTimer !== null) clearTimeout(drainTimer);
      resolve(
        new CommandResult(
          timedOut ? null : code,
          decode(Buffer.concat(stdoutChunks)),
          decode(Buffer.concat(stderrChunks)),
          timedOut,
        ),
      );
    };

    child.stdout?.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

    child.on("error", () => {
      finish(null);
    });

    child.on("exit", (code) => {
      exitCode = code;
      // Bounded pipe drain in case a descendant holds stdout/stderr open.
      if (!settled && drainTimer === null) {
        drainTimer = setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          finish(exitCode);
        }, Math.max(10, Math.round(PIPE_DRAIN_SECONDS * 1000)));
      }
    });

    child.on("close", (code) => {
      finish(code ?? exitCode);
    });

    const timeoutMs = Math.max(1, Math.round(timeoutSeconds * 1000));
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGKILL");
      } catch {
        try {
          child.kill();
        } catch {
          // Process may have already exited.
        }
      }
      if (drainTimer === null) {
        drainTimer = setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          finish(null);
        }, Math.max(10, Math.round(PIPE_DRAIN_SECONDS * 1000)));
      }
    }, timeoutMs);
  });
}

export function _base(location: HostLocation | null, source: string): Record<string, unknown> {
  const installed = location !== null;
  return {
    installed,
    command_name: installed ? location.command_name : null,
    version: null,
    subcommands: [],
    flags_sample: [],
    models: {
      catalog_source: source,
      status: installed ? "not-probed" : "unavailable",
      models_count: null,
    },
    probe_errors: installed ? [] : ["not-installed"],
  };
}

export type RunFn = (
  argv: string[],
  timeout: number | null,
) => CommandResult | Promise<CommandResult>;

export async function run_calls(
  name: HostName,
  location: HostLocation,
  run: RunFn,
  timeout: number,
  shell: string,
): Promise<Record<string, CommandResult>> {
  /** Run one host's read-only calls in order; results keyed by call label. */
  const calls: Record<string, CommandResult> = {};
  for (const [label, args, kind] of CALLS[name]) {
    calls[label] = await run(build_argv(location, args, shell), kind === "quick" ? timeout : null);
  }
  return calls;
}

export async function probe_host(
  name: HostName,
  location: HostLocation | null,
  run: RunFn,
  timeout: number,
  shell: string,
): Promise<Record<string, unknown>> {
  const result = _base(location, CATALOG_SOURCE[name]);
  if (location === null) return result;
  const calls = await run_calls(name, location, run, timeout, shell);
  const helpText = FLAG_SOURCES[name].map((label) => calls[label].text).join("\n");
  result.version = sanitize_line(calls["--version"].text);
  result.subcommands = parse_help_subcommands(calls["--help"].text, location.program);
  result.flags_sample = flags_sample(helpText, WATCHED_FLAGS[name]);
  const catalogLabel = CATALOG_CALL[name];
  if (catalogLabel) {
    const catalog = calls[catalogLabel];
    const status = catalog.status;
    let parsed: { models_count: number | null; models: unknown[]; providers?: string[] } = {
      models_count: null,
      models: [],
    };
    if (status === "ok") {
      parsed =
        name === "opencode"
          ? parse_opencode_models(catalog.stdout)
          : parse_codex_models(catalog.stdout);
    }
    const modelsOut: Record<string, unknown> = {
      catalog_source: CATALOG_SOURCE[name],
      status,
      models_count: parsed.models_count,
      models: parsed.models,
    };
    if (parsed.providers !== undefined) {
      modelsOut.providers = parsed.providers;
    }
    result.models = modelsOut;
  }
  result.probe_errors = Object.entries(calls)
    .filter(([, call]) => call.status !== "ok")
    .map(([label, call]) => `${label}:${call.status}`);
  return result;
}

export interface ProbeAllOptions {
  run?: RunFn;
  locate?: (name: HostName) => HostLocation | null | undefined;
  timeout?: number;
  budget?: number;
  config_paths?: readonly string[] | null;
  clock?: () => number;
  probeHost?: typeof probe_host;
  getDefaultConfigPaths?: () => string[];
  getWindowsHomes?: () => string[];
  isWsl?: () => boolean;
  platform?: string;
}

export async function probe_all(opts: ProbeAllOptions = {}): Promise<Record<string, unknown>> {
  /** Probe every host in parallel under one wall-clock budget and return the snapshot. */
  const started = performance.now();
  const run = opts.run ?? ((argv, limit) => run_command(argv, limit ?? 8.0));
  const locate = opts.locate ?? ((name: HostName) => find_host(name));
  const timeout = opts.timeout ?? 2.5;
  const budget = opts.budget ?? 8.0;
  const clock = opts.clock ?? (() => performance.now() / 1000);
  const probeHostFn = opts.probeHost ?? probe_host;
  const getDefaultConfigPaths = opts.getDefaultConfigPaths ?? (() => default_config_paths());
  const getWindowsHomes = opts.getWindowsHomes ?? (() => windows_homes());
  const checkWsl = opts.isWsl ?? (() => is_wsl());
  const platform = opts.platform ?? process.platform;

  const deadline = clock() + budget;
  const shell = cmd_exe(getWindowsHomes());

  const bounded: RunFn = async (argv, limit) => {
    let remaining = deadline - clock();
    if (limit !== null) {
      remaining = Math.min(limit, remaining);
    }
    if (remaining <= 0) {
      return new CommandResult(null, "", "", true);
    }
    try {
      return await run(argv, remaining);
    } catch (exc) {
      if (exc instanceof CommandTimeoutError) {
        return new CommandResult(null, decode(exc.stdout), decode(exc.stderr), true);
      }
      return new CommandResult(null, "", "");
    }
  };

  const locations: Record<HostName, HostLocation | null> = {
    opencode: locate("opencode") ?? null,
    codex: locate("codex") ?? null,
    claude: locate("claude") ?? null,
  };

  const guarded = async (name: HostName): Promise<Record<string, unknown>> => {
    try {
      return await probeHostFn(name, locations[name], bounded, timeout, shell);
    } catch {
      return { ..._base(locations[name], CATALOG_SOURCE[name]), probe_errors: ["probe-failed"] };
    }
  };

  const results = await Promise.all(HOSTS.map((name) => guarded(name)));
  const hosts: Record<string, Record<string, unknown>> = {};
  HOSTS.forEach((name, idx) => {
    hosts[name] = results[idx];
  });

  const given = opts.config_paths ? [...opts.config_paths] : [];
  const config = inspect_opencode_configs(given.length > 0 ? given : getDefaultConfigPaths());
  config.source = given.length > 0 ? "argument" : "default";

  return {
    schema_version: SCHEMA_VERSION,
    platform,
    is_wsl: checkWsl(),
    hosts,
    opencode_config: config,
    elapsed_ms: Math.round(performance.now() - started),
  };
}

interface ParsedCliArgs {
  timeout: number;
  budget: number;
  opencodeConfig: string[] | null;
  help: boolean;
}

function parseFloatArg(flag: string, raw: string): number {
  const num = Number(raw);
  if (!raw.trim() || !Number.isFinite(num)) {
    throw new Error(`invalid float value for ${flag}: ${raw}`);
  }
  return num;
}

function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  let timeout = 2.5;
  let budget = 8.0;
  const opencodeConfig: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      return { timeout, budget, opencodeConfig: null, help: true };
    }
    if (arg === "--timeout") {
      if (i + 1 >= argv.length) throw new Error("--timeout requires a value");
      timeout = parseFloatArg("--timeout", argv[++i]);
    } else if (arg.startsWith("--timeout=")) {
      timeout = parseFloatArg("--timeout", arg.slice("--timeout=".length));
    } else if (arg === "--budget") {
      if (i + 1 >= argv.length) throw new Error("--budget requires a value");
      budget = parseFloatArg("--budget", argv[++i]);
    } else if (arg.startsWith("--budget=")) {
      budget = parseFloatArg("--budget", arg.slice("--budget=".length));
    } else if (arg === "--opencode-config") {
      if (i + 1 >= argv.length) throw new Error("--opencode-config requires a value");
      opencodeConfig.push(argv[++i]);
    } else if (arg.startsWith("--opencode-config=")) {
      opencodeConfig.push(arg.slice("--opencode-config=".length));
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }
  return {
    timeout,
    budget,
    opencodeConfig: opencodeConfig.length > 0 ? opencodeConfig : null,
    help: false,
  };
}

export interface MainOptions {
  probeAll?: (opts: ProbeAllOptions) => Promise<Record<string, unknown>>;
  run?: RunFn;
  locate?: (name: HostName) => HostLocation | null | undefined;
}

export async function main(
  argv: readonly string[] = process.argv.slice(2),
  stream: { write(chunk: string): unknown } = process.stdout,
  opts: MainOptions = {},
): Promise<number> {
  let parsed: ParsedCliArgs;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n`);
    return 2;
  }
  if (parsed.help) {
    stream.write(
      "Usage: node probe_hosts.ts [--timeout 2.5] [--budget 8] [--opencode-config PATH ...]\n",
    );
    return 0;
  }
  const probeAllFn = opts.probeAll ?? probe_all;
  let snapshot: Record<string, unknown>;
  try {
    snapshot = await probeAllFn({
      timeout: parsed.timeout,
      budget: parsed.budget,
      config_paths: parsed.opencodeConfig,
      run: opts.run,
      locate: opts.locate,
    });
  } catch {
    snapshot = {
      schema_version: SCHEMA_VERSION,
      platform: process.platform,
      is_wsl: is_wsl(),
      error: "probe-failed",
      hosts: {},
      opencode_config: empty_config("unavailable"),
      elapsed_ms: null,
    };
  }
  stream.write(`${toAsciiJson(snapshot)}\n`);
  return 0;
}

function normCase(filePath: string): string {
  return process.platform === "win32" ? filePath.replace(/\//g, "\\").toLowerCase() : filePath;
}

const isMain =
  process.argv[1] !== undefined &&
  normCase(path.resolve(process.argv[1])) === normCase(fileURLToPath(import.meta.url));

if (isMain) {
  main().then((code) => {
    process.exitCode = code;
  });
}
