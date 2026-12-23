#!/usr/bin/env node
/** Bounded, local metadata tracing. This module never changes acceptance state. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA_VERSION = 1;
export const MAX_RECORD_BYTES = 16 * 1024;
export const MAX_WRITER_BYTES = 256 * 1024;
export const MAX_WRITERS = 64;
export const MAX_EVENTS = 100_000;
export const MAX_REFS = 32;
export const LOCK_TIMEOUT = 5.0;

export const TOKEN_FIELDS = [
  "input_tokens",
  "output_tokens",
  "cache_read_input_tokens",
  "cache_write_input_tokens",
] as const;

export const USAGE_SOURCES: ReadonlySet<string> = new Set([
  "provider",
  "host",
  "gateway",
  "import",
]);

export const ID_FIELDS: ReadonlySet<string> = new Set([
  "trace_id",
  "event_id",
  "span_id",
  "parent_span_id",
  "session_id",
  "turn_id",
  "role",
  "phase",
  "status",
  "tool_call_id",
  "provider_request_id",
  "execution_id",
  "tool",
  "model",
]);

export const NUMBER_FIELDS: ReadonlySet<string> = new Set([
  "generation",
  "duration_ms",
]);

export const METADATA_FIELDS: ReadonlySet<string> = new Set([
  "command_digest",
  "command_ref",
  "cwd_ref",
  "skill_path",
  "source_path",
  "source_version",
  "input_digest",
  "content_digest",
  "content_bytes",
  "exit_code",
  "tests_total",
  "tests_passed",
  "tests_failed",
  "tests_skipped",
  "outcome",
  "reason_code",
  "missing",
  "retry_of",
  "attempt",
  "budget_remaining",
  "coverage",
  "collection_error",
  "lost_events",
  "record_limit",
  "byte_limit",
  "provider",
  "request_digest",
  "response_digest",
  "task_id",
]);

export const INPUT_REF_FIELDS: ReadonlySet<string> = new Set([
  "kind",
  "ref",
  "digest",
  "bytes",
  "first_event_id",
  "tool_call_id",
  "source_version",
]);

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const EVENT_RE = /^[a-z][a-z0-9_.-]{0,63}$/;
const SECRET_RE =
  /(\bbearer\s+)[^\s,;]+|\b(?:sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}|\b(?:api[_-]?key|access[_-]?token|token|secret|client[_-]?secret|password|authorization)["']?\s*[:=]\s*["']?(?:bearer\s+)?[^\s,;"']+|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b|(?<=:\/\/)[^/@\s]+:[^/@\s]+@/gi;

const OWNER_FILE_RE = /^\.append-([1-9][0-9]*)-([a-f0-9]{32})\.owner$/;

const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

const _WRITERS = new Map<string, { id: string }>();
const _LOST = new Map<string, number>();
const _WARNED = new Set<string>();

class TraceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraceValidationError";
  }
}

class TraceTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraceTimeoutError";
  }
}

class TraceCapacityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraceCapacityError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sleepMs(ms: number): void {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

function randomHex(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

function resolveMaybe(target: string): string {
  const abs = path.resolve(target);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function isSubpath(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  if (rel === "") return true;
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
    return false;
  }
  return true;
}

function ensureWithin(parent: string, child: string): void {
  if (!isSubpath(parent, child)) {
    throw new TraceValidationError("trace path escapes root");
  }
}

function sanitizeText(value: unknown, limit = 512): string {
  if (typeof value !== "string") {
    throw new TraceValidationError("expected a metadata string");
  }
  return value
    .replaceAll("\0", "")
    .replace(SECRET_RE, "[REDACTED]")
    .slice(0, limit);
}

function validateRunId(value: unknown): string {
  if (typeof value !== "string" || !SAFE_ID_RE.test(value)) {
    throw new TraceValidationError(
      "run_id must be one safe path component of at most 96 characters",
    );
  }
  return value;
}

export function context(
  project: string,
  runId: string | null = null,
  sessionId: string | null = null,
  turnId: string | null = null,
): Record<string, string> {
  const flag = (process.env.SHIPWRIGHT_TRACE ?? "1").toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off") {
    return {};
  }
  let selected: string | undefined =
    runId !== null && runId !== undefined
      ? validateRunId(runId)
      : process.env.SHIPWRIGHT_TRACE_RUN_ID;
  if (
    !selected &&
    sessionId !== null &&
    sessionId !== undefined &&
    turnId !== null &&
    turnId !== undefined
  ) {
    const material = JSON.stringify([resolveMaybe(project), sessionId, turnId]);
    selected =
      "r-" + crypto.createHash("sha256").update(material, "utf8").digest("hex").slice(0, 32);
  }
  if (!selected) {
    return {};
  }
  const cleanId = validateRunId(selected);
  const result: Record<string, string> = { run_id: cleanId, trace_id: cleanId };
  if (sessionId !== null && sessionId !== undefined) {
    result.session_id = sanitizeText(sessionId);
  }
  if (turnId !== null && turnId !== undefined) {
    result.turn_id = sanitizeText(turnId);
  }
  return result;
}

function safePath(project: string, runId: string, create = false): string {
  let projectRoot: string;
  try {
    projectRoot = fs.realpathSync(project);
  } catch {
    throw new TraceValidationError(`project does not exist: ${project}`);
  }
  let current = projectRoot;
  for (const part of [".shipwright", "runtime", "traces", validateRunId(runId)]) {
    current = path.join(current, part);
    let stat: fs.Stats | null = null;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
    if (stat?.isSymbolicLink()) {
      throw new TraceValidationError("trace paths cannot contain symlinks");
    }
    if (create && !stat) {
      try {
        fs.mkdirSync(current);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw error;
        }
      }
      stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) {
        throw new TraceValidationError("trace paths cannot contain symlinks");
      }
    }
    const resolved = resolveMaybe(current);
    ensureWithin(projectRoot, resolved);
    if (stat && !stat.isDirectory()) {
      throw new TraceValidationError("trace path is not a directory");
    }
  }
  return current;
}

function childPath(root: string, name: string, transient = false): string {
  if (
    !name ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    path.basename(name) !== name
  ) {
    throw new TraceValidationError("trace child must be one path component");
  }
  const rootLstat = fs.lstatSync(root);
  const rootReal = fs.realpathSync(root);
  if (rootLstat.isSymbolicLink() || rootReal !== path.resolve(root)) {
    throw new TraceValidationError(
      "trace directories cannot traverse symlinks or junctions",
    );
  }
  const target = path.join(root, name);
  try {
    if (fs.lstatSync(target).isSymbolicLink()) {
      throw new TraceValidationError("trace files cannot be symlinks");
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  // A removed Windows lock can resolve into NTFS $Deleted while another process finishes releasing it.
  if (!transient) {
    ensureWithin(rootReal, resolveMaybe(target));
  }
  return target;
}

function normalizeUsage(
  value: unknown,
  strict = false,
): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new TraceValidationError("usage must be an object");
  }
  const allowed = new Set<string>([...TOKEN_FIELDS, "observed", "source", "source_ref"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new TraceValidationError("usage contains unsupported fields");
    }
  }
  if (value.observed !== true || typeof value.source !== "string" || !USAGE_SOURCES.has(value.source)) {
    throw new TraceValidationError("usage requires observed=true and a known source");
  }
  const result: Record<string, unknown> = {
    observed: true,
    source: value.source,
  };
  if ("source_ref" in value) {
    const cleanRef = sanitizeText(value.source_ref);
    result.source_ref = cleanRef;
    if (strict && !cleanRef.trim()) {
      throw new TraceValidationError("imported usage requires a nonempty source_ref");
    }
  } else if (strict) {
    throw new TraceValidationError("imported usage requires source_ref");
  }
  for (const key of TOKEN_FIELDS) {
    const num = value[key] ?? null;
    if (num !== null && (typeof num !== "number" || !Number.isInteger(num) || num < 0)) {
      throw new TraceValidationError("usage token counts must be nonnegative integers or null");
    }
    result[key] = num;
  }
  return result;
}

function normalizeRefs(value: unknown, inputs = false): unknown[] {
  if (!Array.isArray(value) || value.length > MAX_REFS) {
    throw new TraceValidationError("references must be a list of at most 32 items");
  }
  const result: unknown[] = [];
  for (const item of value) {
    if (typeof item === "string" && !inputs) {
      result.push(sanitizeText(item));
    } else if (isPlainObject(item)) {
      const allowed = inputs ? INPUT_REF_FIELDS : new Set(["path", "sha256"]);
      for (const key of Object.keys(item)) {
        if (!allowed.has(key)) {
          throw new TraceValidationError("reference contains unsupported fields");
        }
      }
      const clean: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(item)) {
        if (key === "bytes") {
          if (typeof val !== "number" || !Number.isInteger(val) || val < 0) {
            throw new TraceValidationError("reference bytes must be nonnegative");
          }
          clean[key] = val;
        } else {
          clean[key] = sanitizeText(val);
        }
      }
      result.push(clean);
    } else {
      throw new TraceValidationError("invalid reference");
    }
  }
  return result;
}

function normalizeMetadata(value: unknown): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new TraceValidationError("metadata must be an object");
  }
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (!METADATA_FIELDS.has(key)) {
      throw new TraceValidationError("metadata contains unsupported fields");
    }
    if (key === "budget_remaining") {
      if (val !== null && (typeof val !== "number" || !Number.isFinite(val) || val < 0)) {
        throw new TraceValidationError("budget_remaining must be finite nonnegative seconds or null");
      }
      result[key] = val;
    } else if (typeof val === "string") {
      result[key] = sanitizeText(val);
    } else if (
      val === null ||
      typeof val === "boolean" ||
      (typeof val === "number" && Number.isInteger(val))
    ) {
      result[key] = val;
    } else if (
      Array.isArray(val) &&
      val.length <= MAX_REFS &&
      val.every((entry) => typeof entry === "string")
    ) {
      result[key] = val.map((entry) => sanitizeText(entry));
    } else {
      throw new TraceValidationError("unsupported metadata value");
    }
  }
  return result;
}

function buildRecord(
  event: string,
  fields: Record<string, unknown>,
  correlation: Record<string, string>,
  writerId: string,
): Record<string, unknown> {
  if (typeof event !== "string" || !EVENT_RE.test(event)) {
    throw new TraceValidationError("event must be a safe lowercase event name");
  }
  const record: Record<string, unknown> = {
    schema_version: SCHEMA_VERSION,
    ...correlation,
    event,
    timestamp: new Date().toISOString(),
    writer_id: writerId,
    event_id: randomHex(),
    span_id: randomHex(),
  };
  const errors: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (key === "run_id") {
      continue;
    }
    try {
      if (ID_FIELDS.has(key)) {
        if (value !== null && value !== undefined) {
          record[key] = sanitizeText(value);
        }
      } else if (NUMBER_FIELDS.has(key)) {
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
          throw new TraceValidationError("invalid numeric metadata");
        }
        record[key] = value;
      } else if (key === "usage") {
        record[key] = normalizeUsage(value);
      } else if (key === "evidence_refs" || key === "input_refs") {
        record[key] = normalizeRefs(value, key === "input_refs");
      } else if (key === "metadata") {
        record[key] = normalizeMetadata(value);
      } else {
        errors.push("fields_dropped");
      }
    } catch {
      errors.push(
        key === "usage" || key === "metadata" || key === "evidence_refs" || key === "input_refs"
          ? `invalid_${key}`
          : "invalid_field",
      );
    }
  }
  record.integrity = {
    status: errors.length > 0 ? "partial" : "complete",
    errors: [...new Set(errors)].sort(),
    lost_events: 0,
  };
  return record;
}

function toAsciiJson(value: unknown): string {
  const raw = JSON.stringify(value);
  return raw.replace(/[\u007f-\uffff]/g, (ch) => {
    return "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0");
  });
}

function encodeRecord(record: Record<string, unknown>): Buffer {
  return Buffer.from(toAsciiJson(record) + "\n", "utf8");
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM") {
      return true;
    }
    return false;
  }
}

function lockOwner(lockPath: string): { owner: { pid: number; token: string }; info: fs.BigIntStats } {
  const info = fs.lstatSync(lockPath, { bigint: true });
  if (!info.isFile() || info.size > 256n) {
    throw new TraceValidationError("unsafe trace lock");
  }
  const dir = path.dirname(lockPath);
  for (const name of fs.readdirSync(dir)) {
    const match = OWNER_FILE_RE.exec(name);
    if (!match) continue;
    const candidate = path.join(dir, name);
    let ownerInfo: fs.BigIntStats;
    try {
      ownerInfo = fs.lstatSync(candidate, { bigint: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        continue;
      }
      throw error;
    }
    if (ownerInfo.isFile() && ownerInfo.dev === info.dev && ownerInfo.ino === info.ino) {
      return {
        owner: { pid: Number(match[1]), token: match[2] },
        info,
      };
    }
  }
  const notFound = new Error("trace lock owner changed") as NodeJS.ErrnoException;
  notFound.code = "ENOENT";
  throw notFound;
}

function removeDeadLock(lockPath: string): void {
  const parent = path.dirname(lockPath);
  const guard = childPath(parent, ".append-recovery", true);
  try {
    fs.mkdirSync(guard);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST" || code === "EACCES" || code === "EPERM") {
      return;
    }
    throw error;
  }
  try {
    let found: { owner: { pid: number; token: string }; info: fs.BigIntStats };
    try {
      found = lockOwner(lockPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw error;
    }
    if (!processAlive(found.owner.pid)) {
      fs.unlinkSync(lockPath);
      const abandoned = childPath(
        parent,
        `.append-${found.owner.pid}-${found.owner.token}.owner`,
        true,
      );
      try {
        const info = fs.lstatSync(abandoned, { bigint: true });
        if (info.dev === found.info.dev && info.ino === found.info.ino) {
          fs.unlinkSync(abandoned);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw error;
        }
      }
    }
  } finally {
    try {
      fs.rmdirSync(guard);
    } catch {
      // Ignore cleanup race.
    }
  }
}

function withWriterLock<T>(root: string, fn: () => T): T {
  const lock = childPath(root, ".append.lock", true);
  const token = randomHex();
  const owner = childPath(root, `.append-${process.pid}-${token}.owner`, true);
  const flags =
    fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY;
  const fd = fs.openSync(owner, flags, 0o600);
  try {
    try {
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, token }), null, "ascii");
    } finally {
      fs.closeSync(fd);
    }
    const deadline = performance.now() + LOCK_TIMEOUT * 1000;
    let acquired = false;
    while (!acquired) {
      try {
        fs.linkSync(owner, lock);
        acquired = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw error;
        }
        removeDeadLock(lock);
        if (performance.now() >= deadline) {
          if (fs.existsSync(path.join(root, ".append-recovery"))) {
            throw new TraceTimeoutError("trace recovery guard present");
          }
          throw new TraceTimeoutError("trace lock timeout");
        }
        sleepMs(10);
      }
    }
    try {
      return fn();
    } finally {
      try {
        const { owner: current } = lockOwner(lock);
        if (current.pid === process.pid && current.token === token) {
          fs.unlinkSync(lock);
        }
      } catch {
        // Ignore if lock was already removed.
      }
    }
  } finally {
    try {
      fs.unlinkSync(owner);
    } catch {
      // Ignore missing owner file.
    }
  }
}

type OpenWriter = {
  path: string;
  id: string;
  dev: bigint;
  ino: bigint;
};

function openWriter(
  root: string,
  key: string,
  payloadBytes = 0,
  reserve = 2048,
): OpenWriter {
  const writersDir = childPath(root, "writers");
  try {
    fs.mkdirSync(writersDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      throw error;
    }
  }
  if (!fs.statSync(writersDir).isDirectory()) {
    throw new TraceValidationError("writers path is not a directory");
  }
  const noFollow = fs.constants.O_NOFOLLOW ?? 0;
  for (let index = 0; index < MAX_WRITERS; index += 1) {
    const filePath = childPath(
      writersDir,
      `writer-${String(index).padStart(2, "0")}.jsonl`,
    );
    let info: fs.BigIntStats;
    try {
      info = fs.lstatSync(filePath, { bigint: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
      const fd = fs.openSync(
        filePath,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
        0o600,
      );
      try {
        info = fs.fstatSync(fd, { bigint: true });
      } finally {
        fs.closeSync(fd);
      }
    }
    if (!info.isFile() || info.nlink !== 1n) {
      throw new TraceValidationError(
        "trace writer is not a privately owned regular file",
      );
    }
    const size = Number(info.size);
    if (size > 0) {
      const fd = fs.openSync(filePath, fs.constants.O_RDONLY | noFollow);
      try {
        const actual = fs.fstatSync(fd, { bigint: true });
        if (actual.dev !== info.dev || actual.ino !== info.ino) {
          throw new TraceValidationError("trace writer identity changed");
        }
        const tail = Buffer.alloc(1);
        const bytesRead = fs.readSync(fd, tail, 0, 1, size - 1);
        if (bytesRead !== 1 || tail[0] !== 0x0a) {
          continue;
        }
      } finally {
        fs.closeSync(fd);
      }
    }
    if (size + payloadBytes <= MAX_WRITER_BYTES - reserve) {
      let producer = _WRITERS.get(key);
      if (!producer) {
        producer = { id: `node-${process.pid}-${randomHex()}` };
        _WRITERS.set(key, producer);
      }
      return { path: filePath, id: producer.id, dev: info.dev, ino: info.ino };
    }
  }
  throw new TraceCapacityError("trace writer capacity reached");
}

function appendPayload(writer: OpenWriter, payload: Buffer): void {
  const filePath = writer.path;
  childPath(path.dirname(filePath), path.basename(filePath));
  const flags =
    fs.constants.O_WRONLY | fs.constants.O_APPEND | (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(filePath, flags);
  try {
    const info = fs.fstatSync(fd, { bigint: true });
    if (!info.isFile() || info.nlink !== 1n) {
      throw new TraceValidationError(
        "trace writer is not a privately owned regular file",
      );
    }
    if (info.dev !== writer.dev || info.ino !== writer.ino) {
      throw new TraceValidationError("trace writer identity changed");
    }
    if (Number(info.size) + payload.length > MAX_WRITER_BYTES) {
      throw new TraceCapacityError("trace writer byte capacity reached");
    }
    let offset = 0;
    while (offset < payload.length) {
      const written = fs.writeSync(fd, payload, offset, payload.length - offset);
      if (written <= 0) {
        throw new Error("trace append did not write data");
      }
      offset += written;
    }
  } finally {
    fs.closeSync(fd);
  }
}

function recordLost(project: string, runId: string, reason = "io_error"): void {
  const key = `${path.resolve(project)}\0${runId}`;
  _LOST.set(key, (_LOST.get(key) ?? 0) + 1);
  if (!_WARNED.has(key)) {
    _WARNED.add(key);
    try {
      const location =
        reason === "recovery_guard_present"
          ? `; inspect .shipwright/runtime/traces/${runId}/.append-recovery`
          : "";
      process.stderr.write(
        `shipwright trace incomplete: collection failed (${reason}); verification is unchanged${location}\n`,
      );
    } catch {
      // Never fail verification due to stderr write failure.
    }
  }
}

export function emit(
  root: string,
  event: string,
  fields?: Record<string, unknown>,
): string | null {
  const input = fields ?? {};
  let selected =
    (typeof input.run_id === "string" && input.run_id) ||
    process.env.SHIPWRIGHT_TRACE_RUN_ID ||
    "unknown";
  try {
    const runIdArg = typeof input.run_id === "string" ? input.run_id : null;
    const sessionIdArg =
      typeof input.session_id === "string" ? input.session_id : null;
    const turnIdArg = typeof input.turn_id === "string" ? input.turn_id : null;
    const correlation = context(root, runIdArg, sessionIdArg, turnIdArg);
    if (Object.keys(correlation).length === 0) {
      return null;
    }
    selected = correlation.run_id;
    const traceRoot = safePath(root, selected, true);
    const key = `${resolveMaybe(root)}\0${selected}\0${process.pid}`;
    let producer = _WRITERS.get(key);
    if (!producer) {
      producer = { id: `node-${process.pid}-${randomHex()}` };
      _WRITERS.set(key, producer);
    }
    const record = buildRecord(event, input, correlation, producer.id);
    const lostKey = `${path.resolve(root)}\0${selected}`;
    const pending = _LOST.get(lostKey) ?? 0;
    if (pending > 0) {
      const integrity = record.integrity as {
        status: string;
        errors: string[];
        lost_events: number;
      };
      record.integrity = {
        status: "partial",
        errors: [...new Set([...integrity.errors, "collection_lost"])].sort(),
        lost_events: pending,
      };
    }
    const payload = encodeRecord(record);
    const wrote = withWriterLock(traceRoot, () => {
      try {
        if (payload.length > MAX_RECORD_BYTES) {
          throw new TraceCapacityError("trace record capacity reached");
        }
        const writer = openWriter(traceRoot, key, payload.length);
        appendPayload(writer, payload);
        return true;
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes("capacity reached")) {
          throw error;
        }
        const marker = buildRecord(
          "trace.incomplete",
          { metadata: { reason_code: "capacity", lost_events: 1 } },
          correlation,
          producer!.id,
        );
        marker.integrity = {
          status: "partial",
          errors: ["capacity"],
          lost_events: 1,
        };
        const markerPayload = encodeRecord(marker);
        const writer = openWriter(traceRoot, key, markerPayload.length, 0);
        appendPayload(writer, markerPayload);
        recordLost(root, selected, "capacity");
        return false;
      }
    });
    if (!wrote) {
      return null;
    }
    _LOST.delete(lostKey);
    return record.event_id as string;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const reason =
      msg === "trace recovery guard present"
        ? "recovery_guard_present"
        : error instanceof TraceTimeoutError
          ? "lock_timeout"
          : error instanceof TraceValidationError
            ? "unsafe_path"
            : msg.includes("capacity reached")
              ? "capacity"
              : "io_error";
    recordLost(root, String(selected), reason);
    return null;
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, idx) => deepEqual(item, b[idx]));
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

function isValidIsoUtcTimestamp(value: string): boolean {
  if (!value.endsWith("Z")) return false;
  const isoPattern =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
  if (!isoPattern.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

function validRecord(value: unknown, runId: string): value is Record<string, unknown> {
  if (!isPlainObject(value)) return false;
  const required = new Set([
    "schema_version",
    "run_id",
    "trace_id",
    "event_id",
    "span_id",
    "event",
    "timestamp",
    "writer_id",
    "integrity",
  ]);
  const allowed = new Set<string>([
    ...required,
    ...ID_FIELDS,
    ...NUMBER_FIELDS,
    "usage",
    "metadata",
    "evidence_refs",
    "input_refs",
  ]);
  const keys = Object.keys(value);
  for (const req of required) {
    if (!(req in value)) return false;
  }
  for (const key of keys) {
    if (!allowed.has(key)) return false;
  }
  if (
    typeof value.schema_version !== "number" ||
    !Number.isInteger(value.schema_version) ||
    value.schema_version !== 1 ||
    value.run_id !== runId ||
    typeof value.event !== "string" ||
    !EVENT_RE.test(value.event)
  ) {
    return false;
  }
  try {
    for (const key of new Set([...ID_FIELDS, "writer_id", "timestamp"])) {
      if (key in value && sanitizeText(value[key]) !== value[key]) {
        return false;
      }
    }
    if (typeof value.timestamp !== "string" || !isValidIsoUtcTimestamp(value.timestamp)) {
      return false;
    }
    for (const key of NUMBER_FIELDS) {
      if (key in value) {
        const num = value[key];
        if (typeof num !== "number" || !Number.isFinite(num) || num < 0) {
          return false;
        }
      }
    }
    if ("usage" in value) {
      const usage = normalizeUsage(value.usage);
      for (const [k, v] of Object.entries(value.usage as Record<string, unknown>)) {
        if (!Object.is(usage[k], v)) return false;
      }
    }
    if ("metadata" in value) {
      if (!deepEqual(normalizeMetadata(value.metadata), value.metadata)) {
        return false;
      }
    }
    for (const key of ["evidence_refs", "input_refs"] as const) {
      if (key in value) {
        if (!deepEqual(normalizeRefs(value[key], key === "input_refs"), value[key])) {
          return false;
        }
      }
    }
    const integrity = value.integrity;
    if (!isPlainObject(integrity)) return false;
    const integrityKeys = Object.keys(integrity).sort();
    if (
      integrityKeys.length !== 3 ||
      integrityKeys[0] !== "errors" ||
      integrityKeys[1] !== "lost_events" ||
      integrityKeys[2] !== "status"
    ) {
      return false;
    }
    if (integrity.status !== "complete" && integrity.status !== "partial") {
      return false;
    }
    if (!Array.isArray(integrity.errors)) return false;
    for (const err of integrity.errors) {
      if (typeof err !== "string" || !EVENT_RE.test(err)) return false;
    }
    if (
      typeof integrity.lost_events !== "number" ||
      !Number.isInteger(integrity.lost_events) ||
      integrity.lost_events < 0
    ) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

function readEvents(
  project: string,
  runId: string,
): { events: Record<string, unknown>[]; flags: Set<string>; writerCount: number } {
  const events: Record<string, unknown>[] = [];
  const flags = new Set<string>();
  const traceRoot = safePath(project, runId);
  const writersDir = childPath(traceRoot, "writers");
  if (!fs.existsSync(writersDir)) {
    return { events: [], flags: new Set(["no_events"]), writerCount: 0 };
  }
  if (!fs.statSync(writersDir).isDirectory()) {
    return {
      events: [],
      flags: new Set(["unreadable_writer_directory"]),
      writerCount: 0,
    };
  }
  const names = fs
    .readdirSync(writersDir)
    .filter((name) => name.endsWith(".jsonl"))
    .sort();
  if (names.length > MAX_WRITERS) {
    flags.add("writer_capacity_exceeded");
  }
  if (names.length === MAX_WRITERS) {
    flags.add("writer_capacity_reached");
  }
  for (const name of names.slice(0, MAX_WRITERS)) {
    try {
      const filePath = childPath(writersDir, name);
      const info = fs.statSync(filePath, { bigint: true });
      if (!info.isFile() || info.nlink !== 1n) {
        throw new TraceValidationError("unsafe writer");
      }
      const size = Number(info.size);
      if (size === 0) {
        flags.add("empty_writer");
      }
      if (size > MAX_WRITER_BYTES) {
        flags.add("writer_capacity_exceeded");
      }
      const toRead = Math.min(size, MAX_WRITER_BYTES + MAX_RECORD_BYTES + 1);
      const buf = Buffer.alloc(toRead);
      const fd = fs.openSync(filePath, fs.constants.O_RDONLY);
      let actualRead = 0;
      try {
        while (actualRead < toRead) {
          const chunk = fs.readSync(fd, buf, actualRead, toRead - actualRead, actualRead);
          if (chunk <= 0) break;
          actualRead += chunk;
        }
      } finally {
        fs.closeSync(fd);
      }
      const data = buf.subarray(0, actualRead);
      let consumed = 0;
      while (consumed < MAX_WRITER_BYTES && consumed < data.length) {
        const maxEnd = Math.min(data.length, consumed + MAX_RECORD_BYTES + 1);
        const nlIndex = data.indexOf(0x0a, consumed);
        const lineEnd =
          nlIndex !== -1 && nlIndex < maxEnd ? nlIndex + 1 : maxEnd;
        const line = data.subarray(consumed, lineEnd);
        if (line.length === 0) break;
        consumed += line.length;
        if (line.length > MAX_RECORD_BYTES) {
          flags.add("record_capacity_exceeded");
          break;
        }
        if (line[line.length - 1] !== 0x0a) {
          flags.add("truncated_record");
          continue;
        }
        let parsed: unknown;
        try {
          const decoded = new TextDecoder("utf-8", { fatal: true }).decode(line);
          parsed = JSON.parse(decoded);
        } catch {
          flags.add("corrupt_record");
          continue;
        }
        if (!validRecord(parsed, runId)) {
          flags.add("invalid_record");
          continue;
        }
        events.push(parsed);
        if (events.length >= MAX_EVENTS) {
          flags.add("event_capacity_exceeded");
          return { events, flags, writerCount: names.length };
        }
      }
    } catch {
      flags.add("unreadable_writer");
    }
  }
  return { events, flags, writerCount: names.length };
}

type RequestAgg = {
  usage: Record<string, number>;
  sources: Set<string>;
  conflicts: Set<string>;
  roles: Set<string>;
};

function computeSummary(
  project: string,
  runId: string,
): { summary: Record<string, unknown>; events: Record<string, unknown>[] } {
  const validId = validateRunId(runId);
  const { events: rawEvents, flags, writerCount } = readEvents(project, validId);
  const unique = new Map<string, Record<string, unknown>>();
  let duplicateEvents = 0;
  for (const event of rawEvents) {
    const eventId = event.event_id as string;
    const old = unique.get(eventId);
    if (old !== undefined) {
      duplicateEvents += 1;
      if (!deepEqual(old, event)) {
        flags.add("conflicting_event_id");
      }
      continue;
    }
    unique.set(eventId, event);
  }
  const events = [...unique.values()];
  const spans = new Set(events.map((e) => e.span_id as string));
  const missingParents = [
    ...new Set(
      events
        .map((e) => e.parent_span_id as string | undefined)
        .filter((pid): pid is string => Boolean(pid) && !spans.has(pid)),
    ),
  ].sort();
  if (missingParents.length > 0) {
    flags.add("missing_parents");
  }
  const requests = new Map<string, RequestAgg>();
  let duplicateUsage = 0;
  let unlinked = 0;
  for (const event of events) {
    const integrity = event.integrity as {
      status: string;
      errors: string[];
      lost_events: number;
    };
    if (integrity.status !== "complete" || integrity.lost_events > 0) {
      flags.add("collection_incomplete");
      for (const err of integrity.errors) {
        flags.add(err);
      }
    }
    const eventName = event.event as string;
    if (eventName === "trace.incomplete") {
      flags.add("collection_incomplete");
    }
    if (eventName === "run.error" || eventName === "run.failed") {
      flags.add("run_failed");
    }
    if (eventName.startsWith("model.") || "usage" in event) {
      const requestId = event.provider_request_id as string | undefined;
      if (!requestId) {
        unlinked += 1;
        flags.add("uncorrelated_model_events");
        continue;
      }
      let req = requests.get(requestId);
      if (!req) {
        req = {
          usage: {},
          sources: new Set(),
          conflicts: new Set(),
          roles: new Set(),
        };
        requests.set(requestId, req);
      }
      if (typeof event.role === "string" && event.role) {
        req.roles.add(event.role);
      }
      const usage = event.usage as Record<string, unknown> | undefined;
      if (!usage) {
        continue;
      }
      if (req.sources.size > 0) {
        duplicateUsage += 1;
      }
      req.sources.add(usage.source as string);
      for (const field of TOKEN_FIELDS) {
        const num = usage[field];
        if (num === null || num === undefined) {
          continue;
        }
        const n = num as number;
        const old = req.usage[field];
        if (old !== undefined && old !== n) {
          req.conflicts.add(field);
          flags.add("conflicting_usage");
        }
        req.usage[field] = n;
      }
    }
  }
  const reqList = [...requests.values()];
  const totals: Record<string, number | null> = {};
  const subtotals: Record<string, number | null> = {};
  for (const field of TOKEN_FIELDS) {
    const values = reqList
      .filter((r) => field in r.usage && !r.conflicts.has(field))
      .map((r) => r.usage[field]);
    const sum = values.reduce((acc, v) => acc + v, 0);
    subtotals[field] = values.length > 0 ? sum : null;
    totals[field] =
      reqList.length > 0 && values.length === reqList.length && unlinked === 0
        ? sum
        : null;
  }
  if (totals.input_tokens === null || totals.output_tokens === null) {
    flags.add("usage_unknown");
  }
  if (
    totals.cache_read_input_tokens === null ||
    totals.cache_write_input_tokens === null
  ) {
    flags.add("cache_usage_unknown");
  }
  const totalTokens =
    totals.input_tokens !== null && totals.output_tokens !== null
      ? totals.input_tokens + totals.output_tokens
      : null;
  if (!events.some((e) => e.event === "run.start")) {
    flags.add("run_start_missing");
  }
  if (!events.some((e) => e.event === "run.end")) {
    flags.add("run_end_missing");
  }
  const lost = _LOST.get(`${path.resolve(project)}\0${validId}`) ?? 0;
  if (lost > 0) {
    flags.add("collection_lost");
  }
  const starts = events
    .filter((e) => e.event === "run.start")
    .map((e) => e.timestamp as string)
    .sort();
  const ends = events
    .filter((e) => e.event === "run.end")
    .map((e) => e.timestamp as string)
    .sort();
  const byRole = new Map<string, RequestAgg[]>();
  for (const req of reqList) {
    const role = req.roles.size === 1 ? [...req.roles][0] : "unknown";
    if (req.roles.size > 1) {
      flags.add("conflicting_role_attribution");
    }
    const bucket = byRole.get(role) ?? [];
    bucket.push(req);
    byRole.set(role, bucket);
  }
  const roleUsage: Record<string, Record<string, number | null>> = {};
  for (const role of [...byRole.keys()].sort()) {
    const rows = byRole.get(role)!;
    const values: Record<string, number | null> = {};
    for (const field of TOKEN_FIELDS) {
      const counts = rows
        .filter((r) => field in r.usage && !r.conflicts.has(field))
        .map((r) => r.usage[field]);
      values[field] =
        counts.length === rows.length
          ? counts.reduce((acc, v) => acc + v, 0)
          : null;
    }
    roleUsage[role] = {
      requests: rows.length,
      ...values,
      total_tokens:
        values.input_tokens !== null && values.output_tokens !== null
          ? values.input_tokens + values.output_tokens
          : null,
    };
  }
  const endEvents = events
    .filter((e) => e.event === "run.end")
    .sort((a, b) =>
      String(a.timestamp).localeCompare(String(b.timestamp)),
    );
  let outcome = "unknown";
  if (endEvents.length > 0) {
    const last = endEvents[endEvents.length - 1];
    const meta = isPlainObject(last.metadata) ? last.metadata : {};
    if (typeof last.status === "string") {
      outcome = last.status;
    } else if (typeof meta.outcome === "string") {
      outcome = meta.outcome;
    }
  }
  if (outcome === "failed" || outcome === "error") {
    flags.add("run_failed");
  }
  const nonRunFailureFlags = [...flags].filter((f) => f !== "run_failed");
  const allSources = new Set<string>();
  let observedRequests = 0;
  for (const req of reqList) {
    if (req.sources.size > 0) observedRequests += 1;
    for (const s of req.sources) allSources.add(s);
  }
  const summary: Record<string, unknown> = {
    schema_version: 1,
    run_id: validId,
    event_count: events.length,
    writer_count: writerCount,
    complete: nonRunFailureFlags.length === 0,
    flags: [...flags].sort(),
    missing_parent_span_ids: missingParents,
    run_outcome: outcome,
    duplicate_events: duplicateEvents,
    duplicate_usage_observations: duplicateUsage,
    lost_events_observed_in_process: lost,
    started_at: starts.length > 0 ? starts[0] : null,
    ended_at: ends.length > 0 ? ends[ends.length - 1] : null,
    usage: {
      requests: reqList.length,
      observed_requests: observedRequests,
      ...totals,
      total_tokens: totalTokens,
      known_subtotals: subtotals,
      sources: [...allSources].sort(),
      by_role: roleUsage,
      status:
        totalTokens !== null && !flags.has("conflicting_usage")
          ? "observed"
          : "unknown",
    },
    ordering: "timestamps are display order, not inferred causality",
  };
  events.sort((a, b) => {
    const cmpTs = String(a.timestamp) < String(b.timestamp) ? -1 : String(a.timestamp) > String(b.timestamp) ? 1 : 0;
    if (cmpTs !== 0) return cmpTs;
    const cmpW = String(a.writer_id) < String(b.writer_id) ? -1 : String(a.writer_id) > String(b.writer_id) ? 1 : 0;
    if (cmpW !== 0) return cmpW;
    return String(a.event_id) < String(b.event_id) ? -1 : String(a.event_id) > String(b.event_id) ? 1 : 0;
  });
  return { summary, events };
}

export function summarize(project: string, runId: string): Record<string, unknown> {
  return computeSummary(project, runId).summary;
}

function writeView(root: string, name: string, payload: Buffer): void {
  const target = childPath(root, name);
  const temporary = childPath(root, `.${name}-${randomHex()}`);
  try {
    const fd = fs.openSync(
      temporary,
      fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
      0o600,
    );
    try {
      let offset = 0;
      while (offset < payload.length) {
        offset += fs.writeSync(fd, payload, offset, payload.length - offset);
      }
    } finally {
      fs.closeSync(fd);
    }
    childPath(root, name);
    fs.renameSync(temporary, target);
  } finally {
    if (fs.existsSync(temporary)) {
      try {
        fs.unlinkSync(temporary);
      } catch {
        // Ignore cleanup failure.
      }
    }
  }
}

export function ingest(
  project: string,
  runId: string,
  record: unknown,
): string | null {
  const allowed = new Set([
    "schema_version",
    "provider_request_id",
    "model",
    "role",
    "session_id",
    "turn_id",
    "span_id",
    "parent_span_id",
    "usage",
    "evidence_refs",
  ]);
  if (
    !isPlainObject(record) ||
    Object.keys(record).some((k) => !allowed.has(k)) ||
    typeof record.schema_version !== "number" ||
    !Number.isInteger(record.schema_version) ||
    record.schema_version !== 1
  ) {
    throw new TraceValidationError(
      "ingest accepts only the normalized usage envelope",
    );
  }
  if (!record.provider_request_id || !record.model) {
    throw new TraceValidationError(
      "ingest requires provider_request_id and model",
    );
  }
  validateRunId(runId);
  const normalized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(record)) {
    if (key !== "schema_version") {
      normalized[key] = val;
    }
  }
  normalized.usage = normalizeUsage(record.usage, true);
  for (const [key, val] of Object.entries(normalized)) {
    if (ID_FIELDS.has(key)) {
      sanitizeText(val);
    }
  }
  if ("evidence_refs" in normalized) {
    normalizeRefs(normalized.evidence_refs);
  }
  return emit(project, "model.usage", { ...normalized, run_id: runId });
}

const HELP_TEXT = `usage: agent_trace.ts [-h] {report,ingest} ...

Bounded, local metadata tracing. This module never changes acceptance state.

positional arguments:
  {report,ingest}
    report         summarize local observable metadata
    ingest         import normalized usage metadata without provider calls

options:
  -h, --help       show this help message and exit
`;

const REPORT_HELP = `usage: agent_trace.ts report [-h] [--project PROJECT] --run-id RUN_ID [--write] [--require-complete]

options:
  -h, --help         show this help message and exit
  --project PROJECT  target project directory (default: .)
  --run-id RUN_ID    trace run identifier
  --write            write derived events.jsonl and summary.json
  --require-complete exit with code 1 when observation is incomplete
`;

const INGEST_HELP = `usage: agent_trace.ts ingest [-h] [--project PROJECT] --run-id RUN_ID [--file FILE]

options:
  -h, --help         show this help message and exit
  --project PROJECT  target project directory (default: .)
  --run-id RUN_ID    trace run identifier
  --file FILE        normalized metadata JSON file, or stdin (default: -)
`;

function readBoundedBytes(source: string, limit: number): Buffer {
  if (source === "-") {
    const chunks: Buffer[] = [];
    let total = 0;
    const chunkBuf = Buffer.alloc(4096);
    while (total < limit) {
      let bytesRead = 0;
      try {
        bytesRead = fs.readSync(0, chunkBuf, 0, Math.min(chunkBuf.length, limit - total), null);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EAGAIN") {
          sleepMs(5);
          continue;
        }
        throw error;
      }
      if (bytesRead <= 0) break;
      chunks.push(Buffer.from(chunkBuf.subarray(0, bytesRead)));
      total += bytesRead;
    }
    return Buffer.concat(chunks);
  }
  const fd = fs.openSync(source, fs.constants.O_RDONLY);
  try {
    const buf = Buffer.alloc(limit);
    let total = 0;
    while (total < limit) {
      const n = fs.readSync(fd, buf, total, limit - total, total);
      if (n <= 0) break;
      total += n;
    }
    return buf.subarray(0, total);
  } finally {
    fs.closeSync(fd);
  }
}

export function main(argv: string[] = process.argv.slice(2)): number {
  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  const command = argv[0];
  const rest = argv.slice(1);
  if (command !== "report" && command !== "ingest") {
    process.stderr.write(`agent_trace.ts: error: invalid choice: '${command}' (choose from 'report', 'ingest')\n`);
    return 2;
  }
  if (rest.includes("-h") || rest.includes("--help")) {
    process.stdout.write(command === "report" ? REPORT_HELP : INGEST_HELP);
    return 0;
  }
  let project = ".";
  let runId: string | null = null;
  let writeFlag = false;
  let requireComplete = false;
  let fileArg = "-";

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    const eqIndex = token.indexOf("=");
    const flag = eqIndex !== -1 ? token.slice(0, eqIndex) : token;
    const nextVal = (): string => {
      if (eqIndex !== -1) return token.slice(eqIndex + 1);
      if (i + 1 >= rest.length) {
        throw new TraceValidationError(`option ${flag} requires a value`);
      }
      i += 1;
      return rest[i];
    };
    try {
      if (flag === "--project") {
        project = nextVal();
      } else if (flag === "--run-id") {
        runId = nextVal();
      } else if (command === "report" && flag === "--write") {
        writeFlag = true;
      } else if (command === "report" && flag === "--require-complete") {
        requireComplete = true;
      } else if (command === "ingest" && flag === "--file") {
        fileArg = nextVal();
      } else {
        process.stderr.write(`agent_trace.ts: error: unrecognized argument: ${token}\n`);
        return 2;
      }
    } catch (error) {
      process.stderr.write(`agent_trace.ts: error: ${(error as Error).message}\n`);
      return 2;
    }
  }
  if (!runId) {
    process.stderr.write("agent_trace.ts: error: the following arguments are required: --run-id\n");
    return 2;
  }

  try {
    if (command === "report") {
      const { summary, events } = computeSummary(project, runId);
      if (writeFlag) {
        const traceRoot = safePath(project, runId, true);
        writeView(traceRoot, "events.jsonl", Buffer.concat(events.map(encodeRecord)));
        writeView(traceRoot, "summary.json", Buffer.from(JSON.stringify(summary, null, 2) + "\n", "utf8"));
      }
      process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
      return requireComplete && !summary.complete ? 1 : 0;
    }
    const payload = readBoundedBytes(fileArg, MAX_RECORD_BYTES + 1);
    if (payload.length > MAX_RECORD_BYTES) {
      throw new TraceValidationError("ingest metadata exceeds record capacity");
    }
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payload));
    const eventId = ingest(project, runId, parsed);
    process.stdout.write(JSON.stringify({ recorded: eventId !== null, event_id: eventId }) + "\n");
    return eventId ? 0 : 1;
  } catch (error) {
    process.stderr.write(JSON.stringify({ error: (error as Error).message }) + "\n");
    return 2;
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  process.exitCode = main();
}
