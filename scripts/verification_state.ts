#!/usr/bin/env node
/**
 * Project-local Shipwright verification state, check execution, and H4 validation.
 *
 * This is the one canonical implementation used by every host adapter. It uses
 * only Node.js built-ins. State and evidence live under the target project's
 * `.shipwright/` directory and are never part of the version snapshot they
 * describe.
 */

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as agentTrace from "./agent_trace.ts";

export const SCHEMA = 1;
export const LIFECYCLE_VERSION = 1;
export const SCOPE_FILE_LIMIT = 5000;
export const SCOPE_BYTE_LIMIT = 64 * 1024 * 1024;
export const SCOPE_FILE_BYTE_LIMIT = 16 * 1024 * 1024;
export const TURN_PURPOSES = ["answer", "plan", "review", "edit", "verify"] as const;

const HELD_LOCKS = new Set<string>();
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const CHECK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const ASSET_CLASSES = [
  "agents",
  "review",
  "reliability",
  "verify",
  "features",
  "harness",
  "tests",
  "regressions",
  "runtime",
  "dependencies",
] as const;

export const ASSET_STATUSES = ["updated", "unchanged", "pending", "blocked"] as const;
const TEST_DIRECTORIES = new Set(["tests", "test", "spec", "specs", "e2e", "__tests__"]);
const VERIFY_DIRECTORIES = ["skills", ".opencode/skills", ".claude/skills", ".agents/skills"] as const;
const DEPENDENCY_FILES = [
  ".gitignore",
  ".shipwright/.gitignore",
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "pyproject.toml",
  "requirements.txt",
  "requirements-dev.txt",
  "uv.lock",
  "poetry.lock",
  "Pipfile.lock",
  "Cargo.toml",
  "Cargo.lock",
  "go.mod",
  "go.sum",
  "Gemfile",
  "Gemfile.lock",
  "composer.json",
  "composer.lock",
] as const;
const DEPENDENCY_FILE_SET = new Set<string>(DEPENDENCY_FILES);

export const CHECK_KINDS = [
  "unit",
  "e2e",
  "property",
  "differential",
  "static",
  "manual",
  "other",
] as const;

export const CHECK_CLASSES = [
  "passed",
  "expected_failure",
  "unexpected_success",
  "product_failure",
  "environment",
  "tool",
  "unknown",
  "no_tests",
  "insufficient_tests",
] as const;

const EXCLUDED_PARTS = new Set([
  ".git",
  "node_modules",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
]);

const EXCLUDED_PREFIXES = [
  ".shipwright/state",
  ".shipwright/evidence",
  ".shipwright/runtime",
  ".shipwright/cache",
] as const;

const EXCLUDED_PATHS = new Set([".shipwright/.gitignore"]);

const ZERO_TESTS_RE =
  /\b(?:ran|collected|running)\s+0\s+tests?\b|\b0\s+tests?\s+(?:passed|run|collected|found)\b|\bno\s+tests?\s+(?:ran|found|collected|to\s+run)\b|\btests?:\s*0\b|\b0\s+passing\b/i;

const ENV_SIGNALS = [
  "connection refused",
  "econnrefused",
  "could not resolve host",
  "network is unreachable",
  "temporary failure in name resolution",
  "permission denied",
  "access is denied",
  "no space left",
  "disk quota exceeded",
  "out of memory",
  "docker daemon is not running",
  "cannot connect to the docker daemon",
  "timed out",
] as const;

const TOOL_SIGNALS = [
  "command not found",
  "is not recognized as an internal or external command",
  "no such file or directory",
  "cannot find module",
  "module not found",
  "modulenotfounderror",
  "python was not found",
  "python3: not found",
  "is not installed",
  "make: ***",
  "error: could not find",
] as const;

const LINK_RE = /\[[^\]]*\]\(([^)]+)\)/g;
const INLINE_REF_RE = /`((?:\.\.?\/)[^`\s<>*{}$]+)`/g;
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;

export class VerificationError extends Error {
  maintenance?: Record<string, any>;

  constructor(message: string) {
    super(message);
    this.name = "VerificationError";
  }
}

export function trace_event(
  root: string,
  event: string,
  fields?: Record<string, unknown>,
): unknown {
  try {
    const rest: Record<string, unknown> = { ...(fields ?? {}) };
    const existingMeta =
      rest.metadata && typeof rest.metadata === "object" && !Array.isArray(rest.metadata)
        ? { ...(rest.metadata as Record<string, unknown>) }
        : {};
    delete rest.metadata;
    for (const key of Object.keys(rest)) {
      if (agentTrace.METADATA_FIELDS.has(key)) {
        existingMeta[key] = rest[key];
        delete rest[key];
      }
    }
    if (Object.keys(existingMeta).length > 0) {
      rest.metadata = existingMeta;
    }
    return agentTrace.emit(root, event, rest);
  } catch {
    return null;
  }
}

function sleepMs(ms: number): void {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const keysA = Object.keys(a as Record<string, unknown>);
    const keysB = Object.keys(b as Record<string, unknown>);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) {
        out[key] = sortKeysDeep(value[key]);
      }
    }
    return out;
  }
  return value;
}

function canonicalJson(value: unknown, indent?: number): string {
  return JSON.stringify(sortKeysDeep(value), null, indent);
}

function utcnow(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function sha_text(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function sha_file(filePath: string): string {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY);
  const chunk = Buffer.alloc(1024 * 1024);
  try {
    while (true) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read <= 0) break;
      hash.update(chunk.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

export function task_slug(task: string): string {
  const raw = String(task ?? "").trim();
  if (!TASK_ID_RE.test(raw)) {
    throw new VerificationError(
      "task id must start with a letter or digit and contain only letters, digits, '.', '_' or '-'",
    );
  }
  if (raw.length <= 80) {
    return raw;
  }
  return raw.slice(0, 70) + "-" + sha_text(raw).slice(0, 10);
}

function expandHome(value: string): string {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function resolveMaybe(target: string): string {
  const abs = path.resolve(expandHome(target));
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function project_root(value: string): string {
  const root = resolveMaybe(value || ".");
  let stat: fs.Stats | null = null;
  try {
    stat = fs.statSync(root);
  } catch {
    stat = null;
  }
  if (!stat || !stat.isDirectory()) {
    throw new VerificationError(`project directory does not exist: ${root}`);
  }
  return root;
}

function state_dir(root: string): string {
  return path.join(root, ".shipwright", "state");
}

function evidence_root(root: string): string {
  return path.join(root, ".shipwright", "evidence");
}

export function state_path(project: string, task: string): string {
  return path.join(state_dir(project), `${task_slug(task)}.json`);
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

function isSymlink(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}

function isWithin(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  if (rel === "") return true;
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
    return false;
  }
  return true;
}

function rel_posix(root: string, filePath: string): string {
  const resolvedRoot = resolveMaybe(root);
  const resolvedPath = resolveMaybe(filePath);
  if (!isWithin(resolvedRoot, resolvedPath)) {
    throw new VerificationError(`path escapes project: ${filePath}`);
  }
  const rel = path.relative(resolvedRoot, resolvedPath);
  return rel === "" ? "." : rel.split(path.sep).join("/");
}

function posixParts(rel: string): string[] {
  return rel.split("/").filter((part) => part.length > 0 && part !== ".");
}

function is_excluded(rel: string): boolean {
  const parts = posixParts(rel);
  if (parts.some((part) => EXCLUDED_PARTS.has(part))) {
    return true;
  }
  if (EXCLUDED_PATHS.has(rel)) {
    return true;
  }
  return EXCLUDED_PREFIXES.some(
    (prefix) => rel === prefix || rel.startsWith(prefix + "/"),
  );
}

function internal_runtime_path(value: string): boolean {
  const parts = posixParts(value);
  return (
    parts.includes(".git") ||
    EXCLUDED_PREFIXES.some(
      (prefix) => value === prefix || value.startsWith(prefix + "/"),
    )
  );
}

function safe_relative(value: string, allow_glob = false): string {
  let raw = String(value ?? "").trim().replaceAll("\\", "/");
  if (!raw) {
    throw new VerificationError("path is empty");
  }
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) {
    throw new VerificationError(`path must be project-relative: ${value}`);
  }
  const parts = raw.split("/").filter((p) => p.length > 0);
  if (parts.includes("..")) {
    throw new VerificationError(`path must not contain '..': ${value}`);
  }
  if (!allow_glob && /[*?[\]]/.test(raw)) {
    throw new VerificationError(`literal path must not contain wildcards: ${value}`);
  }
  while (raw.startsWith("./")) {
    raw = raw.slice(2);
  }
  return raw;
}

function safe_existing(root: string, value: string): string | null {
  let rel: string;
  try {
    rel = safe_relative(value);
  } catch {
    return null;
  }
  const resolvedRoot = resolveMaybe(root);
  const resolved = resolveMaybe(path.join(resolvedRoot, rel));
  if (!isWithin(resolvedRoot, resolved)) {
    return null;
  }
  return fs.existsSync(resolved) ? resolved : null;
}

function withStateLock<T>(targetPath: string, fn: () => T, timeout = 10.0): T {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const key = resolveMaybe(targetPath);
  if (HELD_LOCKS.has(key)) {
    return fn();
  }
  const lockPath = targetPath + ".lock";
  const deadline = performance.now() + timeout * 1000;
  let fd: number | null = null;
  while (performance.now() < deadline) {
    try {
      fd = fs.openSync(
        lockPath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
        0o600,
      );
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > 60_000) {
          fs.rmSync(lockPath, { force: true });
          continue;
        }
      } catch {
        // Ignore stat/unlink race.
      }
      sleepMs(20);
    }
  }
  if (fd === null) {
    throw new VerificationError(`could not acquire state lock: ${lockPath}`);
  }
  try {
    try {
      fs.writeSync(fd, String(process.pid), null, "ascii");
    } finally {
      fs.closeSync(fd);
    }
    HELD_LOCKS.add(key);
    return fn();
  } finally {
    HELD_LOCKS.delete(key);
    try {
      fs.rmSync(lockPath, { force: true });
    } catch {
      // Ignore cleanup race.
    }
  }
}

function read_json(filePath: string): Record<string, any> {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new VerificationError(`file not found: ${filePath}`);
    }
    throw new VerificationError(`could not read ${filePath}: ${(error as Error).message}`);
  }
  if (raw.startsWith("\uFEFF")) {
    raw = raw.slice(1);
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new VerificationError(`invalid JSON in ${filePath}: ${(error as Error).message}`);
  }
  if (!isPlainObject(data)) {
    throw new VerificationError(`expected a JSON object in ${filePath}`);
  }
  return data;
}

function write_json(filePath: string, data: Record<string, any>): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = filePath + ".tmp";
  fs.writeFileSync(tempPath, canonicalJson(data, 2) + "\n", "utf8");
  fs.renameSync(tempPath, filePath);
}

export function load_state(project: string, task: string): Record<string, any> {
  const root = resolveMaybe(project);
  const filePath = state_path(root, task);
  if (!isFile(filePath)) {
    throw new VerificationError(`task state does not exist: ${filePath}`);
  }
  return read_json(filePath);
}

function save_state(root: string, task: string, state: Record<string, any>): void {
  state.schema = SCHEMA;
  state.updated_utc = utcnow();
  const filePath = state_path(root, task);
  withStateLock(filePath, () => {
    write_json(filePath, state);
  });
}

function session_path(root: string, session: string): string {
  return path.join(state_dir(root), "sessions", `${task_slug(session)}.json`);
}

function new_lifecycle(): Record<string, any> {
  return {
    status: "active",
    reason: null,
    source_prompt_id: null,
    updated_at: utcnow(),
    generation: 0,
    history: [],
  };
}

function migration_ready(root: string, state: Record<string, any>): boolean {
  const migration = state.lifecycle_migration;
  if (!migration) return true;
  const manifest = path.join(state_dir(root), "migrations", `${task_slug(state.task)}.json`);
  const backup = safe_existing(root, migration.backup || "");
  return Boolean(
    isFile(manifest) &&
      read_json(manifest).status === "complete" &&
      backup !== null &&
      sha_file(backup) === migration.backup_sha256,
  );
}

function migrate_lifecycle(
  root: string,
  task: string,
  state: Record<string, any>,
): Record<string, any> {
  if (state.lifecycle_version === LIFECYCLE_VERSION && "lifecycle" in state) {
    const migration = state.lifecycle_migration;
    if (migration) {
      const backup = safe_existing(root, migration.backup || "");
      if (backup === null || sha_file(backup) !== migration.backup_sha256) {
        throw new VerificationError("lifecycle migration backup is missing or changed");
      }
      const manifest = path.join(state_dir(root), "migrations", `${task_slug(task)}.json`);
      if (!isFile(manifest) || read_json(manifest).status !== "complete") {
        write_json(manifest, { ...migration, status: "complete" });
      }
    }
    return state;
  }
  if (state.schema !== SCHEMA) {
    throw new VerificationError("state schema is not supported");
  }
  const backup = path.join(state_dir(root), "backups", `${task_slug(task)}.schema1.json`);
  const manifest = path.join(state_dir(root), "migrations", `${task_slug(task)}.json`);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  if (!fs.existsSync(backup)) {
    const data = fs.readFileSync(state_path(root, task));
    const fd = fs.openSync(
      backup,
      fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
      0o600,
    );
    try {
      fs.writeSync(fd, data);
    } finally {
      fs.closeSync(fd);
    }
  }
  const migration = {
    version: LIFECYCLE_VERSION,
    backup: rel_posix(root, backup),
    backup_sha256: sha_file(backup),
    status: "prepared",
  };
  write_json(manifest, migration);
  state.lifecycle_version = LIFECYCLE_VERSION;
  state.lifecycle = new_lifecycle();
  state.lifecycle_migration = { ...migration, status: "complete" };
  save_state(root, task, state);
  write_json(manifest, { ...migration, status: "complete" });
  return state;
}

// --- Glob helpers (zero external deps, deterministic across Node 22 & 24) ---

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fnmatchSegmentToRegexSource(pattern: string): string {
  let out = "";
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "*") {
      out += "[^/]*";
      i += 1;
    } else if (ch === "?") {
      out += "[^/]";
      i += 1;
    } else if (ch === "[") {
      let j = i + 1;
      if (j < pattern.length && (pattern[j] === "!" || pattern[j] === "^")) {
        j += 1;
      }
      if (j < pattern.length && pattern[j] === "]") {
        j += 1;
      }
      while (j < pattern.length && pattern[j] !== "]") {
        j += 1;
      }
      if (j >= pattern.length) {
        out += "\\[";
        i += 1;
      } else {
        let stuff = pattern.slice(i + 1, j);
        if (stuff.startsWith("!")) {
          stuff = "^" + stuff.slice(1);
        }
        stuff = stuff.replaceAll("\\", "\\\\");
        out += `[${stuff}]`;
        i = j + 1;
      }
    } else {
      out += escapeRegexChar(ch);
      i += 1;
    }
  }
  return out;
}

function fnmatchCase(name: string, pattern: string): boolean {
  let out = "^";
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "*") {
      out += ".*";
      i += 1;
    } else if (ch === "?") {
      out += ".";
      i += 1;
    } else if (ch === "[") {
      let j = i + 1;
      if (j < pattern.length && (pattern[j] === "!" || pattern[j] === "^")) {
        j += 1;
      }
      if (j < pattern.length && pattern[j] === "]") {
        j += 1;
      }
      while (j < pattern.length && pattern[j] !== "]") {
        j += 1;
      }
      if (j >= pattern.length) {
        out += "\\[";
        i += 1;
      } else {
        let stuff = pattern.slice(i + 1, j);
        if (stuff.startsWith("!")) {
          stuff = "^" + stuff.slice(1);
        }
        stuff = stuff.replaceAll("\\", "\\\\");
        out += `[${stuff}]`;
        i = j + 1;
      }
    } else {
      out += escapeRegexChar(ch);
      i += 1;
    }
  }
  out += "$";
  return new RegExp(out, "s").test(name);
}

function globToRegex(pattern: string): RegExp {
  const clean = pattern.replaceAll("\\", "/").replace(/\/+$/, "");
  const segments = clean.split("/").filter((s) => s.length > 0 && s !== ".");
  let src = "^";
  for (let idx = 0; idx < segments.length; idx += 1) {
    const seg = segments[idx];
    const isLast = idx === segments.length - 1;
    if (seg === "**") {
      if (isLast) {
        src += idx === 0 ? ".*" : "(?:/.*)?";
      } else {
        src += idx === 0 ? "(?:.*/)?" : "/(?:.*/)?";
      }
    } else {
      if (idx > 0 && segments[idx - 1] !== "**") {
        src += "/";
      }
      src += fnmatchSegmentToRegexSource(seg);
    }
  }
  src += "$";
  return new RegExp(src);
}

function expandGlob(root: string, pattern: string): string[] {
  const clean = pattern.replaceAll("\\", "/").replace(/^\.\//, "");
  if (!/[*?[\]]/.test(clean)) {
    const candidate = path.join(root, clean);
    return fs.existsSync(candidate) || isSymlink(candidate) ? [candidate] : [];
  }
  const segments = clean.split("/").filter((s) => s.length > 0 && s !== ".");
  const literalPrefix: string[] = [];
  for (const seg of segments) {
    if (seg === "**" || /[*?[\]]/.test(seg)) break;
    literalPrefix.push(seg);
  }
  const startDir = literalPrefix.length > 0 ? path.join(root, ...literalPrefix) : root;
  if (!isDir(startDir) || isSymlink(startDir)) {
    return [];
  }
  const regex = globToRegex(clean);
  const matches: string[] = [];
  const skipGit = !clean.split("/").includes(".git");

  function walk(dir: string, relPrefix: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (skipGit && entry.name === ".git") continue;
      const full = path.join(dir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (regex.test(rel)) {
        matches.push(full);
      }
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        walk(full, rel);
      }
    }
  }

  const initialRel = literalPrefix.join("/");
  if (initialRel && regex.test(initialRel)) {
    matches.push(startDir);
  }
  walk(startDir, initialRel);
  return matches.sort();
}

function walkFiles(dir: string, includeSymlinks = false): string[] {
  const out: string[] = [];
  function visit(current: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) {
        if (includeSymlinks) out.push(full);
        continue;
      }
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
  }
  visit(dir);
  return out;
}

function hasSymlinkAncestor(root: string, target: string): boolean {
  let current = path.dirname(target);
  const resolvedRoot = resolveMaybe(root);
  while (current !== resolvedRoot && isWithin(resolvedRoot, current)) {
    if (isSymlink(current)) return true;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return false;
}

function git(root: string, ...args: string[]): string | null {
  try {
    const done = spawnSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      timeout: 15_000,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    });
    if (done.error || done.status !== 0) {
      return null;
    }
    return done.stdout ?? "";
  } catch {
    return null;
  }
}

function scope_snapshot(
  root: string,
  assets_only = false,
  required: string[] | null = null,
): Record<string, any> {
  const files: Record<string, Record<string, any>> = {};
  const errors: string[] = [];
  let truncated = false;
  let total = 0;
  const excludedDirs = new Set([...EXCLUDED_PARTS, ".cache", "cache", ".venv", "venv"]);
  const paths = new Set<string>();
  const trackedPaths = new Set<string>();
  const insideGit = git(root, "rev-parse", "--is-inside-work-tree");
  const mode =
    insideGit && insideGit.trim() === "true"
      ? "git_candidate_files"
      : "bounded_project_files";

  if (mode === "git_candidate_files") {
    const listed = git(root, "ls-files", "-z", "--cached");
    const untracked =
      listed !== null
        ? git(root, "ls-files", "-z", "--others", "--exclude-standard")
        : null;
    if (listed === null || untracked === null) {
      errors.push("git_candidate_enumeration_failed");
    } else {
      for (const item of listed.split("\0")) {
        if (item) {
          trackedPaths.add(item);
          paths.add(item);
        }
      }
      for (const item of untracked.split("\0")) {
        if (item) paths.add(item);
      }
    }
  } else {
    if (fs.existsSync(path.join(root, ".git"))) {
      errors.push("git_candidate_enumeration_failed");
    }
    function walkBounded(dir: string, relBase: string): void {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (error) {
        errors.push(String((error as NodeJS.ErrnoException).path || "scan_error"));
        return;
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const entry of entries) {
        const child = path.join(dir, entry.name);
        const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
        if (entry.isDirectory() && !entry.isSymbolicLink()) {
          if (excludedDirs.has(entry.name) || is_excluded(rel)) {
            continue;
          }
          walkBounded(child, rel);
        } else if (entry.isSymbolicLink()) {
          // Check if symlink points to a directory
          let targetIsDir = false;
          try {
            targetIsDir = fs.statSync(child).isDirectory();
          } catch {
            targetIsDir = false;
          }
          if (targetIsDir) {
            if (!excludedDirs.has(entry.name) && !is_excluded(rel)) {
              errors.push("symlink_directory_not_followed:" + rel);
            }
          } else {
            paths.add(rel);
          }
        } else {
          paths.add(rel);
        }
      }
    }
    walkBounded(root, "");
  }

  const forcedPaths = new Set<string>();
  const requiredList = [
    ...(required ?? []),
    ...(assets_only ? known_asset_paths(root) : []),
  ];
  for (const pattern of requiredList) {
    const rel = safe_relative(pattern, true);
    if (internal_runtime_path(rel)) {
      errors.push("verification_runtime_input:" + rel);
      continue;
    }
    const force = is_excluded(rel);
    const matches = /[*?[\]]/.test(rel)
      ? expandGlob(root, rel)
      : [path.join(root, rel)];
    for (const match of matches) {
      let matched: string[];
      if (isDir(match) && !isSymlink(match)) {
        matched = walkFiles(match, true).map((p) =>
          path.relative(root, p).split(path.sep).join("/"),
        );
      } else {
        matched = [path.relative(root, match).split(path.sep).join("/")];
      }
      for (const item of matched) {
        paths.add(item);
        if (force) forcedPaths.add(item);
      }
    }
  }

  for (const rel of [...paths].sort()) {
    if (assets_only && asset_classes_for_path(rel).length === 0) {
      continue;
    }
    if (
      (internal_runtime_path(rel) ||
        (is_excluded(rel) && !forcedPaths.has(rel) && !trackedPaths.has(rel))) &&
      !(assets_only && rel === ".shipwright/.gitignore")
    ) {
      continue;
    }
    if (Object.keys(files).length >= SCOPE_FILE_LIMIT) {
      truncated = true;
      break;
    }
    const fullPath = path.join(root, rel);
    try {
      if (isSymlink(fullPath) || hasSymlinkAncestor(root, fullPath)) {
        files[rel] = { symlink: true };
        errors.push("symlink_not_followed:" + rel);
        continue;
      }
      if (!fs.existsSync(fullPath)) {
        files[rel] = { deleted: true };
        continue;
      }
      const stat = fs.statSync(fullPath);
      const size = stat.size;
      if (size > SCOPE_FILE_BYTE_LIMIT || total + size > SCOPE_BYTE_LIMIT) {
        files[rel] = { size, unhashed: true };
        truncated = true;
        continue;
      }
      files[rel] = { size, sha256: sha_file(fullPath) };
      total += size;
    } catch {
      files[rel] = { unreadable: true };
      errors.push("unreadable:" + rel);
    }
  }

  return {
    files,
    captured_utc: utcnow(),
    coverage: {
      mode,
      complete: !truncated && errors.length === 0,
      truncated,
      errors,
      scanned_files: Object.keys(files).length,
      scanned_bytes: total,
      file_limit: SCOPE_FILE_LIMIT,
      byte_limit: SCOPE_BYTE_LIMIT,
      excluded_directories: [...excludedDirs].sort(),
      limitations: [
        "external effects and files changed then restored are not observed",
      ],
    },
  };
}

function start_turn(
  root: string,
  session: string,
  turn: string | null = null,
  source_id: string | null = null,
  origin = "user",
): Record<string, any> {
  task_slug(session);
  if (origin !== "user" && origin !== "hook") {
    throw new VerificationError("turn origin must be user or hook");
  }
  ensure_runtime_ignore(root);
  const turnId = task_slug(
    turn || source_id || "turn-" + crypto.randomUUID().replaceAll("-", ""),
  );
  const srcId = task_slug(source_id || turnId);
  const sPath = session_path(root, session);
  return withStateLock(sPath, () => {
    const state: Record<string, any> = isFile(sPath)
      ? read_json(sPath)
      : {
          schema: 1,
          session,
          sources: {},
          turn_events: {},
          work_item_ids: [],
          legacy_work_item_ids: [],
          created_utc: utcnow(),
        };
    state.turn_events ??= {};
    state.sources ??= {};
    const events = state.turn_events;
    const sources = state.sources;
    if (turnId in events || srcId in sources) {
      const known = events[turnId];
      if (!known || known.source_prompt_id !== srcId) {
        throw new VerificationError(
          "turn/source event conflicts with an existing event",
        );
      }
      if (sources[srcId].origin !== origin) {
        throw new VerificationError("turn source origin cannot be changed");
      }
      return {
        ok: true,
        session,
        turn: turnId,
        source_id: srcId,
        deduplicated: true,
        stale: (state.current_turn ?? {}).id !== turnId,
        current_turn: state.current_turn,
        legacy_work_item_ids: state.legacy_work_item_ids ?? [],
      };
    }
    const legacy = state_path(root, session);
    if (
      isFile(legacy) &&
      !(state.legacy_work_item_ids ?? []).includes(session)
    ) {
      withStateLock(legacy, () => {
        migrate_lifecycle(root, session, load_state(root, session));
      });
      state.legacy_work_item_ids ??= [];
      state.legacy_work_item_ids.push(session);
      if (!state.work_item_ids.includes(session)) {
        state.work_item_ids.push(session);
      }
    }
    const current = {
      id: turnId,
      purpose: null,
      registration: "pending",
      work_item_ids: [],
      source_prompt_id: srcId,
      paths: [],
      baseline: null,
      started_at: utcnow(),
    };
    sources[srcId] = {
      id: srcId,
      origin,
      session,
      turn: turnId,
      recorded_at: utcnow(),
    };
    events[turnId] = {
      source_prompt_id: srcId,
      started_at: current.started_at,
    };
    state.current_turn = current;
    state.updated_at = utcnow();
    write_json(sPath, state);
    return {
      ok: true,
      session,
      turn: turnId,
      source_id: srcId,
      current_turn: current,
      legacy_work_item_ids: state.legacy_work_item_ids,
    };
  });
}

function register_turn(
  root: string,
  session: string,
  turn: string,
  purpose: string,
  work_items: string[],
  paths: string[] | null = null,
): Record<string, any> {
  if (!(TURN_PURPOSES as readonly string[]).includes(purpose)) {
    throw new VerificationError("unknown turn purpose");
  }
  const uniqueItems = [...new Set(work_items.map((item) => task_slug(item)))];
  if ((purpose === "edit" || purpose === "verify") && uniqueItems.length === 0) {
    throw new VerificationError(
      "edit/verify requires at least one explicit work item",
    );
  }
  const rawPaths =
    paths !== null ? paths : purpose === "plan" ? ["plans/"] : [];
  const declared = rawPaths.map((item) =>
    safe_relative(item).replace(/\/+$/, ""),
  );
  if (purpose !== "plan" && declared.length > 0) {
    throw new VerificationError("declared paths are supported for plan turns only");
  }
  if (declared.some((item) => is_excluded(item) || item === ".")) {
    throw new VerificationError("plan paths must identify project documents");
  }
  const sPath = session_path(root, session);
  return withStateLock(sPath, () => {
    if (!isFile(sPath)) {
      throw new VerificationError("scope_registration_required: no current turn");
    }
    const state = read_json(sPath);
    const current = state.current_turn ?? {};
    if (current.id !== turn) {
      throw new VerificationError(
        "stale_turn: registration must match the current turn",
      );
    }
    if (current.registration === "registered") {
      if (
        current.purpose === purpose &&
        deepEqual(current.work_item_ids, uniqueItems) &&
        deepEqual(current.paths, declared)
      ) {
        return {
          ok: true,
          session,
          turn,
          deduplicated: true,
          current_turn: current,
        };
      }
      throw new VerificationError(
        "turn is already registered; start a new turn to change scope",
      );
    }
    if (
      (purpose === "edit" || purpose === "verify" || purpose === "plan") &&
      (current.baseline === null || current.baseline === undefined)
    ) {
      current.baseline = scope_snapshot(root, false, known_asset_paths(root));
    }
    if (purpose === "edit" || purpose === "verify") {
      for (const task of uniqueItems) {
        if (isFile(state_path(root, task))) {
          const lifecycle = load_state(root, task).lifecycle ?? new_lifecycle();
          if (lifecycle.status !== "active") {
            throw new VerificationError(`explicit_resume_required:${task}`);
          }
        }
      }
      for (const task of uniqueItems) {
        withStateLock(state_path(root, task), () => {
          prepare(root, task, purpose);
          const item = load_state(root, task);
          if (item.lifecycle.status !== "active") {
            throw new VerificationError(`explicit_resume_required:${task}`);
          }
          item.scope = {
            session_id: session,
            turn_id: turn,
            generation: item.lifecycle.generation,
          };
          save_state(root, task, item);
        });
      }
    }
    current.purpose = purpose;
    current.registration = "registered";
    current.work_item_ids = uniqueItems;
    current.paths = declared;
    state.work_item_ids = [
      ...new Set([...(state.work_item_ids ?? []), ...uniqueItems]),
    ];
    state.updated_at = utcnow();
    write_json(sPath, state);
    return { ok: true, session, turn, current_turn: current };
  });
}

function read_session(root: string, session: string): Record<string, any> {
  const sPath = session_path(root, session);
  return isFile(sPath) ? read_json(sPath) : {};
}

function session_context(root: string, session: string): Record<string, any> {
  const state = read_session(root, session);
  if (Object.keys(state).length === 0) {
    return {
      ok: true,
      session,
      state: "none",
      current_turn: null,
      work_items: {},
    };
  }
  const current = state.current_turn ?? null;
  let metadata: Record<string, any> | null = null;
  if (current !== null) {
    metadata = {};
    for (const [k, v] of Object.entries(current)) {
      if (k !== "baseline") metadata[k] = v;
    }
  }
  const items: Record<string, any> = {};
  for (const task of (current ?? {}).work_item_ids ?? []) {
    const item = load_state(root, task);
    items[task] = {
      lifecycle: item.lifecycle,
      completion: item.completion,
    };
  }
  return {
    ok: true,
    session,
    state: "present",
    current_turn: metadata,
    legacy_work_item_ids: state.legacy_work_item_ids ?? [],
    work_items: items,
  };
}

export function session_status(
  project: string,
  sessionId: string,
): Record<string, any> {
  const root = resolveMaybe(project);
  const ctx = session_context(root, sessionId);
  const state = read_session(root, sessionId);
  ctx.current_turn = state.current_turn ?? null;
  ctx.sources = state.sources ?? {};
  const workItems: Record<string, any> = {};
  for (const task of state.work_item_ids ?? []) {
    workItems[task] = status(root, task);
  }
  ctx.work_items = workItems;
  return ctx;
}

function inspect_turn_changes(
  root: string,
  session: string,
  candidate: Record<string, any> | null = null,
): Record<string, any> {
  const state = read_session(root, session);
  const current = state.current_turn;
  if (!current) {
    return {
      changed_paths: [],
      disallowed_paths: [],
      coverage: { complete: false, limitations: ["no turn baseline"] },
    };
  }
  const baseline = current.baseline;
  if (
    baseline === null ||
    baseline === undefined ||
    !["edit", "verify", "plan"].includes(current.purpose)
  ) {
    return {
      changed_paths: [],
      disallowed_paths: [],
      coverage: {
        complete: true,
        mode: "read_only_turn",
        limitations: ["project files were not inspected"],
      },
    };
  }
  const after = candidate ?? scope_snapshot(root);
  const oldFiles: Record<string, any> = baseline.files ?? {};
  const newFiles: Record<string, any> = after.files ?? {};
  const allPaths = new Set([...Object.keys(oldFiles), ...Object.keys(newFiles)]);
  const changed = [...allPaths]
    .filter((p) => !deepEqual(oldFiles[p], newFiles[p]))
    .sort();
  const allowed: string[] = current.purpose === "plan" ? (current.paths ?? []) : [];
  const disallowed = changed.filter(
    (p) => !allowed.some((item) => p === item || p.startsWith(item + "/")),
  );
  const coverage: Record<string, any> = { ...after.coverage };
  coverage.baseline_complete = Boolean((baseline.coverage ?? {}).complete);
  coverage.complete = Boolean(coverage.complete && coverage.baseline_complete);
  return {
    changed_paths: changed,
    disallowed_paths: disallowed,
    coverage,
  };
}

function trusted_source(
  root: string,
  source: string,
  session: string | null = null,
): Record<string, any> {
  if (!source || !String(source).trim()) {
    throw new VerificationError("a recorded user prompt source is required");
  }
  task_slug(source);
  const folder = path.join(state_dir(root), "sessions");
  const matches: Array<[Record<string, any>, Record<string, any>]> = [];
  let candidates: string[];
  if (session) {
    candidates = [session_path(root, session)];
  } else if (isDir(folder)) {
    candidates = fs
      .readdirSync(folder)
      .filter((name) => name.endsWith(".json"))
      .sort()
      .map((name) => path.join(folder, name));
  } else {
    candidates = [];
  }
  for (const filePath of candidates) {
    if (!isFile(filePath)) continue;
    const state = read_json(filePath);
    const record = (state.sources ?? {})[source];
    if (record !== undefined && record !== null) {
      matches.push([state, record]);
    }
  }
  if (matches.length !== 1 || matches[0][1].origin !== "user") {
    throw new VerificationError(
      "source must uniquely reference a recorded user prompt, not hook or repository text",
    );
  }
  const [state, record] = matches[0];
  if ((state.current_turn ?? {}).source_prompt_id !== source) {
    throw new VerificationError("source refers to a stale user prompt");
  }
  return record;
}

function lifecycle_change_inner(
  root: string,
  task: string,
  action: string,
  source: string,
  reason = "",
  session: string | null = null,
): Record<string, any> {
  return withStateLock(state_path(root, task), () => {
    const record = trusted_source(root, source, session);
    let state = load_state(root, task);
    const index = read_json(session_path(root, record.session));
    const references: string[] = [
      ...(index.work_item_ids ?? []),
      ...(index.legacy_work_item_ids ?? []),
    ];
    if (
      !references.includes(task) &&
      (state.scope ?? {}).session_id !== record.session
    ) {
      throw new VerificationError(
        "source session does not reference this work item; explicitly bind or import it first",
      );
    }
    state = migrate_lifecycle(root, task, state);
    const lifecycle = state.lifecycle;
    const eventKey = `${action}:${source}`;
    if (
      (lifecycle.history ?? []).some(
        (item: Record<string, any>) => item.event_key === eventKey,
      )
    ) {
      return { ok: true, task, deduplicated: true, lifecycle };
    }
    const oldStatus = lifecycle.status;
    let newStatus: string;
    let outcome: string;
    if (action === "resume") {
      if (oldStatus === "active") {
        throw new VerificationError("work item is already active");
      }
      newStatus = "active";
      outcome = "resumed";
      lifecycle.generation += 1;
      state.stage = "active";
      state.completion = {
        status: "incomplete",
        reasons: ["resumed generation requires new evidence"],
        utc: null,
      };
      if (state.mode === "edit") {
        state.housekeeping = default_housekeeping();
      }
      delete state.scope;
    } else if (action === "suspend") {
      if (oldStatus !== "active") {
        throw new VerificationError("only an active work item can be suspended");
      }
      newStatus = "suspended";
      outcome = "suspended";
    } else if (action === "user_resolved" || action === "cancelled") {
      if (oldStatus === "closed") {
        throw new VerificationError("work item is already closed");
      }
      newStatus = "closed";
      outcome = action;
    } else {
      throw new VerificationError("unknown lifecycle outcome");
    }
    lifecycle.status = newStatus;
    lifecycle.reason = outcome;
    lifecycle.source_prompt_id = source;
    lifecycle.updated_at = utcnow();
    lifecycle.history.push({
      event_key: eventKey,
      from: oldStatus,
      to: newStatus,
      reason: outcome,
      note: String(reason),
      source_prompt_id: source,
      session: record.session,
      turn: record.turn,
      generation: lifecycle.generation,
      updated_at: lifecycle.updated_at,
    });
    save_state(root, task, state);
    return { ok: true, task, lifecycle, verification_passed: false };
  });
}

function lifecycle_change(
  root: string,
  task: string,
  action: string,
  source: string,
  reason = "",
  session: string | null = null,
): Record<string, any> {
  const record = trusted_source(root, source, session);
  const sPath = session_path(root, record.session);
  return withStateLock(sPath, () => {
    const result = lifecycle_change_inner(root, task, action, source, reason, session);
    const index = read_json(sPath);
    index.work_item_ids ??= [];
    if (!index.work_item_ids.includes(task)) {
      index.work_item_ids.push(task);
      index.updated_at = utcnow();
      write_json(sPath, index);
    }
    return result;
  });
}

function close_task(
  root: string,
  task: string,
  outcome: string,
  source: string,
  reason = "",
): Record<string, any> {
  if (outcome !== "user_resolved" && outcome !== "cancelled") {
    throw new VerificationError("close outcome must be user_resolved or cancelled");
  }
  return lifecycle_change(root, task, outcome, source, reason);
}

function suspend_task(
  root: string,
  task: string,
  source: string,
  reason = "",
): Record<string, any> {
  return lifecycle_change(root, task, "suspend", source, reason);
}

function resume_task(
  root: string,
  task: string,
  session: string,
  source: string,
): Record<string, any> {
  return lifecycle_change(root, task, "resume", source, "", session);
}

function execution_context(
  root: string,
  state: Record<string, any>,
): Record<string, any> {
  const lifecycle = state.lifecycle ?? new_lifecycle();
  if (lifecycle.status !== "active") {
    throw new VerificationError("explicit_resume_required: work item is not active");
  }
  if (!migration_ready(root, state)) {
    throw new VerificationError(
      "lifecycle_migration_incomplete: retry prepare before execution",
    );
  }
  const ctx: Record<string, any> = { ...(state.scope ?? {}) };
  ctx.generation = lifecycle.generation;
  if (ctx.session_id) {
    const sPath = session_path(root, ctx.session_id);
    const current = isFile(sPath) ? (read_json(sPath).current_turn ?? {}) : {};
    if (
      current.id !== ctx.turn_id ||
      current.registration !== "registered" ||
      !["edit", "verify"].includes(current.purpose) ||
      !(current.work_item_ids ?? []).includes(state.task)
    ) {
      throw new VerificationError(
        "scope_registration_required: canonical run needs a current edit/verify binding",
      );
    }
  }
  return ctx;
}

export function finish_session(
  project: string,
  sessionId: string,
  reviews: Record<string, any> | null = null,
): Record<string, any> {
  const root = resolveMaybe(project);
  const sPath = session_path(root, sessionId);
  return withStateLock(sPath, () => {
    const ctx = session_context(root, sessionId);
    const current = ctx.current_turn;
    if (!current) {
      return {
        ok: false,
        session: sessionId,
        state: "none",
        reply_allowed: false,
        verification_passed: false,
        reasons: ["no_session_context"],
        work_items: {},
      };
    }
    const purpose: string | null = current.purpose ?? null;
    const workItemIds: string[] = current.work_item_ids ?? [];
    const states = workItemIds.map((task) => load_state(root, task));
    const inspection =
      purpose && ["edit", "verify", "plan"].includes(purpose)
        ? project_inspection(root, states)
        : null;
    const changes = inspect_turn_changes(
      root,
      sessionId,
      inspection ? inspection.candidate : null,
    );
    const reasons: string[] = [];
    const warnings: string[] = [];
    if (reviews && Object.keys(reviews).length > 0) {
      if (
        !purpose ||
        !["edit", "verify"].includes(purpose) ||
        current.registration !== "registered"
      ) {
        throw new VerificationError(
          "scope_registration_required: maintenance needs the current edit/verify turn",
        );
      }
      const boundSet = new Set(workItemIds);
      for (const key of Object.keys(reviews)) {
        if (!boundSet.has(key)) {
          throw new VerificationError(
            "scope_registration_required: review refers to an unbound work item",
          );
        }
      }
    }
    if (
      (!purpose || !["edit", "verify"].includes(purpose)) &&
      changes.disallowed_paths.length > 0
    ) {
      warnings.push("scope_paths_changed");
    }
    const results: Record<string, any> = {};
    const activeResults: Record<string, any>[] = [];
    if (purpose === "edit" || purpose === "verify") {
      for (const task of workItemIds) {
        withStateLock(state_path(root, task), () => {
          const item = load_state(root, task);
          const lifecycle = item.lifecycle ?? new_lifecycle();
          let res: Record<string, any>;
          if (
            lifecycle.status === "active" ||
            lifecycle.reason === "verified_complete"
          ) {
            const binding = item.scope ?? {};
            if (
              binding.session_id !== sessionId ||
              binding.turn_id !== current.id
            ) {
              throw new VerificationError(
                "scope_registration_required: work item belongs to another current binding",
              );
            }
            const judgment = reviews ? reviews[task] : undefined;
            const machineReview =
              judgment !== undefined && judgment !== null
                ? resolve_maintenance_judgment(root, item, judgment, inspection)
                : null;
            res = finish(root, task, machineReview, inspection);
            activeResults.push(res);
            for (const reason of res.reasons) {
              reasons.push(`${task}:${reason}`);
            }
          } else {
            res = {
              ok: false,
              task,
              reasons: [],
              verification_passed: false,
              lifecycle,
              completion: item.completion ?? {},
            };
          }
          results[task] = res;
        });
      }
    }
    if (!changes.coverage.complete) {
      if (activeResults.length > 0) {
        reasons.push("scope_snapshot_incomplete");
      } else {
        warnings.push("scope_snapshot_incomplete");
      }
    }
    const passed =
      activeResults.length > 0 &&
      activeResults.length === Object.keys(results).length &&
      activeResults.every((item) => Boolean(item.ok)) &&
      reasons.length === 0;
    const dedupedReasons = [...new Set(reasons)];
    const result = {
      ok: dedupedReasons.length === 0,
      session: sessionId,
      turn: current.id,
      purpose,
      reply_allowed: dedupedReasons.length === 0,
      verification_passed: passed,
      reasons: dedupedReasons,
      warnings,
      work_items: results,
      changes,
    };
    trace_event(root, "session.finished", {
      session_id: sessionId,
      turn_id: current.id,
      status: passed ? "passed" : dedupedReasons.length === 0 ? "allowed" : "blocked",
      reason_code: dedupedReasons.length > 0 ? dedupedReasons[0] : "none",
      evidence_refs: [rel_posix(root, sPath)],
    });
    const index = read_json(sPath);
    const fingerprints: Record<string, string> = {};
    if (inspection) {
      for (const task of workItemIds) {
        fingerprints[task] = completion_fingerprint(
          root,
          load_state(root, task),
          inspection,
        );
      }
    }
    index.last_completion = {
      turn: current.id,
      result,
      fingerprints,
    };
    write_json(sPath, index);
    return result;
  });
}

function completion_fingerprint(
  root: string,
  state: Record<string, any>,
  inspection: Record<string, any>,
): string {
  const evidence: Record<string, string | null> = {};
  for (const execution of state.executions ?? []) {
    for (const rel of Object.values(execution.evidence ?? {}) as string[]) {
      const existing = safe_existing(root, rel);
      try {
        evidence[rel] = existing && isFile(existing) ? sha_file(existing) : null;
      } catch {
        evidence[rel] = null;
      }
    }
  }
  const versions: Record<string, any> = {};
  for (const [key, check] of Object.entries(state.checks ?? {})) {
    versions[key] = check_versions(root, check as Record<string, any>, inspection);
  }
  const candidateClean: Record<string, any> = {};
  for (const [k, v] of Object.entries(inspection.candidate)) {
    if (k !== "captured_utc") candidateClean[k] = v;
  }
  const material = {
    state,
    candidate: candidateClean,
    evidence,
    versions,
  };
  return sha_text(canonicalJson(material));
}

function stop_session(root: string, session: string): Record<string, any> {
  const ctx = session_context(root, session);
  const current = ctx.current_turn ?? {};
  const cached = read_session(root, session).last_completion;
  if (!cached || cached.turn !== current.id) {
    return finish_session(root, session);
  }
  if (current.purpose !== "edit" && current.purpose !== "verify") {
    return cached.result;
  }
  const workItemIds: string[] = current.work_item_ids ?? [];
  const states = workItemIds.map((task) => load_state(root, task));
  if (states.length > 0) {
    const inspection = project_inspection(root, states);
    const fingerprints: Record<string, string> = {};
    for (const state of states) {
      fingerprints[state.task] = completion_fingerprint(root, state, inspection);
    }
    if (!deepEqual(fingerprints, cached.fingerprints)) {
      const result = {
        ...cached.result,
        ok: false,
        reply_allowed: false,
        verification_passed: false,
        reasons: ["completion_stale"],
      };
      const sPath = session_path(root, session);
      withStateLock(sPath, () => {
        const index = read_json(sPath);
        index.stop_result = {
          turn: current.id,
          reasons: result.reasons,
          utc: utcnow(),
        };
        write_json(sPath, index);
      });
      return result;
    }
  }
  return cached.result;
}

function parse_porcelain(data: string): Array<Record<string, any>> {
  const entries: Array<Record<string, any>> = [];
  const atoms = data.split("\0");
  let index = 0;
  while (index < atoms.length) {
    const entry = atoms[index];
    index += 1;
    if (!entry) continue;
    const statusCode = entry.slice(0, 2);
    const filePath = entry.length > 3 ? entry.slice(3) : "";
    let original: string | null = null;
    if (statusCode.includes("R") || statusCode.includes("C")) {
      if (index < atoms.length) {
        original = atoms[index];
        index += 1;
      }
    }
    if (filePath) {
      entries.push({
        path: filePath.replaceAll("\\", "/"),
        status: statusCode,
        original,
      });
    }
  }
  return entries;
}

export function current_snapshot(project: string): Record<string, any> {
  const root = resolveMaybe(project);
  const head = git(root, "rev-parse", "HEAD");
  const porcelain = git(
    root,
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
  );
  const dirty: Array<Record<string, any>> = [];
  if (porcelain !== null) {
    for (const entry of parse_porcelain(porcelain)) {
      if (is_excluded(entry.path)) continue;
      const fullPath = path.join(root, entry.path);
      const item: Record<string, any> = {
        path: entry.path,
        status: entry.status,
      };
      if (entry.original) {
        item.original = entry.original.replaceAll("\\", "/");
      }
      if (isFile(fullPath)) {
        try {
          item.sha256 = sha_file(fullPath);
          item.size = fs.statSync(fullPath).size;
        } catch {
          item.unreadable = true;
        }
      } else {
        item.deleted = true;
      }
      dirty.push(item);
    }
  }
  dirty.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const material = dirty
    .map(
      (item) =>
        `${item.path}\0${item.sha256 ?? ""}\0${item.status}\0${Boolean(item.deleted)}`,
    )
    .join("\n");
  const cleanHead = (head ?? "").trim();
  const digest = sha_text(`${cleanHead}\n${material}`);
  return {
    git_head: cleanHead || null,
    dirty,
    dirty_count: dirty.length,
    digest,
    captured_utc: utcnow(),
  };
}

function asset_classes_for_path(relPath: string): string[] {
  const parts = posixParts(relPath);
  const classes: string[] = [];
  if (relPath === "AGENTS.md" || relPath === "CLAUDE.md") {
    classes.push("agents");
  }
  if (relPath === "REVIEW.md") {
    classes.push("review");
  }
  if (relPath === ".shipwright/reliability.md") {
    classes.push("reliability");
  }
  for (const base of VERIFY_DIRECTORIES) {
    const baseParts = posixParts(base);
    if (
      relPath.startsWith(base + "/") &&
      parts[baseParts.length]?.startsWith("verify-")
    ) {
      classes.push("verify");
      if (parts.slice(baseParts.length + 1).includes("features")) {
        classes.push("features");
      }
      break;
    }
  }
  if (relPath.startsWith(".shipwright/harness/")) {
    classes.push("harness");
  }
  const filename = parts.length > 0 ? parts[parts.length - 1] : "";
  if (
    parts.slice(0, -1).some((part) => TEST_DIRECTORIES.has(part)) ||
    filename.endsWith("_test.go") ||
    (filename.startsWith("test_") && filename.endsWith(".py")) ||
    /\.(?:test|spec)\.[A-Za-z0-9]+$/.test(filename)
  ) {
    classes.push("tests");
  }
  if (relPath.startsWith(".shipwright/regressions/")) {
    classes.push("regressions");
  }
  if (DEPENDENCY_FILE_SET.has(relPath) || DEPENDENCY_FILE_SET.has(filename)) {
    classes.push("dependencies");
  }
  return classes;
}

function known_asset_paths(root: string): string[] {
  const candidates = new Set<string>([
    "AGENTS.md",
    "CLAUDE.md",
    "REVIEW.md",
    ".shipwright/reliability.md",
    ...DEPENDENCY_FILES,
    ...TEST_DIRECTORIES,
    ".shipwright/harness",
    ".shipwright/regressions",
  ]);
  for (const folder of VERIFY_DIRECTORIES) {
    const base = path.join(root, folder);
    if (isDir(base)) {
      for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
        if (entry.name.startsWith("verify-") && entry.isDirectory()) {
          candidates.add(`${folder}/${entry.name}`);
        }
      }
    }
  }
  try {
    for (const entry of fs.readdirSync(root)) {
      if (entry.startsWith("test_") && entry.endsWith(".py")) {
        candidates.add(entry);
      }
    }
  } catch {
    // Ignore unreadable root.
  }
  return [...candidates]
    .filter((rel) => fs.existsSync(path.join(root, rel)))
    .sort();
}

function project_asset_facts(
  root: string,
  snapshot: Record<string, any> | null = null,
): Record<string, any> {
  const snap = snapshot ?? scope_snapshot(root, true);
  const assets: Record<string, any> = {};
  for (const asset of ASSET_CLASSES) {
    assets[asset] = {
      files: {},
      complete: Boolean(snap.coverage.complete),
    };
  }
  for (const [relPath, facts] of Object.entries(snap.files)) {
    for (const asset of asset_classes_for_path(relPath)) {
      assets[asset].files[relPath] = facts;
    }
  }
  const runtimeIgnore = path.join(root, ".shipwright", ".gitignore");
  if (isFile(runtimeIgnore)) {
    assets.dependencies.files[".shipwright/.gitignore"] = {
      size: fs.statSync(runtimeIgnore).size,
      sha256: sha_file(runtimeIgnore),
    };
  }
  return assets;
}

function project_inspection(
  root: string,
  states: Record<string, any>[] = [],
): Record<string, any> {
  const required = [...known_asset_paths(root)];
  for (const state of states) {
    for (const check of Object.values(state.checks ?? {}) as Record<string, any>[]) {
      required.push(...(check.inputs ?? []));
      required.push(...verifier_patterns(root, check));
    }
  }
  const candidate = scope_snapshot(root, false, [...new Set(required)]);
  return {
    candidate,
    project_assets: project_asset_facts(root, candidate),
    versions: {},
    task_assets: {},
    worktree: null,
  };
}

function inventory_project(
  root: string,
  task: string,
  facts: Record<string, any> | null = null,
): Record<string, any> {
  const resolvedFacts = facts ?? project_asset_facts(root);
  const inventory: Record<string, any> = {};
  for (const asset of ASSET_CLASSES) {
    let paths = Object.keys(resolvedFacts[asset].files).sort();
    if (asset === "runtime") {
      if (fs.existsSync(state_path(root, task))) {
        paths.push(rel_posix(root, state_path(root, task)));
      }
      const evDir = path.join(evidence_root(root), task_slug(task));
      if (isDir(evDir)) {
        paths.push(rel_posix(root, evDir) + "/");
      }
    }
    paths = [...new Set(paths)].sort();
    inventory[asset] = {
      present: paths.length > 0,
      count: paths.length,
      paths: paths.slice(0, 50),
      complete: resolvedFacts[asset].complete,
    };
  }
  return inventory;
}

function ensure_runtime_ignore(root: string): void {
  const folder = path.join(root, ".shipwright");
  fs.mkdirSync(folder, { recursive: true });
  const ignorePath = path.join(folder, ".gitignore");
  if (!fs.existsSync(ignorePath)) {
    fs.writeFileSync(
      ignorePath,
      "# Shipwright runtime state and evidence (generated, do not commit)\n" +
        "/.gitignore\n" +
        "state/\n" +
        "evidence/\n" +
        "runtime/\n" +
        "cache/\n" +
        "plugin.log\n",
      "utf8",
    );
  } else {
    const existing = fs.readFileSync(ignorePath, "utf8");
    const lines = existing.split(/\r?\n/);
    const missing = ["runtime/", "cache/"].filter((line) => !lines.includes(line));
    if (missing.length > 0) {
      fs.writeFileSync(
        ignorePath,
        existing.replace(/\n+$/, "") + "\n" + missing.join("\n") + "\n",
        "utf8",
      );
    }
  }
}

function item_id(value: unknown, index: number): string {
  const raw = String(value ?? "")
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return raw.slice(0, 64) || `item-${index}`;
}

function reliability_item(
  raw: unknown,
  index: number,
): Record<string, any> | null {
  if (!isPlainObject(raw)) return null;
  let trigger: unknown = raw.trigger ?? raw.triggers ?? [];
  if (typeof trigger === "string") {
    trigger = trigger
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
  }
  if (!Array.isArray(trigger)) return null;
  const triggerList = trigger
    .map((part) => String(part).trim())
    .filter(Boolean);
  let check: unknown = raw.check ?? raw.command;
  if (Array.isArray(check)) {
    check = check.map((part) => String(part)).join(" ");
  }
  const behavior = raw.behavior ?? raw.behaviour;
  let passRule: unknown = raw.pass ?? raw.assertion ?? raw.assertions;
  if (Array.isArray(passRule)) {
    passRule = passRule
      .map((part) => String(part).trim())
      .filter(Boolean)
      .join("; ");
  }
  let kind = raw.kind ?? "unit";
  if (!(CHECK_KINDS as readonly string[]).includes(kind)) {
    kind = "other";
  }
  let inputs: unknown = raw.inputs ?? raw.input ?? [];
  if (typeof inputs === "string") inputs = [inputs];
  if (!Array.isArray(inputs)) inputs = [];
  let verifiers: unknown = raw.verifiers ?? raw.verifier ?? [];
  if (typeof verifiers === "string") verifiers = [verifiers];
  if (!Array.isArray(verifiers)) verifiers = [];
  return {
    id: item_id(raw.id, index),
    trigger: triggerList,
    behavior: String(behavior ?? "").trim(),
    check: String(check ?? "").trim(),
    pass: String(passRule ?? "").trim(),
    source: String(raw.source ?? "").trim(),
    kind,
    inputs: (inputs as unknown[]).map((p) => String(p)).filter((p) => p.trim()),
    verifiers: (verifiers as unknown[]).map((p) => String(p)).filter((p) => p.trim()),
    required: Boolean(raw.required ?? true),
  };
}

function parse_reliability(
  root: string,
): { items: Record<string, any>[]; digest: string | null } {
  const filePath = path.join(root, ".shipwright", "reliability.md");
  if (!isFile(filePath)) {
    return { items: [], digest: null };
  }
  const text = fs.readFileSync(filePath, "utf8");
  const items: Record<string, any>[] = [];
  const jsonBlockRe = /```json\s*([\s\S]*?)```/g;
  let blockMatch: RegExpExecArray | null;
  while ((blockMatch = jsonBlockRe.exec(text)) !== null) {
    let data: unknown;
    try {
      data = JSON.parse(blockMatch[1]);
    } catch {
      continue;
    }
    const rawItems = isPlainObject(data) ? data.items : data;
    if (!Array.isArray(rawItems)) continue;
    rawItems.forEach((raw, idx) => {
      const item = reliability_item(raw, idx);
      if (item) items.push(item);
    });
  }
  if (items.length === 0) {
    const sections = text.split(/^##\s+/m).slice(1);
    for (const section of sections) {
      const nlIdx = section.indexOf("\n");
      const heading = nlIdx === -1 ? section : section.slice(0, nlIdx);
      const body = nlIdx === -1 ? "" : section.slice(nlIdx + 1);
      const data: Record<string, any> = { id: heading.trim() };
      for (const line of body.split(/\r?\n/)) {
        const m = /^\s*[-*]\s*([A-Za-z_]+)\s*:\s*(.+)/.exec(line);
        if (m) {
          data[m[1].toLowerCase()] = m[2].trim();
        }
      }
      const item = reliability_item(data, items.length);
      if (item && item.trigger.length > 0 && item.check) {
        items.push(item);
      }
    }
  }
  return { items, digest: sha_text(text) };
}

function item_digest(item: Record<string, any>): string {
  return sha_text(
    canonicalJson({
      id: item.id,
      trigger: item.trigger,
      behavior: item.behavior,
      check: item.check,
      pass: item.pass,
      source: item.source,
      kind: item.kind,
      inputs: item.inputs,
      verifiers: item.verifiers,
      required: item.required,
    }),
  );
}

function trigger_match(patternRaw: string, filePathRaw: string): boolean {
  let pattern = String(patternRaw).replaceAll("\\", "/");
  while (pattern.startsWith("./")) {
    pattern = pattern.slice(2);
  }
  const filePath = String(filePathRaw).replaceAll("\\", "/");
  if (!pattern) return false;
  if (pattern.endsWith("/**")) {
    const prefix = pattern.slice(0, -3);
    return filePath === prefix || filePath.startsWith(prefix + "/");
  }
  if (!pattern.includes("/")) {
    const idx = filePath.lastIndexOf("/");
    const base = idx === -1 ? filePath : filePath.slice(idx + 1);
    return fnmatchCase(base, pattern);
  }
  if (pattern.includes("**")) {
    return globToRegex(pattern).test(filePath);
  }
  const patParts = posixParts(pattern);
  const pathParts = posixParts(filePath);
  if (patParts.length > pathParts.length) return false;
  const offset = pathParts.length - patParts.length;
  for (let i = 0; i < patParts.length; i += 1) {
    if (!fnmatchCase(pathParts[offset + i], patParts[i])) {
      return false;
    }
  }
  return true;
}

function collect_paths(
  root: string,
  patterns: string[],
): { found: Record<string, any>[]; missing: string[] } {
  const found: Record<string, Record<string, any>> = {};
  const missing: string[] = [];
  for (const pattern of patterns) {
    let rel: string;
    try {
      rel = safe_relative(pattern, true);
    } catch {
      missing.push(String(pattern));
      continue;
    }
    if (internal_runtime_path(rel)) {
      missing.push("verification_runtime_input:" + rel);
      continue;
    }
    const force = is_excluded(rel);
    const base = path.join(root, rel);
    let matches: string[] = [];
    if (/[*?[\]]/.test(rel)) {
      matches = expandGlob(root, rel);
    } else if (isFile(base)) {
      matches = [base];
    } else if (isDir(base)) {
      matches = walkFiles(base, false);
    } else {
      missing.push(rel);
      continue;
    }
    for (const full of matches) {
      if (!isFile(full)) continue;
      const itemRel = rel_posix(root, full);
      if (
        itemRel in found ||
        internal_runtime_path(itemRel) ||
        (is_excluded(itemRel) && !force)
      ) {
        continue;
      }
      try {
        found[itemRel] = {
          path: itemRel,
          sha256: sha_file(full),
          size: fs.statSync(full).size,
        };
      } catch {
        missing.push(itemRel);
      }
    }
  }
  const orderedFound = Object.keys(found)
    .sort()
    .map((key) => found[key]);
  return { found: orderedFound, missing: [...new Set(missing)].sort() };
}

function verify_skill_paths(root: string): string[] {
  const found: string[] = [];
  for (const base of VERIFY_DIRECTORIES) {
    const folder = path.join(root, base);
    if (!isDir(folder)) continue;
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith("verify-") && entry.isDirectory()) {
        const skill = path.join(folder, entry.name, "SKILL.md");
        if (isFile(skill)) {
          found.push(rel_posix(root, skill));
        }
      }
    }
  }
  return found.sort();
}

function verifier_patterns(root: string, check: Record<string, any>): string[] {
  const patterns: string[] = [...(check.verifiers ?? [])];
  if (isDir(path.join(root, ".shipwright", "harness"))) {
    patterns.push(".shipwright/harness/**");
  }
  for (const skill of verify_skill_paths(root)) {
    const parent = skill.slice(0, skill.lastIndexOf("/"));
    patterns.push(parent + "/**");
  }
  return patterns;
}

function compute_versions(
  root: string,
  check: Record<string, any>,
  inspection: Record<string, any> | null = null,
): Record<string, any> {
  const key = canonicalJson(check);
  if (inspection !== null && key in inspection.versions) {
    return inspection.versions[key];
  }
  const { found: inputs, missing: inputMissing } = collect_paths(
    root,
    [...(check.inputs ?? [])],
  );
  const { found: verifiers, missing: verifierMissing } = collect_paths(
    root,
    verifier_patterns(root, check),
  );
  const definition: Record<string, any> =
    "argv" in check
      ? {
          argv: check.argv,
          cwd: check.cwd,
          kind: check.kind,
          required: check.required,
          expect: check.expect,
          assertions: check.assertions,
          inputs: check.inputs,
          verifiers: check.verifiers,
          min_tests: check.min_tests ?? null,
        }
      : {
          command: check.command,
          cwd: check.cwd ?? ".",
          kind: check.kind,
          expect: check.expect ?? "success",
          min_tests: check.min_tests ?? null,
        };
  const inputObj: Record<string, any> = {
    ...definition,
    files: inputs,
  };
  if (check.environment_tracking) {
    inputObj.environment = environment_version(root, check);
  }
  const result = {
    input_version: sha_text(canonicalJson(inputObj)),
    verifier_version: sha_text(canonicalJson(verifiers)),
    inputs,
    verifiers,
    input_missing: inputMissing,
    verifier_missing: verifierMissing,
  };
  if (inspection !== null) {
    inspection.versions[key] = result;
  }
  return result;
}

function check_versions(
  root: string,
  check: Record<string, any>,
  inspection: Record<string, any> | null = null,
): Record<string, any> {
  if (inspection === null) {
    return compute_versions(root, check);
  }
  const key = canonicalJson(check);
  if (!(key in inspection.versions)) {
    inspection.versions[key] = compute_versions(root, check);
  }
  return inspection.versions[key];
}

function which(cmd: string): string | null {
  if (!cmd) return null;
  const isWin = process.platform === "win32";
  const pathEnv = process.env.PATH ?? process.env.Path ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = isWin
    ? (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .filter(Boolean)
        .map((e) => e.toLowerCase())
    : [""];
  const hasExt = isWin && path.extname(cmd) !== "";

  for (const dir of dirs) {
    const candidates = hasExt ? [cmd] : exts.map((ext) => cmd + ext);
    for (const candidate of candidates) {
      const full = path.join(dir, candidate);
      if (isFile(full)) {
        if (isWin) return full;
        try {
          fs.accessSync(full, fs.constants.X_OK);
          return full;
        } catch {
          // Not executable.
        }
      }
    }
  }
  return null;
}

function environment_version(root: string, check: Record<string, any>): string {
  const keys = [
    "PATH",
    "PYTHONPATH",
    "VIRTUAL_ENV",
    "NODE_OPTIONS",
    "NODE_ENV",
    "GOFLAGS",
    "GOMOD",
    "GOWORK",
    "GOOS",
    "GOARCH",
    "RUSTFLAGS",
    "JAVA_HOME",
    "TMPDIR",
    "GOCACHE",
  ];
  const argv: string[] = check.argv ?? [process.execPath];
  const workdir = resolveMaybe(path.join(root, check.cwd ?? "."));
  let tools: string[] = [];
  let resolutionError: string | null = null;
  try {
    tools = runner_plan(argv, workdir).tools;
  } catch (error) {
    if (error instanceof VerificationError) {
      resolutionError = error.message;
    } else {
      throw error;
    }
  }
  const paths = [process.execPath, ...tools];
  const variables: Record<string, string> = {};
  for (const key of keys) {
    variables[key] = sha_text(process.env[key] ?? "");
  }
  const toolHashes: Record<string, string | null> = {};
  for (const p of paths) {
    toolHashes[p] = isFile(p) ? sha_file(p) : null;
  }
  const dependencies: Record<string, string> = {};
  for (const name of DEPENDENCY_FILES) {
    if (name !== ".gitignore" && name !== ".shipwright/.gitignore") {
      const full = path.join(root, name);
      if (isFile(full)) {
        dependencies[name] = sha_file(full);
      }
    }
  }
  const material = {
    platform: process.platform,
    node: process.version,
    variables,
    tools: toolHashes,
    resolution_error: resolutionError,
    dependencies,
  };
  return sha_text(canonicalJson(material));
}

function normalize_check(item: Record<string, any>): Record<string, any> {
  return {
    id: item.id,
    command: item.check,
    cwd: ".",
    kind: item.kind,
    required: item.required,
    expect: "success",
    assertions: [item.pass || item.behavior],
    inputs: item.inputs,
    verifiers: item.verifiers,
    source: item.source || "reliability",
  };
}

function select_from_reliability(
  root: string,
  state: Record<string, any>,
  items: Record<string, any>[],
  snapshot: Record<string, any> | null = null,
): Record<string, any> {
  const snap = snapshot ?? current_snapshot(root);
  const changed: string[] = (snap.dirty ?? []).map(
    (entry: Record<string, any>) => entry.path,
  );
  const selected: Record<string, any>[] = [];
  const skipped: Record<string, any>[] = [];
  for (const item of items) {
    const matched = changed.filter((p) =>
      (item.trigger as string[]).some((trigger) => trigger_match(trigger, p)),
    );
    if (matched.length === 0) {
      skipped.push({ id: item.id, reason: "no changed path matched trigger" });
      continue;
    }
    if (!item.check) {
      skipped.push({ id: item.id, reason: "no executable check command" });
      continue;
    }
    if (!item.pass) {
      skipped.push({ id: item.id, reason: "no pass criterion or assertion" });
      continue;
    }
    if (!(item.id in state.checks)) {
      state.checks[item.id] = normalize_check(item);
    }
    selected.push({
      id: item.id,
      matched,
      trigger: item.trigger,
      source: item.source,
    });
  }
  return { changed, selected, skipped, selected_utc: utcnow() };
}

function default_housekeeping(): Record<string, any> {
  const out: Record<string, any> = {};
  for (const asset of ASSET_CLASSES) {
    out[asset] = { status: "pending" };
  }
  return out;
}

function trusted_execution_output(
  root: string,
  execution: Record<string, any>,
): string | null {
  const evidence = execution.evidence ?? {};
  const stdoutPath = safe_existing(root, evidence.stdout ?? "");
  const stderrPath = safe_existing(root, evidence.stderr ?? "");
  const recordPath = safe_existing(root, evidence.record ?? "");
  if (
    !stdoutPath ||
    !stderrPath ||
    !recordPath ||
    !isFile(stdoutPath) ||
    !isFile(stderrPath) ||
    !isFile(recordPath)
  ) {
    return null;
  }
  let record: Record<string, any>;
  let output: string;
  try {
    record = read_json(recordPath);
    output =
      fs.readFileSync(stdoutPath, "utf8") +
      "\n" +
      fs.readFileSync(stderrPath, "utf8");
  } catch {
    return null;
  }
  if (
    record.check !== execution.check ||
    record.exit_code !== execution.exit_code ||
    record.input_version !== execution.input_version ||
    record.verifier_version !== execution.verifier_version ||
    record.output_digest !== sha_text(output)
  ) {
    return null;
  }
  return output;
}

function maintenance_asset_facts(
  root: string,
  state: Record<string, any>,
  inspection: Record<string, any> | null = null,
): Record<string, any> {
  if (inspection !== null && state.task in inspection.task_assets) {
    return inspection.task_assets[state.task];
  }
  let assets: Record<string, any>;
  if (inspection === null) {
    assets = project_asset_facts(root);
  } else {
    assets = {};
    for (const [key, value] of Object.entries(inspection.project_assets) as [
      string,
      Record<string, any>,
    ][]) {
      assets[key] = { files: { ...value.files }, complete: value.complete };
    }
  }
  const runtime: { files: Record<string, any>; complete: boolean } = {
    files: {},
    complete: true,
  };
  assets.runtime = runtime;
  const generation = (state.lifecycle ?? {}).generation ?? 0;
  for (const execution of state.executions ?? []) {
    const check = (state.checks ?? {})[execution.check];
    if (
      !check ||
      (execution.generation ?? 0) !== generation ||
      execution.late ||
      (execution.source ?? "runner") !== "runner" ||
      execution.class !== "passed"
    ) {
      continue;
    }
    const versions = check_versions(root, check, inspection);
    if (
      execution.input_version !== versions.input_version ||
      execution.verifier_version !== versions.verifier_version
    ) {
      continue;
    }
    const output = trusted_execution_output(root, execution);
    if (output === null || minimum_reason(check, executed_test_count(output).count)) {
      continue;
    }
    const recordRel: string = (execution.evidence ?? {}).record;
    runtime.files[recordRel] = {
      sha256: sha_file(path.join(root, recordRel)),
      index: execution.index,
    };
  }
  if (inspection !== null) {
    inspection.task_assets[state.task] = assets;
  }
  return assets;
}

function maintenance_summary(
  root: string,
  state: Record<string, any>,
  current: Record<string, any> | null = null,
  inspection: Record<string, any> | null = null,
): Record<string, any> {
  const resolvedCurrent =
    current ?? maintenance_asset_facts(root, state, inspection);
  const baseline = (state.baseline ?? {}).maintenance_assets ?? {};
  const assets: Record<string, any> = {};
  for (const asset of ASSET_CLASSES) {
    const oldAsset = baseline[asset];
    const newAsset = resolvedCurrent[asset];
    const complete = Boolean(oldAsset && oldAsset.complete && newAsset.complete);
    const assetStatus = !complete
      ? "unknown"
      : !deepEqual(oldAsset.files, newAsset.files)
        ? "changed"
        : Object.keys(newAsset.files).length > 0
          ? "unchanged"
          : "absent";
    assets[asset] = {
      status: assetStatus,
      complete,
      count: Object.keys(newAsset.files).length,
    };
  }
  const digest = sha_text(
    canonicalJson({
      generation: (state.lifecycle ?? {}).generation ?? 0,
      baseline,
      current: resolvedCurrent,
    }),
  );
  const review = state.maintenance_review ?? {};
  return {
    snapshot: digest,
    complete: Object.values(assets).every((row: any) => row.complete),
    assets,
    review_required: review.snapshot !== digest,
  };
}

function maintenance_view(
  root: string,
  state: Record<string, any>,
  current: Record<string, any> | null = null,
  inspection: Record<string, any> | null = null,
): Record<string, any> {
  const insp = inspection ?? project_inspection(root, [state]);
  const resolvedCurrent = current ?? maintenance_asset_facts(root, state, insp);
  const summary = maintenance_summary(root, state, resolvedCurrent);
  const candidate = insp.candidate;
  const complete = Boolean(candidate.coverage.complete);
  const checksVersions: Record<string, any> = {};
  const definitions: Record<string, any> = {};
  for (const [key, check] of Object.entries(state.checks ?? {}) as [
    string,
    Record<string, any>,
  ][]) {
    checksVersions[key] = check_versions(root, check, insp);
    const cleaned: Record<string, any> = {};
    for (const [name, val] of Object.entries(check)) {
      if (name !== "defined_utc") cleaned[name] = val;
    }
    definitions[key] = cleaned;
  }
  const material = {
    project: resolveMaybe(root),
    task: state.task,
    generation: (state.lifecycle ?? {}).generation ?? 0,
    scope: state.scope ?? {},
    candidate: candidate.files,
    maintenance: summary.snapshot,
    checks: checksVersions,
    definitions,
  };
  const viewRef = complete ? "view-" + sha_text(canonicalJson(material)) : null;
  const out: Record<string, any> = {
    view_ref: viewRef,
    coverage_complete: complete,
    review_required:
      summary.review_required ||
      viewRef === null ||
      (state.maintenance_review ?? {}).view_ref !== viewRef,
    assets: summary.assets,
    needs_decisions: Object.entries(summary.assets)
      .filter(
        ([asset, facts]: [string, any]) =>
          asset !== "runtime" &&
          (facts.status === "changed" || facts.status === "unknown"),
      )
      .map(([asset]) => asset),
    new_assets:
      "Consider whether this task needs new rules, regressions or verification assets.",
  };
  if (!complete) {
    out.limitations = candidate.coverage;
  }
  return out;
}

function resolve_maintenance_judgment(
  root: string,
  state: Record<string, any>,
  review: unknown,
  inspection: Record<string, any> | null = null,
): Record<string, any> {
  const allowed = new Set([
    "view_ref",
    "reviewed_all_assets",
    "basis",
    "new_assets",
    "decisions",
  ]);
  if (
    !isPlainObject(review) ||
    Object.keys(review).some((k) => !allowed.has(k))
  ) {
    throw new VerificationError(
      "complete review accepts view_ref, reviewed_all_assets, basis, new_assets and decisions",
    );
  }
  const executionScope = state.scope ?? {};
  if (!executionScope.session_id) {
    throw new VerificationError(
      "scope_registration_required: complete needs a bound current session",
    );
  }
  const current = maintenance_asset_facts(root, state, inspection);
  const view = maintenance_view(root, state, current, inspection);
  if (!view.view_ref || review.view_ref !== view.view_ref) {
    const error = new VerificationError(
      "maintenance view is stale or incomplete; inspect current status and reassess",
    );
    error.maintenance = view;
    throw error;
  }
  if (review.reviewed_all_assets !== true) {
    throw new VerificationError(
      "reviewed_all_assets must be true, including the need for new assets",
    );
  }
  const basis = review.basis;
  if (typeof basis !== "string" || !basis.trim()) {
    throw new VerificationError(
      "a basis for the all-assets and new-knowledge judgment is required",
    );
  }
  const newAssets = review.new_assets;
  if (
    newAssets !== "none_needed" &&
    newAssets !== "addressed" &&
    newAssets !== "blocked"
  ) {
    throw new VerificationError(
      "new_assets must be none_needed, addressed or blocked",
    );
  }
  const decisions = review.decisions ?? {};
  const assetClassSet = new Set<string>(ASSET_CLASSES);
  if (
    !isPlainObject(decisions) ||
    Object.keys(decisions).some((k) => !assetClassSet.has(k))
  ) {
    throw new VerificationError("decisions must map known asset classes");
  }
  if ("runtime" in decisions) {
    throw new VerificationError(
      "runtime is derived from canonical executions; do not submit a runtime decision",
    );
  }
  if (newAssets === "blocked") {
    throw new VerificationError(
      "new_assets_unresolved: finish the required assets before completion",
    );
  }
  if (
    newAssets === "addressed" &&
    !Object.values(decisions).some(
      (row) => isPlainObject(row) && row.status === "updated",
    )
  ) {
    throw new VerificationError(
      "new_assets addressed requires an explicit updated asset decision",
    );
  }
  const machineDecisions: Record<string, any> = {};
  for (const [asset, decision] of Object.entries(decisions)) {
    if (
      !isPlainObject(decision) ||
      Object.keys(decision).some((k) => k !== "status" && k !== "note")
    ) {
      throw new VerificationError(
        `${asset} accepts status and note; evidence references are generated`,
      );
    }
    const decStatus = decision.status;
    const note = decision.note ?? "";
    if (
      !["updated", "unchanged", "blocked"].includes(decStatus) ||
      typeof note !== "string" ||
      !note.trim()
    ) {
      throw new VerificationError(
        `${asset} needs updated|unchanged|blocked and a concrete note`,
      );
    }
    const assetFiles = Object.keys(current[asset].files).sort();
    machineDecisions[asset] = {
      status: decStatus,
      note,
      evidence: assetFiles.length > 0 ? assetFiles : ["snapshot"],
    };
  }
  return {
    snapshot: maintenance_summary(root, state, current).snapshot,
    view_ref: view.view_ref,
    reviewed_all_assets: true,
    basis,
    decisions: machineDecisions,
  };
}

function public_complete(
  root: string,
  session: string,
  task: string | null = null,
  review: Record<string, any> | null = null,
): Record<string, any> {
  let reviews: Record<string, any> | null = null;
  if (review !== null) {
    if (task) {
      reviews = { [task]: review };
    } else if (
      isPlainObject(review) &&
      Object.keys(review).length === 1 &&
      "reviews" in review &&
      isPlainObject(review.reviews)
    ) {
      reviews = review.reviews;
    } else {
      throw new VerificationError(
        "complete --review needs --task, or a reviews object keyed by task",
      );
    }
  }
  if (task) {
    const current = session_context(root, session).current_turn ?? {};
    if (
      !["edit", "verify"].includes(current.purpose) ||
      current.registration !== "registered" ||
      !(current.work_item_ids ?? []).includes(task)
    ) {
      throw new VerificationError(
        "scope_registration_required: complete does not grant edit authority",
      );
    }
  }
  return finish_session(root, session, reviews);
}

function public_check(
  root: string,
  task: string,
  payload: Record<string, any> | null = null,
  checkId: string | null = null,
): Record<string, any> {
  let definition: Record<string, any> | null = null;
  let targetId = checkId;
  if (payload !== null) {
    if (!isPlainObject(payload)) {
      throw new VerificationError("check input must be an object");
    }
    const raw: Record<string, any> = { ...payload };
    if (!("schema" in raw)) raw.schema = 1;
    if (!("id" in raw)) {
      raw.id = "check-" + sha_text(canonicalJson(payload)).slice(0, 20);
    }
    const kind = raw.kind ?? "unit";
    if (
      ["unit", "property", "differential", "e2e"].includes(kind) &&
      !("min_tests" in raw)
    ) {
      raw.min_tests = 1;
    }
    definition = parse_check_spec(root, raw);
    if (definition.inputs.length === 0) {
      throw new VerificationError(
        "check needs the real source/config input paths; they cannot be empty",
      );
    }
    definition.source = "public";
    definition.environment_tracking = 1;
    targetId = definition.id;
  }
  if (!targetId) {
    throw new VerificationError("check needs --spec or --id");
  }
  const result = execute_check(root, task, targetId, definition);
  const state = load_state(root, task);
  const ownExecution =
    (state.executions ?? []).find((row: Record<string, any>) =>
      deepEqual(row.evidence, result.evidence),
    ) ?? {};
  return {
    ok: Boolean(result.ok && !result.late),
    task,
    check: targetId,
    class: result.class,
    late: result.late,
    exit_code: result.exit_code,
    actual_tests: result.actual_tests,
    test_count_basis: result.test_count_basis,
    duration_ms: result.duration_ms,
    evidence: result.evidence,
    output_tail: ownExecution.output_tail ?? "",
    maintenance: maintenance_view(root, state),
  };
}

function apply_maintenance_review(
  root: string,
  state: Record<string, any>,
  review: Record<string, any>,
  inspection: Record<string, any> | null = null,
): Record<string, any> {
  const allowed = new Set([
    "snapshot",
    "view_ref",
    "reviewed_all_assets",
    "basis",
    "decisions",
  ]);
  if (Object.keys(review).some((k) => !allowed.has(k))) {
    throw new VerificationError("unknown maintenance review fields");
  }
  if (review.reviewed_all_assets !== true) {
    throw new VerificationError(
      "reviewed_all_assets must be true and include the need for new knowledge or assets",
    );
  }
  if (typeof review.basis !== "string" || !review.basis.trim()) {
    throw new VerificationError(
      "maintenance review needs a basis considering the need for new knowledge or assets",
    );
  }
  const current = maintenance_asset_facts(root, state, inspection);
  const summary = maintenance_summary(root, state, current);
  if (typeof review.snapshot !== "string" || review.snapshot !== summary.snapshot) {
    throw new VerificationError(
      "maintenance review snapshot is stale; inspect current maintenance and review again",
    );
  }
  const view = maintenance_view(root, state, current, inspection);
  if (!view.view_ref || ("view_ref" in review && review.view_ref !== view.view_ref)) {
    throw new VerificationError(
      "maintenance view is stale or incomplete; inspect current status and reassess",
    );
  }
  const decisions = review.decisions ?? {};
  const assetClassSet = new Set<string>(ASSET_CLASSES);
  if (
    !isPlainObject(decisions) ||
    Object.keys(decisions).some((k) => !assetClassSet.has(k))
  ) {
    throw new VerificationError(
      "decisions must map known asset classes to review decisions",
    );
  }
  const rows: Record<string, any> = {};
  for (const [asset, decision] of Object.entries(decisions)) {
    if (
      !isPlainObject(decision) ||
      Object.keys(decision).some(
        (k) => k !== "status" && k !== "evidence" && k !== "note",
      )
    ) {
      throw new VerificationError(`invalid maintenance decision: ${asset}`);
    }
    const decStatus = decision.status;
    const evidence = string_list(decision.evidence ?? [], `${asset}.evidence`);
    const note = decision.note ?? "";
    if (
      !(ASSET_STATUSES as readonly string[]).includes(decStatus) ||
      typeof note !== "string"
    ) {
      throw new VerificationError(`invalid maintenance status/note: ${asset}`);
    }
    if (
      (decStatus === "updated" || decStatus === "unchanged") &&
      evidence.length === 0
    ) {
      throw new VerificationError(
        `explicit maintenance decision for ${asset} needs evidence`,
      );
    }
    if (decStatus === "blocked" && !note.trim()) {
      throw new VerificationError(
        `blocked maintenance decision for ${asset} needs a note`,
      );
    }
    if (evidence.some((item) => !evidence_valid(root, state, item))) {
      throw new VerificationError(`maintenance evidence does not resolve: ${asset}`);
    }
    rows[asset] = {
      status: decStatus,
      evidence,
      note,
      review_snapshot: summary.snapshot,
      utc: utcnow(),
    };
  }
  state.housekeeping ??= default_housekeeping();
  const housekeeping = state.housekeeping;
  const runtimeFiles = current.runtime.files;
  for (const [asset, facts] of Object.entries(summary.assets) as [
    string,
    Record<string, any>,
  ][]) {
    if (asset in rows) {
      housekeeping[asset] = rows[asset];
    } else if ((housekeeping[asset] ?? {}).status === "blocked") {
      continue;
    } else if (asset === "runtime" && Object.keys(runtimeFiles).length > 0) {
      housekeeping[asset] = {
        status: "updated",
        evidence: Object.keys(runtimeFiles).sort(),
        note: "canonical current-generation execution evidence reviewed",
        review_snapshot: summary.snapshot,
      };
    } else if (
      facts.complete &&
      (facts.status === "unchanged" || facts.status === "absent")
    ) {
      housekeeping[asset] = {
        status: "unchanged",
        evidence: ["snapshot"],
        note: review.basis,
        review_snapshot: summary.snapshot,
      };
    } else {
      housekeeping[asset] = {
        status: "pending",
        review_snapshot: summary.snapshot,
      };
    }
  }
  state.maintenance_review = {
    snapshot: summary.snapshot,
    view_ref: view.view_ref,
    basis: review.basis,
    reviewed_all_assets: true,
    utc: utcnow(),
  };
  return { ...summary, review_required: false };
}

function readStdinText(): string {
  return fs.readFileSync(0, "utf8");
}

function read_payload(value: string, label: string): Record<string, any> {
  if (value !== "-") {
    return read_json(resolveMaybe(value));
  }
  let raw = readStdinText();
  if (raw.startsWith("\uFEFF")) raw = raw.slice(1);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new VerificationError(
      `${label} input is not valid JSON: ${(error as Error).message}`,
    );
  }
  if (!isPlainObject(data)) {
    throw new VerificationError(`${label} must be a JSON object`);
  }
  return data;
}

function string_list(value: unknown, name: string, nonempty = false): string[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (item) => typeof item !== "string" || !item.trim() || item.includes("\0"),
    )
  ) {
    throw new VerificationError(`${name} must be an array of nonempty strings`);
  }
  if (nonempty && value.length === 0) {
    throw new VerificationError(`${name} must not be empty`);
  }
  return [...value];
}

function parse_check_spec(
  root: string,
  raw: Record<string, any>,
): Record<string, any> {
  const fields = new Set([
    "schema",
    "id",
    "argv",
    "assertions",
    "inputs",
    "verifiers",
    "kind",
    "cwd",
    "required",
    "expect",
    "min_tests",
  ]);
  const unknown = Object.keys(raw).filter((k) => !fields.has(k));
  if (unknown.length > 0) {
    throw new VerificationError(
      "unknown check fields: " + unknown.sort().join(", "),
    );
  }
  if (
    typeof raw.schema !== "number" ||
    !Number.isInteger(raw.schema) ||
    raw.schema !== 1
  ) {
    throw new VerificationError("check schema must be 1");
  }
  const checkId = raw.id;
  if (typeof checkId !== "string" || !CHECK_ID_RE.test(checkId)) {
    throw new VerificationError(
      "check id must be 1-64 letters, digits, '.', '_' or '-'",
    );
  }
  const argv = raw.argv;
  if (
    !Array.isArray(argv) ||
    argv.length === 0 ||
    argv.some((item) => typeof item !== "string" || item.includes("\0")) ||
    !argv[0].trim()
  ) {
    throw new VerificationError(
      "argv must be a nonempty array of strings with a nonempty executable",
    );
  }
  const assertions = string_list(raw.assertions, "assertions", true);
  const inputs = string_list(raw.inputs, "inputs").map((item) =>
    safe_relative(item, true),
  );
  const verifiers = string_list(raw.verifiers, "verifiers").map((item) =>
    safe_relative(item, true),
  );
  const kind = raw.kind ?? "unit";
  const expect = raw.expect ?? "success";
  const required = raw.required ?? true;
  if (
    !(CHECK_KINDS as readonly string[]).includes(kind) ||
    (expect !== "success" && expect !== "failure") ||
    typeof required !== "boolean"
  ) {
    throw new VerificationError(
      "kind/expect/required must be a supported kind, success|failure, and boolean",
    );
  }
  let cwd = raw.cwd ?? ".";
  if (typeof cwd !== "string" || !cwd.trim() || cwd.includes("\0")) {
    throw new VerificationError("cwd must be a nonempty project-relative string");
  }
  cwd = safe_relative(cwd);
  if (safe_existing(root, cwd) === null || !isDir(path.join(root, cwd))) {
    throw new VerificationError("cwd must resolve to a project directory");
  }
  const minimum = "min_tests" in raw ? raw.min_tests : null;
  if (
    "min_tests" in raw &&
    (typeof minimum !== "number" || !Number.isInteger(minimum) || minimum <= 0)
  ) {
    throw new VerificationError("min_tests must be a positive integer");
  }
  return {
    id: checkId,
    argv: [...argv],
    command: JSON.stringify(argv),
    assertions,
    inputs,
    verifiers,
    cwd,
    kind,
    required,
    expect,
    min_tests: minimum,
    source: "structured",
    defined_utc: utcnow(),
  };
}

export function prepare(
  project: string,
  task: string,
  mode = "edit",
  baseline: string | null = null,
  select = true,
): Record<string, any> {
  const root = project_root(project);
  return withStateLock(state_path(root, task), () => {
    if (mode !== "edit" && mode !== "review" && mode !== "verify") {
      throw new VerificationError("mode must be edit, review, or verify");
    }
    task_slug(task);
    ensure_runtime_ignore(root);
    fs.mkdirSync(state_dir(root), { recursive: true });
    const snapshot = current_snapshot(root);
    if (baseline) {
      snapshot.baseline_ref = baseline;
    }
    const existing = isFile(state_path(root, task));
    const { items, digest: reliabilityDigest } = parse_reliability(root);
    let state: Record<string, any>;
    if (existing) {
      state = load_state(root, task);
      if (state.schema !== SCHEMA) {
        throw new VerificationError(
          "state schema is not supported; start a new task",
        );
      }
      state = migrate_lifecycle(root, task, state);
      if (state.lifecycle.status !== "active") {
        return {
          ok: true,
          task,
          mode: state.mode,
          stage: state.stage,
          resumed: false,
          explicit_resume_required: true,
          lifecycle: state.lifecycle,
          checks: Object.keys(state.checks).sort(),
        };
      }
      state.housekeeping ??= {};
      for (const asset of ASSET_CLASSES) {
        state.housekeeping[asset] ??= { status: "pending" };
      }
    } else {
      state = {
        schema: SCHEMA,
        lifecycle_version: LIFECYCLE_VERSION,
        lifecycle: new_lifecycle(),
        task,
        project: root,
        mode,
        stage: "active",
        created_utc: utcnow(),
        baseline: snapshot,
        checks: {},
        executions: [],
        observations: [],
        selection: { changed: [], selected: [], skipped: [] },
        housekeeping: default_housekeeping(),
        attempts: { continuations: 0 },
        limits: { doc_bytes: 262144, snapshot_files: 5000 },
        completion: {
          status: "incomplete",
          reasons: ["task not finished"],
          utc: null,
        },
      };
    }
    const assetFacts = maintenance_asset_facts(root, state);
    state.inventory = inventory_project(root, task, assetFacts);
    if (!existing) {
      state.baseline.maintenance_assets = assetFacts;
    }
    if (!("trusted_reliability" in state.baseline)) {
      const trusted: Record<string, string> = {};
      for (const item of items) {
        trusted[item.id] = item_digest(item);
      }
      state.baseline.trusted_reliability = trusted;
    }
    if (!("reliability_digest" in state.baseline)) {
      state.baseline.reliability_digest = reliabilityDigest;
    }
    if (!("trusted_rules" in state.baseline)) {
      const trustedRules: Record<string, string | null> = {};
      for (const rel of ["AGENTS.md", "CLAUDE.md", "REVIEW.md"]) {
        const full = path.join(root, rel);
        trustedRules[rel] = isFile(full) ? sha_file(full) : null;
      }
      state.baseline.trusted_rules = trustedRules;
    }
    if (select && mode === "edit") {
      state.selection = select_from_reliability(root, state, items, snapshot);
    }
    if (state.mode === "review" && mode === "edit") {
      state.mode = "edit";
    }
    save_state(root, task, state);
    return {
      ok: true,
      task,
      mode: state.mode,
      stage: state.stage,
      resumed: existing,
      baseline: {
        git_head: state.baseline.git_head ?? null,
        dirty_count: state.baseline.dirty_count ?? 0,
        digest: state.baseline.digest ?? null,
      },
      inventory: state.inventory,
      selection: state.selection,
      checks: Object.keys(state.checks).sort(),
      maintenance: maintenance_summary(root, state, assetFacts),
    };
  });
}

function define_check(
  root: string,
  task: string,
  checkId: string,
  command: string,
  options: {
    kind?: string;
    assertions?: string[];
    inputs?: string[];
    verifiers?: string[];
    cwd?: string;
    required?: boolean;
    expect?: string;
    source?: string;
    min_tests?: number | null;
  } = {},
): Record<string, any> {
  return withStateLock(state_path(root, task), () => {
    const kind = options.kind ?? "unit";
    const expect = options.expect ?? "success";
    const required = options.required ?? true;
    const source = options.source ?? "agent";
    const minTests = options.min_tests ?? null;
    if (!CHECK_ID_RE.test(checkId || "")) {
      throw new VerificationError(
        "check id must be 1-64 characters: letters, digits, '.', '_' or '-'",
      );
    }
    if (!(CHECK_KINDS as readonly string[]).includes(kind)) {
      throw new VerificationError(`kind must be one of: ${CHECK_KINDS.join(", ")}`);
    }
    if (expect !== "success" && expect !== "failure") {
      throw new VerificationError("expect must be success or failure");
    }
    if (
      minTests !== null &&
      (typeof minTests !== "number" || !Number.isInteger(minTests) || minTests <= 0)
    ) {
      throw new VerificationError("min_tests must be a positive integer");
    }
    const cleanCmd = String(command ?? "").trim();
    if (!cleanCmd) {
      throw new VerificationError("check command is empty");
    }
    const assertions = (options.assertions ?? [])
      .map((v) => String(v).trim())
      .filter(Boolean);
    if (assertions.length === 0) {
      throw new VerificationError(
        "at least one assertion is required; a check without an assertion is not proof",
      );
    }
    const inputs = (options.inputs ?? []).map((v) => safe_relative(v, true));
    const verifiers = (options.verifiers ?? []).map((v) => safe_relative(v, true));
    const cwd = safe_relative(options.cwd || ".");
    const state = load_state(root, task);
    const previous = state.checks[checkId];
    state.checks[checkId] = {
      id: checkId,
      command: cleanCmd,
      cwd,
      kind,
      required: Boolean(required),
      expect,
      assertions,
      inputs,
      verifiers,
      source,
      min_tests: minTests,
      defined_utc: utcnow(),
    };
    save_state(root, task, state);
    const versions = compute_versions(root, state.checks[checkId]);
    return {
      ok: true,
      task,
      check: checkId,
      replaced: previous !== undefined,
      input_version: versions.input_version,
      verifier_version: versions.verifier_version,
      input_missing: versions.input_missing,
      verifier_missing: versions.verifier_missing,
    };
  });
}

function select_checks(root: string, task: string): Record<string, any> {
  return withStateLock(state_path(root, task), () => {
    const state = load_state(root, task);
    const { items } = parse_reliability(root);
    const snapshot = current_snapshot(root);
    const selection = select_from_reliability(root, state, items, snapshot);
    state.selection = selection;
    save_state(root, task, state);
    return {
      ok: true,
      task,
      changed: selection.changed,
      selected: selection.selected,
      skipped: selection.skipped,
      checks: Object.keys(state.checks).sort(),
    };
  });
}

function detect_zero_tests(output: string): boolean {
  return ZERO_TESTS_RE.test(output || "");
}

function executed_test_count(
  output: string,
): { count: number | null; basis: string } {
  const text = (output || "").replace(ANSI_RE, "");
  const summaries: Array<{ count: number; basis: string }> = [];
  const unittestRuns: number[] = [];
  const mocha: Array<[number, string]> = [];
  const go: string[] = [];
  const nodeRuns: Record<string, number> = {};
  let nodeDuplicate = false;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^=+|=+$/g, "").trim();

    let match = /^Ran (\d+) tests? in .+$/.exec(line);
    if (match) {
      unittestRuns.push(Number(match[1]));
      continue;
    }
    match = /^test result: .+?\. (\d+) passed; (\d+) failed;/.exec(line);
    if (match) {
      summaries.push({
        count: Number(match[1]) + Number(match[2]),
        basis: "Rust executed summary",
      });
      continue;
    }
    if (line.startsWith("Tests:")) {
      const counts = [
        ...line.matchAll(/(\d+)\s+(passed|failed|skipped|todo|total)\b/g),
      ];
      if (counts.length > 0 && counts.some((m) => m[2] !== "total")) {
        const totalExec = counts
          .filter((m) => m[2] === "passed" || m[2] === "failed")
          .reduce((acc, m) => acc + Number(m[1]), 0);
        summaries.push({
          count: totalExec,
          basis: "Jest executed summary excluding skipped/todo",
        });
      }
      continue;
    }
    match = /^Tests\s+(.+)$/.exec(line);
    if (match) {
      const counts = [
        ...match[1].matchAll(/(\d+)\s+(passed|failed|skipped|todo)\b/g),
      ];
      const total = /\((\d+)\)\s*$/.exec(match[1]);
      if (counts.length > 0) {
        const sumAll = counts.reduce((acc, m) => acc + Number(m[1]), 0);
        if (total && sumAll !== Number(total[1])) {
          return { count: null, basis: "inconsistent Vitest terminal counts" };
        }
        const totalExec = counts
          .filter((m) => m[2] === "passed" || m[2] === "failed")
          .reduce((acc, m) => acc + Number(m[1]), 0);
        summaries.push({
          count: totalExec,
          basis: "Vitest executed summary excluding skipped/todo",
        });
        continue;
      }
    }
    if (/\bin\s+\d[\d.]*s\s*$/.test(line)) {
      const counts = [
        ...line.matchAll(
          /(\d+)\s+(passed|failed|errors?|xfailed|xpassed|skipped|deselected)\b/g,
        ),
      ];
      if (counts.length > 0) {
        const totalExec = counts
          .filter((m) => m[2] !== "skipped" && m[2] !== "deselected")
          .reduce((acc, m) => acc + Number(m[1]), 0);
        summaries.push({
          count: totalExec,
          basis: "pytest executed summary excluding skipped/deselected",
        });
        continue;
      }
    }
    if (/^no tests ran in [\d.]+s$/.test(line)) {
      summaries.push({ count: 0, basis: "pytest zero executed summary" });
      continue;
    }
    match = /^(\d+)\s+(passing|failing)(?:\s+\(.+\))?$/.exec(line);
    if (match) {
      mocha.push([Number(match[1]), match[2]]);
    }
    if (/^--- (?:PASS|FAIL): \S+/.test(raw)) {
      go.push(raw);
    }
    const nodeMatch = /^[ℹ#]\s+(tests|pass|fail|cancelled|skipped|todo)\s+(\d+)$/.exec(
      line,
    );
    if (nodeMatch) {
      const key = nodeMatch[1];
      if (key in nodeRuns) {
        nodeDuplicate = true;
      }
      nodeRuns[key] = Number(nodeMatch[2]);
    }
  }

  if (unittestRuns.length > 0) {
    if (unittestRuns.length !== 1) {
      return {
        count: null,
        basis: "ambiguous multiple unittest executed summaries",
      };
    }
    let actual = unittestRuns[0];
    const statuses = [...text.matchAll(/^(?:OK|FAILED)\b[^\n]*$/gm)].map(
      (m) => m[0],
    );
    if (statuses.length > 1) {
      return { count: null, basis: "ambiguous unittest terminal statuses" };
    }
    if (/^[ \t]+\S.*\.\.\. skipped\b/m.test(text)) {
      return {
        count: null,
        basis: "unittest skipped subtests make executed count uncertain",
      };
    }
    if (statuses.length > 0) {
      const statusMatch = /^(OK|FAILED)(?:\s+\((.*)\))?$/.exec(
        statuses[0].trim(),
      );
      if (!statusMatch) {
        return { count: null, basis: "unrecognized unittest terminal status" };
      }
      const counts: Record<string, number> = {};
      const items = statusMatch[2] ? statusMatch[2].split(",") : [];
      for (const item of items) {
        const countMatch =
          /^\s*(skipped|errors|failures|expected failures|unexpected successes)=(\d+)\s*$/.exec(
            item,
          );
        if (!countMatch || countMatch[1] in counts) {
          return { count: null, basis: "unrecognized unittest terminal counts" };
        }
        counts[countMatch[1]] = Number(countMatch[2]);
      }
      const failed =
        (counts.errors ?? 0) +
        (counts.failures ?? 0) +
        (counts["unexpected successes"] ?? 0);
      const sumCounts = Object.values(counts).reduce((a, b) => a + b, 0);
      if (
        sumCounts > actual ||
        (statusMatch[1] === "OK" && failed > 0) ||
        (statusMatch[1] === "FAILED" && failed === 0)
      ) {
        return { count: null, basis: "inconsistent unittest terminal counts" };
      }
      actual -= counts.skipped ?? 0;
    } else if (/\.\.\. skipped\b/.test(text)) {
      return { count: null, basis: "unittest skips lack a terminal count" };
    }
    summaries.push({
      count: actual,
      basis: "unittest executed summary excluding skipped tests",
    });
  }

  if (mocha.length > 0) {
    const labels = new Set(mocha.map(([, label]) => label));
    if (labels.size !== mocha.length) {
      return { count: null, basis: "ambiguous multiple Mocha executed summaries" };
    }
    summaries.push({
      count: mocha.reduce((acc, [n]) => acc + n, 0),
      basis: "Mocha passing/failing summary",
    });
  }

  if (go.length > 0 && /^(?:PASS|FAIL)\s*$/m.test(text)) {
    summaries.push({
      count: go.length,
      basis: "Go completed top-level test results",
    });
  }

  if ("tests" in nodeRuns && "pass" in nodeRuns && "fail" in nodeRuns) {
    if (nodeDuplicate) {
      return {
        count: null,
        basis: "ambiguous multiple Node test runner summaries",
      };
    }
    const accounted =
      nodeRuns.pass +
      nodeRuns.fail +
      (nodeRuns.cancelled ?? 0) +
      (nodeRuns.skipped ?? 0) +
      (nodeRuns.todo ?? 0);
    if (accounted !== nodeRuns.tests) {
      return { count: null, basis: "inconsistent Node test runner counts" };
    }
    summaries.push({
      count: nodeRuns.pass + nodeRuns.fail,
      basis: "Node test runner executed summary excluding skipped/todo/cancelled",
    });
  }

  if (summaries.length === 1) {
    return summaries[0];
  }
  if (summaries.length > 1) {
    return { count: null, basis: "ambiguous multiple executed summaries" };
  }
  return { count: null, basis: "no recognized executed test summary" };
}

function minimum_reason(
  check: Record<string, any>,
  actual: number | null,
): string | null {
  const minimum = check.min_tests;
  if (minimum === null || minimum === undefined) return null;
  if (typeof minimum !== "number" || !Number.isInteger(minimum) || minimum <= 0) {
    return "invalid_min_tests";
  }
  if (actual === null) return "unknown_test_count";
  return actual < minimum ? `${actual}<${minimum}` : null;
}

function reported_test_failure(output: string): boolean {
  const text = (output || "").replace(ANSI_RE, "");
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^=+|=+$/g, "").trim();
    if (/^FAILED(?:\s+\(|$)/.test(line) || /^--- FAIL: /.test(line)) {
      return true;
    }
    if (/^FAIL(?:\s|$)/.test(line)) {
      return true;
    }
    if (
      /^(?:Tests:|Tests\s+|Test Files\s+)/.test(line) &&
      /\b[1-9]\d*\s+failed\b/.test(line)
    ) {
      return true;
    }
    if (/^[1-9]\d*\s+failing(?:\s+\(.+\))?$/.test(line)) {
      return true;
    }
    if (
      /\bin\s+\d[\d.]*s\s*$/.test(line) &&
      /\b[1-9]\d*\s+(?:failed|errors?)\b/.test(line)
    ) {
      return true;
    }
    if (
      /^test result: /.test(line) &&
      /\b[1-9]\d*\s+failed;/.test(line)
    ) {
      return true;
    }
    if (/^[ℹ#]\s+fail\s+[1-9]\d*$/.test(line)) {
      return true;
    }
  }
  return false;
}

function classify(
  check: Record<string, any>,
  exitCode: number | null,
  output: string,
): string {
  const expect = check.expect ?? "success";
  if (expect === "failure") {
    if (exitCode === null) return "unknown";
    return exitCode !== 0 ? "expected_failure" : "unexpected_success";
  }
  if (exitCode === null) return "unknown";
  if (reported_test_failure(output)) return "product_failure";
  if (exitCode === 0) {
    const { count: actual } = executed_test_count(output);
    if (minimum_reason(check, actual)) {
      return actual === 0
        ? "no_tests"
        : actual === null
          ? "unknown"
          : "insufficient_tests";
    }
    return detect_zero_tests(output) ? "no_tests" : "passed";
  }
  const lowered = (output || "").toLowerCase();
  if (ENV_SIGNALS.some((signal) => lowered.includes(signal))) {
    return "environment";
  }
  if (TOOL_SIGNALS.some((signal) => lowered.includes(signal))) {
    return "tool";
  }
  return "unknown";
}

function evidence_dir(
  root: string,
  task: string,
  state: Record<string, any>,
): string {
  const version = String((state.baseline ?? {}).digest || "nosnapshot").slice(
    0,
    12,
  );
  const folder = path.join(evidence_root(root), task_slug(task), version);
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

function write_evidence(
  folder: string,
  index: number,
  checkId: string,
  stdout: string,
  stderr: string,
  record: Record<string, any>,
): { stdout: string; stderr: string; record: string } {
  const stem = `${String(index).padStart(3, "0")}-${checkId.replace(/[^A-Za-z0-9._-]+/g, "-")}`;
  const stdoutPath = path.join(folder, `${stem}.stdout.txt`);
  const stderrPath = path.join(folder, `${stem}.stderr.txt`);
  const recordPath = path.join(folder, `${stem}.json`);
  fs.writeFileSync(stdoutPath, stdout || "", "utf8");
  fs.writeFileSync(stderrPath, stderr || "", "utf8");
  fs.writeFileSync(recordPath, canonicalJson(record, 2) + "\n", "utf8");
  return { stdout: stdoutPath, stderr: stderrPath, record: recordPath };
}

function runner_plan(
  argv: string[],
  workdir: string,
): { argv: string[]; tools: string[] } {
  const requested = argv[0];
  let resolved: string | null;
  if (requested.includes("/") || requested.includes("\\")) {
    const candidate = path.isAbsolute(requested)
      ? requested
      : path.join(workdir, requested);
    resolved = resolveMaybe(candidate);
  } else {
    resolved = which(requested);
  }
  const isWin = process.platform === "win32";
  if (
    isWin &&
    resolved === null &&
    ["npm", "npx", "npm.cmd", "npx.cmd"].includes(requested.toLowerCase())
  ) {
    throw new VerificationError(
      `Windows literal argv cannot find ${requested}; use the node.exe interpreter and its npm/npx CLI script`,
    );
  }
  const executable = resolved ?? requested;
  const tool = path.isAbsolute(executable)
    ? executable
    : path.join(workdir, executable);
  if (!isWin) {
    return { argv: [...argv], tools: [resolveMaybe(tool)] };
  }
  const ext = path.extname(executable).toLowerCase();
  if (ext !== ".cmd" && ext !== ".bat") {
    return { argv: [executable, ...argv.slice(1)], tools: [resolveMaybe(tool)] };
  }
  const baseLower = path.basename(executable).toLowerCase();
  if (baseLower === "npm.cmd" || baseLower === "npx.cmd") {
    const stemLower = baseLower.slice(0, -4);
    const parentDir = path.dirname(executable);
    const script = path.join(
      parentDir,
      "node_modules",
      "npm",
      "bin",
      `${stemLower}-cli.js`,
    );
    let nodeExe = path.join(parentDir, "node.exe");
    if (!isFile(nodeExe)) {
      nodeExe = which("node.exe") ?? "";
    }
    if (isFile(script) && nodeExe && isFile(nodeExe)) {
      return {
        argv: [nodeExe, script, ...argv.slice(1)],
        tools: [
          resolveMaybe(tool),
          resolveMaybe(nodeExe),
          resolveMaybe(script),
          path.join(path.dirname(path.dirname(script)), "package.json"),
        ],
      };
    }
    throw new VerificationError(
      `Windows literal argv needs a real node.exe interpreter and ${script}; provide their explicit paths`,
    );
  }
  throw new VerificationError(
    `Windows literal argv cannot launch batch script ${executable}; use its real interpreter and script directly`,
  );
}

function execute_check(
  root: string,
  task: string,
  checkId: string,
  definition: Record<string, any> | null = null,
): Record<string, any> {
  let ctx!: Record<string, any>;
  let check!: Record<string, any>;
  let versions!: Record<string, any>;

  withStateLock(state_path(root, task), () => {
    const state = load_state(root, task);
    ctx = execution_context(root, state);
    if (definition !== null) {
      state.checks[checkId] = definition;
      save_state(root, task, state);
    }
    check = state.checks[checkId];
    if (!check) {
      throw new VerificationError(`check is not defined: ${checkId}`);
    }
    versions = compute_versions(root, check);
  });

  const workdir = resolveMaybe(path.join(root, check.cwd ?? "."));
  if (!isDir(workdir)) {
    throw new VerificationError(`check cwd does not exist: ${workdir}`);
  }
  const executedArgv = "argv" in check ? runner_plan(check.argv, workdir).argv : null;
  const started = utcnow();
  const before = performance.now();
  const span = crypto.randomUUID().replaceAll("-", "");
  trace_event(root, "check.started", {
    span_id: span,
    task_id: task,
    session_id: ctx.session_id,
    turn_id: ctx.turn_id,
    generation: ctx.generation,
    command_digest: sha_text(check.command),
    command_ref: "check:" + checkId,
  });

  let timedOut = false;
  let exitCode: number;
  let stdout = "";
  let stderr = "";
  const timeoutMs = Number(check.timeout || 600) * 1000;

  const done =
    executedArgv !== null
      ? spawnSync(executedArgv[0], executedArgv.slice(1), {
          cwd: workdir,
          shell: false,
          encoding: "utf8",
          timeout: timeoutMs,
          maxBuffer: 64 * 1024 * 1024,
          windowsHide: true,
        })
      : spawnSync(check.command, {
          cwd: workdir,
          shell: true,
          encoding: "utf8",
          timeout: timeoutMs,
          maxBuffer: 64 * 1024 * 1024,
          windowsHide: true,
        });

  if (done.error) {
    const err = done.error as NodeJS.ErrnoException;
    if (err.code === "ETIMEDOUT") {
      timedOut = true;
      exitCode = 124;
      stdout = done.stdout ?? "";
      stderr = (done.stderr ?? "") + "\ncheck timed out";
    } else {
      exitCode = 127;
      stdout = "";
      stderr = err.message;
    }
  } else {
    exitCode = done.status !== null ? done.status : done.signal ? 128 : 1;
    stdout = done.stdout ?? "";
    stderr = done.stderr ?? "";
  }

  const durationMs = Math.trunc(performance.now() - before);
  const output = (stdout || "") + "\n" + (stderr || "");
  const classification = timedOut
    ? "environment"
    : classify(check, exitCode, output);
  const { count: actualTests, basis: countBasis } = executed_test_count(output);
  const record: Record<string, any> = {
    ...ctx,
    task,
    check: checkId,
    command: check.command,
    cwd: check.cwd ?? ".",
    started_utc: started,
    finished_utc: utcnow(),
    exit_code: exitCode,
    timed_out: timedOut,
    duration_ms: durationMs,
    class: classification,
    actual_tests: actualTests,
    test_count_basis: countBasis,
    assertions: check.assertions ?? [],
    input_version: versions.input_version,
    verifier_version: versions.verifier_version,
    inputs: versions.inputs,
    verifiers: versions.verifiers,
    input_missing: versions.input_missing,
    verifier_missing: versions.verifier_missing,
    output_digest: sha_text(output),
  };
  if ("argv" in check) {
    record.argv = check.argv;
    record.executed_argv = executedArgv;
  }

  let late = false;
  let index = 0;
  let execution!: Record<string, any>;
  let finalState!: Record<string, any>;

  withStateLock(state_path(root, task), () => {
    const state = load_state(root, task);
    const lifecycle = state.lifecycle ?? new_lifecycle();
    const currentCheck = state.checks[checkId] ?? {};
    const compareKeys = [
      "command",
      "argv",
      "cwd",
      "kind",
      "required",
      "expect",
      "assertions",
      "inputs",
      "verifiers",
      "min_tests",
      "timeout",
      "environment_tracking",
    ];
    late =
      lifecycle.status !== "active" ||
      lifecycle.generation !== ctx.generation ||
      compareKeys.some((key) => !deepEqual(check[key], currentCheck[key]));
    record.late = late;
    index = state.executions.length + 1;
    const paths = write_evidence(
      evidence_dir(root, task, state),
      index,
      checkId,
      stdout || "",
      stderr || "",
      record,
    );
    execution = {
      ...record,
      index,
      check: checkId,
      kind: check.kind,
      expect: check.expect ?? "success",
      source: "runner",
      trusted_exit: true,
      evidence: {
        stdout: rel_posix(root, paths.stdout),
        stderr: rel_posix(root, paths.stderr),
        record: rel_posix(root, paths.record),
      },
      output_tail: output.slice(-4000),
    };
    state.executions.push(execution);
    if (!late) {
      if (state.mode === "edit") {
        state.stage = "awaiting_housekeeping";
      } else if (state.mode === "verify") {
        state.stage = "verified";
      }
      state.completion = {
        status: "incomplete",
        reasons: ["task not finished"],
        utc: null,
      };
    }
    save_state(root, task, state);
    finalState = state;
  });

  trace_event(root, "check.finished", {
    span_id: span,
    task_id: task,
    session_id: ctx.session_id,
    turn_id: ctx.turn_id,
    generation: ctx.generation,
    command_ref: "check:" + checkId,
    status: late ? "late" : classification,
    execution_id: `${task}/${index}`,
    evidence_refs: Object.values(execution.evidence),
    exit_code: exitCode,
    tests_total: actualTests,
    duration_ms: durationMs,
  });

  return {
    ok: classification === "passed",
    task,
    check: checkId,
    generation: ctx.generation,
    late,
    class: classification,
    exit_code: exitCode,
    duration_ms: durationMs,
    evidence: execution.evidence,
    input_version: versions.input_version,
    verifier_version: versions.verifier_version,
    input_missing: versions.input_missing,
    verifier_missing: versions.verifier_missing,
    actual_tests: actualTests,
    test_count_basis: countBasis,
    maintenance: maintenance_summary(root, finalState),
  };
}

function observe(
  root: string,
  task: string,
  payload: Record<string, any>,
): Record<string, any> {
  return withStateLock(state_path(root, task), () => {
    if (!isFile(state_path(root, task))) {
      prepare(root, task, "edit", null, false);
    }
    const state = load_state(root, task);
    const lifecycle = state.lifecycle ?? new_lifecycle();
    const ctx: Record<string, any> = {
      session_id:
        "session_id" in payload
          ? payload.session_id
          : (state.scope ?? {}).session_id,
      turn_id:
        "turn_id" in payload ? payload.turn_id : (state.scope ?? {}).turn_id,
      generation:
        "generation" in payload ? payload.generation : lifecycle.generation,
    };
    const late =
      lifecycle.status !== "active" || ctx.generation !== lifecycle.generation;
    const command = String(payload.command ?? "").trim();
    const output = String(payload.output ?? "");
    const cwd = String(payload.cwd ?? ".");
    const eventId = String(payload.event_id ?? "").trim();
    const rawExit = payload.exit_code;
    let exitCode: number | null = null;
    if (typeof rawExit === "number" && Number.isFinite(rawExit)) {
      exitCode = Math.trunc(rawExit);
    } else if (
      typeof rawExit === "string" &&
      /^-?\d+$/.test(rawExit.trim())
    ) {
      exitCode = Number.parseInt(rawExit.trim(), 10);
    }
    const exitTrusted = Boolean(
      "exit_trusted" in payload ? payload.exit_trusted : exitCode !== null,
    );
    const normalized = command.split(/\s+/).filter(Boolean).join(" ");
    let check: Record<string, any> | null = null;
    for (const candidate of Object.values(state.checks) as Record<string, any>[]) {
      if (
        String(candidate.command ?? "")
          .split(/\s+/)
          .filter(Boolean)
          .join(" ") === normalized
      ) {
        check = candidate;
        break;
      }
    }
    const outputDigest = sha_text(output);
    if (eventId) {
      for (const existing of [
        ...(state.observations ?? []),
        ...(state.executions ?? []),
      ]) {
        if (existing.event_id === eventId) {
          return { ok: true, task, deduplicated: true, event_id: eventId };
        }
      }
    }
    const recent = [
      ...(state.observations ?? []).slice(-5),
      ...(state.executions ?? []).slice(-5),
    ];
    for (const existing of recent) {
      if (
        existing.command === command &&
        existing.exit_code === exitCode &&
        existing.output_digest === outputDigest
      ) {
        return { ok: true, task, deduplicated: true };
      }
    }
    if (check !== null) {
      const versions = compute_versions(root, check);
      const folder = evidence_dir(root, task, state);
      const index = state.executions.length + 1;
      const classification = classify(check, exitCode, output);
      const record: Record<string, any> = {
        ...ctx,
        late,
        task,
        check: check.id,
        command,
        cwd,
        started_utc: null,
        finished_utc: utcnow(),
        exit_code: exitCode,
        timed_out: false,
        duration_ms: null,
        class: classification,
        assertions: check.assertions ?? [],
        input_version: versions.input_version,
        verifier_version: versions.verifier_version,
        inputs: versions.inputs,
        verifiers: versions.verifiers,
        input_missing: versions.input_missing,
        verifier_missing: versions.verifier_missing,
        output_digest: outputDigest,
        source: "host-observation",
        trusted_exit: exitTrusted,
        event_id: eventId || null,
      };
      const paths = write_evidence(folder, index, check.id, output, "", record);
      const execution: Record<string, any> = {
        ...record,
        index,
        check: check.id,
        kind: check.kind,
        expect: check.expect ?? "success",
        source: "host-observation",
        trusted_exit: exitTrusted,
        evidence: {
          stdout: rel_posix(root, paths.stdout),
          stderr: rel_posix(root, paths.stderr),
          record: rel_posix(root, paths.record),
        },
        output_tail: output.slice(-4000),
      };
      state.executions.push(execution);
      if (!late) {
        if (state.mode === "edit") {
          state.stage = "awaiting_housekeeping";
        }
        state.completion = {
          status: "incomplete",
          reasons: ["task not finished"],
          utc: null,
        };
      }
      save_state(root, task, state);
      return {
        ok: true,
        task,
        check: check.id,
        class: classification,
        execution: index,
        evidence: execution.evidence,
      };
    }
    const observation = {
      ...ctx,
      late,
      command,
      cwd,
      exit_code: exitCode,
      class: classify({ expect: "success" }, exitCode, output),
      output_digest: outputDigest,
      output_tail: output.slice(-2000),
      event_id: eventId || null,
      source: "host-observation",
      trusted_exit: exitTrusted,
      observed_utc: utcnow(),
    };
    const observations = [...(state.observations ?? []), observation];
    state.observations = observations.slice(-50);
    save_state(root, task, state);
    return { ok: true, task, observed: true, class: observation.class };
  });
}

function evidence_valid(
  root: string,
  state: Record<string, any>,
  value: string,
): boolean {
  const text = String(value ?? "");
  if (text.startsWith("check:")) {
    return text.slice(6) in (state.checks ?? {});
  }
  if (text.startsWith("run:")) {
    const raw = text.slice(4);
    if (!/^-?\d+$/.test(raw)) return false;
    const index = Number.parseInt(raw, 10);
    return index >= 1 && index <= (state.executions ?? []).length;
  }
  if (text === "snapshot") {
    return Boolean((state.baseline ?? {}).digest);
  }
  return safe_existing(root, text) !== null;
}

function dispose(
  root: string,
  task: string,
  asset: string,
  assetStatus: string,
  evidenceRaw: string[],
  noteRaw = "",
): Record<string, any> {
  return withStateLock(state_path(root, task), () => {
    if (!(ASSET_CLASSES as readonly string[]).includes(asset)) {
      throw new VerificationError(
        `asset must be one of: ${ASSET_CLASSES.join(", ")}`,
      );
    }
    if (!(ASSET_STATUSES as readonly string[]).includes(assetStatus)) {
      throw new VerificationError(
        `status must be one of: ${ASSET_STATUSES.join(", ")}`,
      );
    }
    const state = load_state(root, task);
    state.housekeeping ??= default_housekeeping();
    let evidence = evidenceRaw.map((v) => String(v).trim()).filter(Boolean);
    let note = noteRaw;
    const record = state.housekeeping[asset] ?? {};
    if (
      (assetStatus === "updated" || assetStatus === "unchanged") &&
      evidence.length === 0
    ) {
      const inventory = (state.inventory ?? {})[asset] ?? {};
      if ((inventory.count ?? 0) === 0) {
        evidence = [rel_posix(root, state_path(root, task))];
        note = (note ? note + "; " : "") + "asset class absent at dispose time";
      } else {
        throw new VerificationError(
          `status ${assetStatus} for ${asset} needs --evidence`,
        );
      }
    }
    if (assetStatus === "blocked" && !note) {
      throw new VerificationError(
        "blocked status needs --note with the concrete blocker",
      );
    }
    for (const item of evidence) {
      if (!evidence_valid(root, state, item)) {
        throw new VerificationError(`evidence does not resolve: ${item}`);
      }
    }
    if (
      record.status === assetStatus &&
      (record.note ?? "") === note &&
      deepEqual(record.evidence ?? [], evidence)
    ) {
      return { ok: true, task, asset, status: assetStatus, unchanged: true };
    }
    state.housekeeping[asset] = {
      status: assetStatus,
      evidence,
      note,
      utc: utcnow(),
    };
    if (state.mode === "edit") {
      state.stage = "awaiting_housekeeping";
    }
    save_state(root, task, state);
    return { ok: true, task, asset, status: assetStatus, evidence };
  });
}

function local_refs(filePath: string): string[] {
  const text = fs.readFileSync(filePath, "utf8");
  const refs: string[] = [];
  for (const match of text.matchAll(LINK_RE)) {
    let target = match[1].trim();
    if (
      target.startsWith("http://") ||
      target.startsWith("https://") ||
      target.startsWith("mailto:") ||
      target.startsWith("#") ||
      target.startsWith("/")
    ) {
      continue;
    }
    target = target.split("#", 1)[0].trim();
    if (target) refs.push(target);
  }
  for (const match of text.matchAll(INLINE_REF_RE)) {
    const target = match[1];
    if (target.includes("<") || target.includes(">")) continue;
    refs.push(target);
  }
  return refs;
}

function validate_state(
  root: string,
  state: Record<string, any>,
  maintenanceArg: Record<string, any> | null = null,
  inspectionArg: Record<string, any> | null = null,
): Record<string, any> {
  const inspection = inspectionArg ?? project_inspection(root, [state]);
  const reasons: string[] = [];
  const mode = state.mode;
  const checks: Record<string, any> = state.checks ?? {};
  const executions: Record<string, any>[] = state.executions ?? [];
  const lifecycle = state.lifecycle ?? new_lifecycle();
  if (!migration_ready(root, state)) {
    reasons.push("lifecycle_migration_incomplete");
  }
  if (lifecycle.status !== "active" && lifecycle.reason !== "verified_complete") {
    reasons.push(`lifecycle_${lifecycle.status}:${String(lifecycle.reason)}`);
  }
  if (state.schema !== SCHEMA) {
    reasons.push("unsupported_schema");
  }
  if (mode !== "edit" && mode !== "review" && mode !== "verify") {
    reasons.push("unknown_mode");
  }
  if (!(state.baseline ?? {}).digest) {
    reasons.push("missing_baseline_snapshot");
  }
  const latest: Record<string, Record<string, any>> = {};
  const trustedLatest: Record<string, Record<string, any>> = {};
  for (const execution of executions) {
    if (
      (execution.generation ?? 0) !== lifecycle.generation ||
      execution.late
    ) {
      continue;
    }
    const cid = execution.check ?? "";
    latest[cid] = execution;
    if ((execution.source ?? "runner") === "runner") {
      trustedLatest[cid] = execution;
    }
  }
  const checkSummary: Record<string, any> = {};
  for (const [cid, check] of Object.entries(checks)) {
    if (!check.assertions || check.assertions.length === 0) {
      reasons.push(`no_assertions:${cid}`);
    }
    const versions = compute_versions(root, check, inspection);
    for (const missing of versions.input_missing) {
      reasons.push(`missing_input:${cid}:${missing}`);
    }
    for (const missing of versions.verifier_missing) {
      reasons.push(`missing_verifier:${cid}:${missing}`);
    }
    const execution = trustedLatest[cid];
    const latestExecution = latest[cid];
    checkSummary[cid] = {
      required: Boolean(check.required ?? true),
      kind: check.kind,
      latest_class: latestExecution ? latestExecution.class : null,
      trusted_class: execution ? execution.class : null,
      execution_index: execution ? execution.index : null,
      input_version: versions.input_version,
      verifier_version: versions.verifier_version,
    };
    if (
      check.min_tests !== null &&
      check.min_tests !== undefined &&
      execution !== undefined
    ) {
      const output = trusted_execution_output(root, execution);
      const { count: actual, basis } =
        output !== null
          ? executed_test_count(output)
          : { count: null, basis: "untrusted or missing execution output" };
      checkSummary[cid].actual_tests = actual;
      checkSummary[cid].test_count_basis = basis;
      checkSummary[cid].min_tests = check.min_tests;
      const minimum = minimum_reason(check, actual);
      if ((check.required ?? true) && minimum) {
        reasons.push(`min_tests:${cid}:${minimum}`);
      }
    }
    if (!(check.required ?? true)) continue;
    if (!execution) {
      if (latestExecution) {
        reasons.push(`untrusted_execution:${cid}`);
      } else {
        reasons.push(`missing_execution:${cid}`);
      }
      continue;
    }
    if (execution.class !== "passed") {
      reasons.push(`check_${execution.class ?? "unknown"}:${cid}`);
    }
    if (execution.input_version !== versions.input_version) {
      reasons.push(`stale_input:${cid}`);
    }
    if (execution.verifier_version !== versions.verifier_version) {
      reasons.push(`stale_verifier:${cid}`);
    }
    const evidence = execution.evidence ?? {};
    for (const key of ["stdout", "stderr", "record"]) {
      const val = evidence[key];
      if (!val) {
        reasons.push(`missing_evidence:${cid}:${key}`);
      } else if (safe_existing(root, val) === null) {
        reasons.push(`bad_evidence:${cid}:${key}`);
      }
    }
  }
  if ((mode === "edit" || mode === "verify") && Object.keys(checks).length === 0) {
    reasons.push("no_checks_defined");
  }
  if (
    (mode === "edit" || mode === "verify") &&
    Object.keys(checks).length > 0 &&
    !Object.values(checks).some((c) => Boolean(c.required ?? true))
  ) {
    reasons.push("no_required_checks");
  }
  const housekeeping: Record<string, any> = state.housekeeping ?? {};
  const maintenance =
    maintenanceArg ?? maintenance_summary(root, state, null, inspection);
  if ((mode === "edit" || mode === "verify") && "maintenance_review" in state) {
    const view = maintenance_view(root, state, null, inspection);
    if (view.review_required) {
      reasons.push("housekeeping_review_stale");
    }
  }
  if (mode === "edit") {
    if (
      Object.values(housekeeping).some(
        (row: any) =>
          row.review_snapshot && row.review_snapshot !== maintenance.snapshot,
      )
    ) {
      reasons.push("housekeeping_review_stale");
    }
    for (const asset of ASSET_CLASSES) {
      const record = housekeeping[asset];
      const recStatus = record?.status;
      if (!record || recStatus === undefined || recStatus === null || recStatus === "pending") {
        reasons.push(`housekeeping_pending:${asset}`);
        continue;
      }
      if (recStatus === "blocked") {
        reasons.push(`housekeeping_blocked:${asset}`);
      } else if (recStatus !== "updated" && recStatus !== "unchanged") {
        reasons.push(`housekeeping_invalid:${asset}`);
      }
      const evidence: string[] = record.evidence ?? [];
      if (
        (recStatus === "updated" || recStatus === "unchanged") &&
        evidence.length === 0
      ) {
        reasons.push(`housekeeping_no_evidence:${asset}`);
      }
      for (const item of evidence) {
        if (!evidence_valid(root, state, item)) {
          reasons.push(`housekeeping_bad_evidence:${asset}:${item}`);
        }
      }
    }
  }
  const limit = Number((state.limits ?? {}).doc_bytes ?? 262144);
  for (const rel of ["AGENTS.md", "CLAUDE.md", "REVIEW.md", ".shipwright/reliability.md"]) {
    const fullPath = path.join(root, rel);
    if (!isFile(fullPath)) continue;
    const size = fs.statSync(fullPath).size;
    if (size > limit) {
      reasons.push(`oversize:${rel}:${size}>${limit}`);
    }
    let refs: string[];
    try {
      refs = local_refs(fullPath);
    } catch {
      reasons.push(`unreadable:${rel}`);
      continue;
    }
    for (const target of refs) {
      const resolved = resolveMaybe(path.join(path.dirname(fullPath), target));
      if (!isWithin(root, resolved) || !fs.existsSync(resolved)) {
        reasons.push(`bad_link:${rel}:${target}`);
      }
    }
  }
  if (mode === "edit" || mode === "verify") {
    const { items } = parse_reliability(root);
    const current: Record<string, string> = {};
    for (const item of items) {
      if (item.id in current) {
        reasons.push(`duplicate_reliability_id:${item.id}`);
      }
      current[item.id] = item_digest(item);
    }
    const trusted: Record<string, string> =
      (state.baseline ?? {}).trusted_reliability ?? {};
    for (const [ruleId, digest] of Object.entries(trusted)) {
      if (!(ruleId in current)) {
        reasons.push(`trusted_rule_removed:${ruleId}`);
      } else if (current[ruleId] !== digest) {
        reasons.push(`trusted_rule_changed:${ruleId}`);
      }
    }
    if (inspection.worktree === null) {
      inspection.worktree = current_snapshot(root);
    }
    const changed: string[] = (inspection.worktree.dirty ?? []).map(
      (entry: Record<string, any>) => entry.path,
    );
    for (const item of items) {
      if (!item.check || !item.pass) continue;
      if (item.id in checks) continue;
      if (
        (item.trigger as string[]).some((trigger) =>
          changed.some((p) => trigger_match(trigger, p)),
        )
      ) {
        reasons.push(`reliability_refresh_required:${item.id}`);
      }
    }
  }
  const ordered = [...new Set(reasons)];
  const hkSummary: Record<string, string> = {};
  for (const asset of ASSET_CLASSES) {
    hkSummary[asset] = (housekeeping[asset] ?? {}).status ?? "pending";
  }
  return {
    ok: ordered.length === 0,
    status: ordered.length === 0 ? "passed" : "blocked",
    reasons: ordered,
    mode,
    checks: checkSummary,
    executions: executions.map((execution) => ({
      index: execution.index,
      check: execution.check,
      class: execution.class,
      exit_code: execution.exit_code,
      source: execution.source,
      trusted_exit: execution.trusted_exit,
      evidence: execution.evidence ?? {},
    })),
    housekeeping: hkSummary,
    maintenance,
  };
}

function validate(root: string, task: string): Record<string, any> {
  const state = load_state(root, task);
  const result = validate_state(root, state);
  result.task = task;
  result.stage = state.stage;
  result.completion = state.completion ?? {};
  return result;
}

export function finish(
  project: string,
  task: string,
  review: Record<string, any> | null = null,
  inspectionArg: Record<string, any> | null = null,
): Record<string, any> {
  const root = resolveMaybe(project);
  return withStateLock(state_path(root, task), () => {
    const state = load_state(root, task);
    const inspection = inspectionArg ?? project_inspection(root, [state]);
    let maintenance: Record<string, any> | null = null;
    if (review !== null) {
      maintenance = apply_maintenance_review(root, state, review, inspection);
    }
    const result = validate_state(root, state, maintenance, inspection);
    trace_event(root, "task.validated", {
      task_id: task,
      status: result.ok ? "passed" : "blocked",
      generation: (state.lifecycle ?? {}).generation ?? 0,
      session_id: (state.scope ?? {}).session_id,
      turn_id: (state.scope ?? {}).turn_id,
      reason_code: result.reasons.length > 0 ? result.reasons[0] : "none",
      evidence_refs: [rel_posix(root, state_path(root, task))],
    });
    const lifecycle = state.lifecycle ?? new_lifecycle();
    if (
      lifecycle.status !== "active" &&
      lifecycle.reason !== "verified_complete"
    ) {
      result.task = task;
      result.stage = state.stage;
      result.completion = state.completion ?? {};
      result.lifecycle = lifecycle;
      result.verification_passed = false;
      return result;
    }
    if (result.ok) {
      state.stage = "complete";
      state.completion = { status: "passed", reasons: [], utc: utcnow() };
      if ("lifecycle" in state && state.lifecycle.reason !== "verified_complete") {
        lifecycle.status = "closed";
        lifecycle.reason = "verified_complete";
        lifecycle.updated_at = utcnow();
        lifecycle.history.push({
          from: "active",
          to: "closed",
          reason: "verified_complete",
          source_prompt_id: null,
          generation: lifecycle.generation,
          updated_at: lifecycle.updated_at,
        });
      }
      save_state(root, task, state);
      result.task = task;
      result.stage = "complete";
      result.completion = state.completion;
      return result;
    }
    const pending = result.reasons.some(
      (reason: string) =>
        reason.startsWith("housekeeping_pending:") ||
        reason.startsWith("housekeeping_blocked:"),
    );
    state.stage = pending ? "awaiting_housekeeping" : "blocked";
    state.completion = {
      status: "blocked",
      reasons: result.reasons,
      utc: utcnow(),
    };
    save_state(root, task, state);
    result.task = task;
    result.stage = state.stage;
    result.completion = state.completion;
    return result;
  });
}

function status(root: string, task: string): Record<string, any> {
  const filePath = state_path(root, task);
  if (!isFile(filePath)) {
    return {
      ok: true,
      task,
      state: "none",
      stage: "none",
      completion: "incomplete",
    };
  }
  let state: Record<string, any>;
  try {
    state = load_state(root, task);
  } catch (error) {
    if (error instanceof VerificationError) {
      return { ok: false, task, state: "corrupt", error: error.message };
    }
    throw error;
  }
  const inspection = project_inspection(root, [state]);
  const result = validate_state(root, state, null, inspection);
  const rawCompletion = (state.completion ?? {}).status ?? "incomplete";
  const lifecycle = state.lifecycle ?? new_lifecycle();
  let effective: string;
  if (result.ok && rawCompletion === "passed") {
    effective = "passed";
  } else if (rawCompletion === "blocked" && !result.ok) {
    effective = "blocked";
  } else {
    effective = "incomplete";
  }
  return {
    ok: true,
    task,
    state: "present",
    mode: state.mode,
    stage: state.stage,
    completion: effective,
    verification_passed: effective === "passed",
    lifecycle,
    scope: state.scope ?? null,
    attempts: state.attempts ?? {},
    checks: Object.keys(state.checks ?? {}).sort(),
    executions: (state.executions ?? []).length,
    observations: (state.observations ?? []).length,
    reasons: result.reasons,
    housekeeping: result.housekeeping,
    maintenance: {
      ...result.maintenance,
      ...maintenance_view(root, state, null, inspection),
    },
  };
}

function continuation(root: string, task: string): Record<string, any> {
  return withStateLock(state_path(root, task), () => {
    const state = load_state(root, task);
    execution_context(root, state);
    state.attempts ??= {};
    state.attempts.continuations = Number(state.attempts.continuations ?? 0) + 1;
    state.attempts.last_continuation_utc = utcnow();
    save_state(root, task, state);
    return { ok: true, task, attempts: state.attempts };
  });
}

function classify_execution(
  root: string,
  task: string,
  checkId: string,
  classification: string,
  note = "",
): Record<string, any> {
  return withStateLock(state_path(root, task), () => {
    const allowed = ["product_failure", "environment", "tool", "unknown"];
    if (!allowed.includes(classification)) {
      throw new VerificationError(
        "only product_failure, environment, tool or unknown may be recorded manually; " +
          "passed and expected_failure come from execution results",
      );
    }
    const state = load_state(root, task);
    const executions: Record<string, any>[] = state.executions ?? [];
    for (let i = executions.length - 1; i >= 0; i -= 1) {
      const execution = executions[i];
      if (execution.check === checkId) {
        execution.class = classification;
        execution.classification_note = note;
        execution.classified_utc = utcnow();
        state.completion = {
          status: "incomplete",
          reasons: ["classification changed"],
          utc: null,
        };
        if (state.mode === "edit") {
          state.stage = "awaiting_housekeeping";
        }
        save_state(root, task, state);
        return { ok: true, task, check: checkId, class: classification };
      }
    }
    throw new VerificationError(`no execution for check: ${checkId}`);
  });
}

function add_regression(
  root: string,
  caseId: string,
  title: string,
  source: string,
  oldVersion: string,
  confirmed: boolean,
  check: string,
  evidence: string[],
  note = "",
): Record<string, any> {
  if (!confirmed) {
    throw new VerificationError(
      "a regression requires --confirmed: a confirmed problem, not a guess",
    );
  }
  if (!source.trim() || !oldVersion.trim()) {
    throw new VerificationError(
      "a regression needs --source and --old-version as its old-result basis",
    );
  }
  if (!CHECK_ID_RE.test(caseId || "")) {
    throw new VerificationError(
      "regression id must be a short kebab-case identifier",
    );
  }
  const folder = path.join(root, ".shipwright", "regressions");
  fs.mkdirSync(folder, { recursive: true });
  const filePath = path.join(folder, `${caseId}.md`);
  if (fs.existsSync(filePath)) {
    throw new VerificationError(`regression case already exists: ${filePath}`);
  }
  const lines = [
    `# Regression: ${title || caseId}`,
    "",
    `- id: ${caseId}`,
    "- confirmed: true",
    `- old-version: ${oldVersion}`,
    `- source: ${source}`,
    `- check: ${check}`,
  ];
  for (const item of evidence) {
    lines.push(`- evidence: ${item}`);
  }
  lines.push("", note || "Confirmed problem recorded for replay.", "");
  fs.writeFileSync(filePath, lines.join("\n"), "utf8");
  return { ok: true, task: null, regression: rel_posix(root, filePath) };
}

function inventory_command(root: string, task: string): Record<string, any> {
  return {
    ok: true,
    project: root,
    inventory: inventory_project(root, task),
  };
}

function emitOutput(payload: Record<string, any>): void {
  process.stdout.write(canonicalJson(payload, 2) + "\n");
}

function compact_projection(value: unknown): unknown {
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (
        key === "baseline" ||
        key === "sources" ||
        key === "history" ||
        key === "turn_events"
      ) {
        continue;
      }
      if (key === "executions" && Array.isArray(item)) {
        out[key] = {
          count: item.length,
          latest: item.length > 0 ? compact_projection(item[item.length - 1]) : null,
        };
      } else {
        out[key] = compact_projection(item);
      }
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map(compact_projection);
  }
  return value;
}

// --- CLI Parser ---

const SUBCOMMANDS = [
  "prepare",
  "start-turn",
  "turn",
  "finish-session",
  "close",
  "suspend",
  "resume",
  "define",
  "select",
  "run",
  "check",
  "complete",
  "observe",
  "dispose",
  "validate",
  "finish",
  "continuation",
  "status",
  "classify",
  "regression",
  "inventory",
  "context",
  "stop-session",
] as const;

const SUBCOMMAND_HELP: Record<string, string> = {
  prepare: "start or resume a task; capture snapshot and inventory",
  "start-turn": "record a host prompt without preparing a work item",
  turn: "register the purpose and work items of the current turn",
  "finish-session": "decide reply permission independently of work-item verification",
  close: "close a work item on recorded user instruction, preserving evidence",
  suspend: "suspend an active work item on recorded user instruction",
  resume: "explicitly resume a work item into a new evidence generation",
  define: "define an executable check with assertions and inputs",
  select: "select reliability checks using current changed paths",
  run: "execute one check and record evidence",
  check: "execute one real check; generate storage fields and return a maintenance view",
  complete: "apply a semantic maintenance judgment and run the existing session gate",
  observe: "record a shell result already produced by a host",
  dispose: "account for one project asset class during H3",
  validate: "run H4 checks without changing completion",
  finish: "validate and mark the task complete or blocked",
  continuation: "record an OpenCode idle continuation attempt",
  status: "print work-item or session status",
  classify: "correct the classification of an existing execution",
  regression: "add a confirmed regression case",
  inventory: "list detected local verification assets",
  context: "read session metadata without project validation",
  "stop-session": "reuse completion after checking candidate freshness",
};

function mainHelp(): string {
  const rows = SUBCOMMANDS.map(
    (name) => `    ${name.padEnd(16)} ${SUBCOMMAND_HELP[name]}`,
  ).join("\n");
  return (
    "usage: verification_state.ts [-h] [--project PROJECT] COMMAND ...\n\n" +
    "Project-local Shipwright verification state, checks, housekeeping, and H4 validation.\n\n" +
    "options:\n" +
    "  -h, --help         show this help message and exit\n" +
    "  --project PROJECT  target project directory (default: current directory)\n\n" +
    "commands:\n" +
    rows +
    "\n\nTypical use:\n" +
    "  node scripts/verification_state.ts --project DIR prepare --task T --mode edit\n" +
    '  node scripts/verification_state.ts --project DIR define --task T --id unit --command "node --test" --assertion "suite exits 0" --input tests\n' +
    "  node scripts/verification_state.ts --project DIR run --task T --id unit\n" +
    "  node scripts/verification_state.ts --project DIR dispose --task T --asset tests --status updated --evidence tests\n" +
    "  node scripts/verification_state.ts --project DIR finish --task T\n"
  );
}

class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

type OptionSpec = {
  type: "string" | "boolean" | "int" | "array";
  required?: boolean;
  default?: any;
  choices?: readonly string[];
  dest?: string;
};

const COMMON_OPTS: Record<string, OptionSpec> = {
  "--project": { type: "string" },
  "--json": { type: "boolean", default: false },
  "--verbose": { type: "boolean", default: false },
};

const COMMAND_SPECS: Record<
  string,
  { options: Record<string, OptionSpec>; xor?: [string, string][] }
> = {
  prepare: {
    options: {
      "--task": { type: "string", required: true },
      "--mode": { type: "string", default: "edit", choices: ["edit", "review", "verify"] },
      "--baseline": { type: "string", default: null },
      "--no-select": { type: "boolean", default: false, dest: "no_select" },
    },
  },
  "start-turn": {
    options: {
      "--session": { type: "string", required: true },
      "--turn": { type: "string", default: null },
      "--source": { type: "string", default: null },
      "--origin": { type: "string", default: "user", choices: ["user", "hook"] },
    },
  },
  turn: {
    options: {
      "--session": { type: "string", required: true },
      "--turn": { type: "string", required: true },
      "--purpose": { type: "string", required: true, choices: TURN_PURPOSES },
      "--work-item": { type: "array", default: [], dest: "work_item" },
      "--path": { type: "array", default: null },
    },
  },
  "finish-session": {
    options: {
      "--session": { type: "string", required: true },
    },
  },
  close: {
    options: {
      "--task": { type: "string", required: true },
      "--outcome": { type: "string", required: true, choices: ["user_resolved", "cancelled"] },
      "--source": { type: "string", required: true },
      "--reason": { type: "string", required: true },
    },
  },
  suspend: {
    options: {
      "--task": { type: "string", required: true },
      "--source": { type: "string", required: true },
      "--reason": { type: "string", required: true },
    },
  },
  resume: {
    options: {
      "--task": { type: "string", required: true },
      "--session": { type: "string", required: true },
      "--source": { type: "string", required: true },
    },
  },
  define: {
    options: {
      "--task": { type: "string", required: true },
      "--id": { type: "string", required: true },
      "--command": { type: "string", required: true },
      "--kind": { type: "string", default: "unit", choices: CHECK_KINDS },
      "--assertion": { type: "array", default: [] },
      "--input": { type: "array", default: [] },
      "--verifier": { type: "array", default: [] },
      "--cwd": { type: "string", default: "." },
      "--optional": { type: "boolean", default: false },
      "--expect": { type: "string", default: "success", choices: ["success", "failure"] },
      "--source": { type: "string", default: "agent" },
      "--min-tests": { type: "int", default: null, dest: "min_tests" },
    },
  },
  select: {
    options: {
      "--task": { type: "string", required: true },
    },
  },
  run: {
    options: {
      "--task": { type: "string", required: true },
      "--id": { type: "string", default: null },
      "--spec": { type: "string", default: null },
    },
    xor: [["id", "spec"]],
  },
  check: {
    options: {
      "--task": { type: "string", required: true },
      "--id": { type: "string", default: null },
      "--spec": { type: "string", default: null },
    },
    xor: [["id", "spec"]],
  },
  complete: {
    options: {
      "--session": { type: "string", required: true },
      "--task": { type: "string", default: null },
      "--review": { type: "string", default: null },
    },
  },
  observe: {
    options: {
      "--task": { type: "string", required: true },
      "--input-json": { type: "boolean", default: false, dest: "input_json" },
      "--command": { type: "string", default: "" },
      "--exit-code": { type: "int", default: null, dest: "exit_code" },
      "--output": { type: "string", default: "" },
      "--cwd": { type: "string", default: "." },
      "--event-id": { type: "string", default: "", dest: "event_id" },
    },
  },
  dispose: {
    options: {
      "--task": { type: "string", required: true },
      "--asset": { type: "string", required: true, choices: ASSET_CLASSES },
      "--status": { type: "string", required: true, choices: ASSET_STATUSES },
      "--evidence": { type: "array", default: [] },
      "--note": { type: "string", default: "" },
    },
  },
  validate: {
    options: {
      "--task": { type: "string", required: true },
    },
  },
  finish: {
    options: {
      "--task": { type: "string", required: true },
      "--review": { type: "string", default: null },
    },
  },
  continuation: {
    options: {
      "--task": { type: "string", required: true },
    },
  },
  status: {
    options: {
      "--task": { type: "string", default: null },
      "--session": { type: "string", default: null },
    },
    xor: [["task", "session"]],
  },
  classify: {
    options: {
      "--task": { type: "string", required: true },
      "--check": { type: "string", required: true },
      "--class": {
        type: "string",
        required: true,
        dest: "classification",
        choices: ["product_failure", "environment", "tool", "unknown"],
      },
      "--note": { type: "string", default: "" },
    },
  },
  regression: {
    options: {
      "--id": { type: "string", required: true },
      "--title": { type: "string", default: "" },
      "--source": { type: "string", default: "" },
      "--old-version": { type: "string", default: "", dest: "old_version" },
      "--confirmed": { type: "boolean", default: false },
      "--check": { type: "string", default: "" },
      "--evidence": { type: "array", default: [] },
      "--note": { type: "string", default: "" },
    },
  },
  inventory: {
    options: {
      "--task": { type: "string", default: "inventory" },
    },
  },
  context: {
    options: {
      "--session": { type: "string", required: true },
    },
  },
  "stop-session": {
    options: {
      "--session": { type: "string", required: true },
    },
  },
};

function parseCli(argv: string[]): { help?: string; args?: Record<string, any> } {
  let globalProject: string | null = null;
  let idx = 0;
  while (idx < argv.length) {
    const token = argv[idx];
    if (token === "-h" || token === "--help") {
      return { help: mainHelp() };
    }
    if (token === "--project") {
      if (idx + 1 >= argv.length) {
        throw new CliUsageError("--project requires a value");
      }
      globalProject = argv[idx + 1];
      idx += 2;
      continue;
    }
    if (token.startsWith("--project=")) {
      globalProject = token.slice("--project=".length);
      idx += 1;
      continue;
    }
    break;
  }
  if (idx >= argv.length) {
    throw new CliUsageError("a command is required (use --help for usage)");
  }
  const action = argv[idx];
  const spec = COMMAND_SPECS[action];
  if (!spec) {
    throw new CliUsageError(`unknown command: ${action}`);
  }
  const rest = argv.slice(idx + 1);
  if (rest.includes("-h") || rest.includes("--help")) {
    const optList = Object.keys({ ...COMMON_OPTS, ...spec.options }).join(" ");
    return {
      help: `usage: verification_state.ts ${action} [${optList}]\n\n${SUBCOMMAND_HELP[action]}\n`,
    };
  }
  const allOpts: Record<string, OptionSpec> = { ...COMMON_OPTS, ...spec.options };
  const parsed: Record<string, any> = { action, project: globalProject };
  for (const [flag, opt] of Object.entries(allOpts)) {
    const dest = opt.dest ?? flag.replace(/^--/, "").replaceAll("-", "_");
    if (flag === "--project") continue;
    if (opt.type === "array") {
      parsed[dest] = opt.default === null ? null : [...opt.default];
    } else {
      parsed[dest] = opt.default;
    }
  }
  const seen = new Set<string>();
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    const eqIndex = token.indexOf("=");
    const flag = eqIndex !== -1 ? token.slice(0, eqIndex) : token;
    const opt = allOpts[flag];
    if (!opt) {
      throw new CliUsageError(`unrecognized argument: ${token}`);
    }
    const dest = opt.dest ?? flag.replace(/^--/, "").replaceAll("-", "_");
    seen.add(dest);
    if (opt.type === "boolean") {
      if (eqIndex !== -1) {
        throw new CliUsageError(`flag ${flag} does not accept a value`);
      }
      parsed[dest] = true;
      continue;
    }
    let val: string;
    if (eqIndex !== -1) {
      val = token.slice(eqIndex + 1);
    } else {
      if (i + 1 >= rest.length) {
        throw new CliUsageError(`option ${flag} requires a value`);
      }
      i += 1;
      val = rest[i];
    }
    if (opt.choices && !opt.choices.includes(val)) {
      throw new CliUsageError(
        `invalid choice for ${flag}: '${val}' (choose from ${opt.choices.join(", ")})`,
      );
    }
    if (opt.type === "int") {
      if (!/^-?\d+$/.test(val)) {
        throw new CliUsageError(`option ${flag} requires an integer: ${val}`);
      }
      parsed[dest] = Number.parseInt(val, 10);
    } else if (opt.type === "array") {
      if (parsed[dest] === null) parsed[dest] = [];
      parsed[dest].push(val);
    } else {
      parsed[dest] = val;
    }
  }

  for (const [flag, opt] of Object.entries(spec.options)) {
    const dest = opt.dest ?? flag.replace(/^--/, "").replaceAll("-", "_");
    if (opt.required && !seen.has(dest)) {
      throw new CliUsageError(`missing required option: ${flag}`);
    }
  }
  for (const [a, b] of spec.xor ?? []) {
    const hasA = parsed[a] !== null && parsed[a] !== undefined;
    const hasB = parsed[b] !== null && parsed[b] !== undefined;
    if (hasA && hasB) {
      throw new CliUsageError(`options --${a} and --${b} are mutually exclusive`);
    }
    if (!hasA && !hasB) {
      throw new CliUsageError(`one of --${a} or --${b} is required`);
    }
  }
  return { args: parsed };
}

function dispatch(args: Record<string, any>): { payload: Record<string, any>; code: number } {
  const root = project_root(args.project || ".");
  const command = args.action;
  if (command === "start-turn") {
    return {
      payload: start_turn(root, args.session, args.turn, args.source, args.origin),
      code: 0,
    };
  }
  if (command === "turn") {
    return {
      payload: register_turn(
        root,
        args.session,
        args.turn,
        args.purpose,
        args.work_item,
        args.path,
      ),
      code: 0,
    };
  }
  if (command === "context") {
    return { payload: session_context(root, args.session), code: 0 };
  }
  if (command === "stop-session") {
    const result = stop_session(root, args.session);
    return { payload: result, code: result.reply_allowed ? 0 : 2 };
  }
  if (command === "finish-session") {
    const result = finish_session(root, args.session);
    return { payload: result, code: result.reply_allowed ? 0 : 2 };
  }
  if (command === "complete") {
    const result = public_complete(
      root,
      args.session,
      args.task,
      args.review ? read_payload(args.review, "complete review") : null,
    );
    return { payload: result, code: result.reply_allowed ? 0 : 2 };
  }
  if (command === "close") {
    return {
      payload: close_task(root, args.task, args.outcome, args.source, args.reason),
      code: 0,
    };
  }
  if (command === "suspend") {
    return {
      payload: suspend_task(root, args.task, args.source, args.reason),
      code: 0,
    };
  }
  if (command === "resume") {
    return {
      payload: resume_task(root, args.task, args.session, args.source),
      code: 0,
    };
  }
  if (command === "prepare") {
    return {
      payload: prepare(root, args.task, args.mode, args.baseline, !args.no_select),
      code: 0,
    };
  }
  if (command === "define") {
    return {
      payload: define_check(root, args.task, args.id, args.command, {
        kind: args.kind,
        assertions: args.assertion,
        inputs: args.input,
        verifiers: args.verifier,
        cwd: args.cwd,
        required: !args.optional,
        expect: args.expect,
        source: args.source,
        min_tests: args.min_tests,
      }),
      code: 0,
    };
  }
  if (command === "select") {
    return { payload: select_checks(root, args.task), code: 0 };
  }
  if (command === "run") {
    const definition = args.spec
      ? parse_check_spec(root, read_payload(args.spec, "check"))
      : null;
    const result = execute_check(
      root,
      args.task,
      definition ? definition.id : args.id,
      definition,
    );
    return { payload: result, code: result.class === "passed" ? 0 : 1 };
  }
  if (command === "check") {
    const result = public_check(
      root,
      args.task,
      args.spec ? read_payload(args.spec, "check") : null,
      args.id,
    );
    return { payload: result, code: result.ok ? 0 : 1 };
  }
  if (command === "observe") {
    let payload: Record<string, any>;
    if (args.input_json) {
      let raw = readStdinText().trim() || "{}";
      if (raw.startsWith("\uFEFF")) raw = raw.slice(1);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        throw new VerificationError(
          `observe input is not valid JSON: ${(error as Error).message}`,
        );
      }
      if (!isPlainObject(parsed)) {
        throw new VerificationError("observe input must be a JSON object");
      }
      payload = parsed;
    } else {
      payload = {
        command: args.command,
        exit_code: args.exit_code,
        output: args.output,
        cwd: args.cwd,
        event_id: args.event_id,
      };
    }
    return { payload: observe(root, args.task, payload), code: 0 };
  }
  if (command === "dispose") {
    return {
      payload: dispose(
        root,
        args.task,
        args.asset,
        args.status,
        args.evidence,
        args.note,
      ),
      code: 0,
    };
  }
  if (command === "validate") {
    const result = validate(root, args.task);
    return { payload: result, code: result.ok ? 0 : 2 };
  }
  if (command === "finish") {
    const result = finish(
      root,
      args.task,
      args.review ? read_payload(args.review, "review") : null,
    );
    return { payload: result, code: result.ok ? 0 : 2 };
  }
  if (command === "status") {
    const result = args.session
      ? session_status(root, args.session)
      : status(root, args.task);
    return { payload: result, code: result.ok ? 0 : 1 };
  }
  if (command === "continuation") {
    return { payload: continuation(root, args.task), code: 0 };
  }
  if (command === "classify") {
    return {
      payload: classify_execution(
        root,
        args.task,
        args.check,
        args.classification,
        args.note,
      ),
      code: 0,
    };
  }
  if (command === "regression") {
    return {
      payload: add_regression(
        root,
        args.id,
        args.title,
        args.source,
        args.old_version,
        args.confirmed,
        args.check,
        args.evidence,
        args.note,
      ),
      code: 0,
    };
  }
  if (command === "inventory") {
    return { payload: inventory_command(root, args.task), code: 0 };
  }
  throw new VerificationError(`unknown command: ${command}`);
}

export function main(argv: string[] = process.argv.slice(2)): number {
  let parsed: { help?: string; args?: Record<string, any> };
  try {
    parsed = parseCli(argv);
  } catch (error) {
    process.stderr.write(`verification_state.ts: error: ${(error as Error).message}\n`);
    return 2;
  }
  if (parsed.help !== undefined) {
    process.stdout.write(parsed.help);
    return 0;
  }
  const args = parsed.args!;
  try {
    const { payload: rawPayload, code } = dispatch(args);
    const payload = args.verbose
      ? rawPayload
      : (compact_projection(rawPayload) as Record<string, any>);
    emitOutput(payload);
    return code;
  } catch (error) {
    if (error instanceof VerificationError) {
      const errPayload: Record<string, any> = { ok: false, error: error.message };
      if (error.maintenance !== undefined) {
        errPayload.maintenance = error.maintenance;
      }
      emitOutput(errPayload);
      process.stderr.write(`verification_state: ${error.message}\n`);
      return 1;
    }
    const err = error as Error;
    const name = err?.name || "Error";
    const msg = err?.message || String(error);
    emitOutput({ ok: false, error: `${name}: ${msg}` });
    process.stderr.write(`verification_state: unexpected ${name}: ${msg}\n`);
    return 1;
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  process.exitCode = main();
}
