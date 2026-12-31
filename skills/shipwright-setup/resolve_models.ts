#!/usr/bin/env node
/** Evaluate a Flow step or a worker choice against observed host capabilities. */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

export class ValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValueError";
  }
}

export const HOSTS = new Set(["codex", "opencode", "claude", "cursor", "antigravity"]);
export const HOST_ALIASES: Record<string, string> = { agy: "antigravity" };
export const EFFORTS = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
] as const;
export const ALIASES = new Set(["auto", "inherit-parent"]);
export const MEDIA = new Set(["speech", "embedding", "video", "image"]);
export const ROLES = new Set(["planning", "implementation", "review", "competition", ...MEDIA]);

const PROFILE_ROW = /^<!-- shipwright-setup:v1 (.+) -->\r?\n?$/;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:/@+ -]{0,159}$/;
const DATE_STAMP = /-(?:19|20)\d{6}(?=$|-)/g;
const DOTTED_VERSION = /(?:^|[^0-9])(\d+)\.(\d+)(?:\.(\d+))?(?=$|[^0-9])/;
const HYPHEN_VERSION = /(?:^|-)(\d{1,2})-(\d{1,2})(?=$|-)/;
const SINGLE_VERSION = /(?:^|-|r|v)(\d{1,2})(?=$|-)/;

const BRAND_ORDER: Record<string, number> = {
  claude: 0,
  gemini: 1,
  gpt: 2,
  glm: 3,
  deepseek: 4,
  other: 5,
};
const TRANSIENT = new Set(["timeout", "rate-limited", "service-error"]);
const FAILURES = new Set([
  ...TRANSIENT,
  "unauthorized",
  "effort-unavailable",
  "model-unavailable",
  "empty-output",
  "rejected-output",
]);
const FALLBACK_POLICIES = new Set(["auto", "ask-human"]);
export const DEFAULT_WORKER_AGENT_ORDER = ["opencode", "codex", "claude", "native"] as const;
const POLICY_FIELDS: Record<string, string> = {
  "worker-orchestrator": "worker_orchestrator",
  "worker-agent": "worker_agent",
  "worker-agent-order": "worker_agent_order",
  "fallback-policy": "fallback_policy",
  "exclude-models": "exclude_models",
  "orca-seats": "orca_seats",
  "orca seats": "orca_seats",
};

type VersionTuple = [number, number, number];
type RankTuple = [number, number, VersionTuple | []];
type JsonRecord = Record<string, unknown>;

export interface ModelEntry {
  catalog_id: string;
  model: string;
  connection: string;
  source: string;
  requested_id: string | null;
  effective_ids: string[];
  capabilities: string[];
  efforts: string[];
  independent: boolean;
  isolated_write: boolean;
  model_override_verified: boolean;
  agent?: string;
  credential_ref?: string;
}

export interface Candidate {
  catalog_id: string;
  requested_id: string | null;
  expected_model: string;
  effective_ids: string[];
  connection: string;
  effort: string | null;
  agent?: string;
}

export interface ProfileRow {
  key: string[];
  value: unknown;
}

export interface WarningItem {
  code: string;
  message: string;
  remediation: string;
}

function isPlainObject(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

function keyString(key: readonly string[]): string {
  return JSON.stringify(key);
}

function normCase(filePath: string): string {
  return process.platform === "win32" ? filePath.replace(/\//g, "\\").toLowerCase() : filePath;
}

function splitLinesKeepEnds(buf: Buffer): Buffer[] {
  const lines: Buffer[] = [];
  let start = 0;
  let i = 0;
  while (i < buf.length) {
    if (buf[i] === 0x0a) {
      lines.push(buf.subarray(start, i + 1));
      i += 1;
      start = i;
    } else if (buf[i] === 0x0d) {
      if (i + 1 < buf.length && buf[i + 1] === 0x0a) {
        lines.push(buf.subarray(start, i + 2));
        i += 2;
      } else {
        lines.push(buf.subarray(start, i + 1));
        i += 1;
      }
      start = i;
    } else {
      i += 1;
    }
  }
  if (start < buf.length) {
    lines.push(buf.subarray(start));
  }
  return lines;
}

function splitTextLines(text: string): string[] {
  if (text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function partition(str: string, sep: string): [string, string, string] {
  const idx = str.indexOf(sep);
  if (idx === -1) return [str, "", ""];
  return [str.slice(0, idx), sep, str.slice(idx + sep.length)];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compareLex(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const cmp = compareLex(a[i], b[i]);
      if (cmp !== 0) return cmp;
    }
    return a.length - b.length;
  }
  const na = typeof a === "boolean" ? (a ? 1 : 0) : (a as number);
  const nb = typeof b === "boolean" ? (b ? 1 : 0) : (b as number);
  if (na < nb) return -1;
  if (na > nb) return 1;
  return 0;
}

function sleepSync(ms: number): void {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, ms);
}

export function normalize_host<T>(host: T): T extends string ? string : T {
  // The launcher name and the product name share one host record.
  if (typeof host === "string") {
    return (HOST_ALIASES[host] ?? host) as T extends string ? string : T;
  }
  return host as T extends string ? string : T;
}

export function profile_path(host: unknown, home?: string | null): string {
  const resolvedHome = home == null ? os.homedir() : home;
  const normalized = normalize_host(host);
  const directory = normalized === "claude" ? path.join(".claude", "rules") : ".agents";
  return path.join(resolvedHome, directory, "shipwright-models.md");
}

export function identifier(value: unknown): string {
  if (
    typeof value !== "string" ||
    !ID.test(value) ||
    value.includes("://") ||
    value.includes("--")
  ) {
    throw new ValueError("expected an identifier or configuration reference");
  }
  return value;
}

export function profile_rows(contents: Buffer): ProfileRow[] {
  const rows: ProfileRow[] = [];
  for (const lineBuf of splitLinesKeepEnds(contents)) {
    const line = lineBuf.toString("utf8");
    const match = PROFILE_ROW.exec(line);
    if (match) {
      let row: unknown;
      try {
        row = JSON.parse(match[1]);
      } catch {
        continue;
      }
      if (
        isPlainObject(row) &&
        Array.isArray(row.key) &&
        "value" in row &&
        row.key.every((part) => typeof part === "string")
      ) {
        rows.push({ key: row.key as string[], value: row.value });
      }
    }
  }
  return rows;
}

export function save_rows(
  filePath: string,
  changes: Map<string, { key: string[]; value: unknown }>,
): void {
  if (changes.size === 0) return;
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const lockName = crypto.createHash("sha256").update(normCase(resolved)).digest("hex");
  const lockPath = path.join(os.tmpdir(), `shipwright-setup-${lockName}.lock`);

  let lockFd: number | null = null;
  const deadline = Date.now() + 10_000;
  while (lockFd === null) {
    try {
      lockFd = fs.openSync(lockPath, "wx");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" || Date.now() >= deadline) {
        break;
      }
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > 30_000) {
          fs.unlinkSync(lockPath);
        }
      } catch {
        // Lock was removed concurrently.
      }
      sleepSync(10);
    }
  }
  try {
    update_rows(resolved, changes);
  } finally {
    if (lockFd !== null) {
      try {
        fs.closeSync(lockFd);
      } catch {
        // Ignore close error.
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // Ignore unlink error.
      }
    }
  }
}

export function update_rows(
  filePath: string,
  changes: Map<string, { key: string[]; value: unknown }>,
): void {
  const exists = fs.existsSync(filePath);
  const current = exists
    ? fs.readFileSync(filePath)
    : Buffer.from("# shipwright model configuration\n", "utf8");
  const currentRows = new Map<string, unknown>();
  for (const row of profile_rows(current)) {
    currentRows.set(keyString(row.key), row.value);
  }
  const pending = new Map<string, { key: string[]; value: unknown }>();
  for (const [kStr, entry] of changes.entries()) {
    if (!currentRows.has(kStr) || !isDeepStrictEqual(currentRows.get(kStr), entry.value)) {
      pending.set(kStr, entry);
    }
  }
  if (pending.size === 0) return;

  const keptLines: Buffer[] = [];
  for (const lineBuf of splitLinesKeepEnds(current)) {
    const lineRows = profile_rows(lineBuf);
    if (!lineRows.some((row) => pending.has(keyString(row.key)))) {
      keptLines.push(lineBuf);
    }
  }
  const parts: Buffer[] = [...keptLines];
  let updated = Buffer.concat(parts);
  if (updated.length > 0 && updated[updated.length - 1] !== 0x0a) {
    parts.push(Buffer.from("\n", "utf8"));
  }
  for (const { key, value } of pending.values()) {
    const payload = JSON.stringify({ key, value });
    parts.push(Buffer.from(`<!-- shipwright-setup:v1 ${payload} -->\n`, "utf8"));
  }
  updated = Buffer.concat(parts);

  const dir = path.dirname(filePath);
  const stagedName = path.join(
    dir,
    `.shipwright-models-${process.pid}-${crypto.randomBytes(6).toString("hex")}.tmp`,
  );
  fs.writeFileSync(stagedName, updated);
  try {
    if (exists) {
      const mode = fs.statSync(filePath).mode & 0o777;
      try {
        fs.chmodSync(stagedName, mode);
      } catch {
        // Ignore chmod restrictions on platforms that do not support POSIX modes.
      }
    }
    fs.renameSync(stagedName, filePath);
  } finally {
    try {
      fs.unlinkSync(stagedName);
    } catch {
      // Already moved into place or absent.
    }
  }
}

function assess(
  request: JsonRecord,
  key: [string, string],
  rows: Map<string, unknown>,
  changes: Map<string, { key: string[]; value: unknown }>,
): JsonRecord {
  // Each need is a capability plus its context, such as "local" or "git:login:github".
  const rawNeeds = "needs" in request ? request.needs : [];
  if (!Array.isArray(rawNeeds)) {
    throw new TypeError("expected a list of needs");
  }
  const needs = new Set(rawNeeds.map((need) => identifier(need)));
  const rawRefresh = "refresh" in request ? request.refresh : [];
  if (!Array.isArray(rawRefresh)) {
    throw new TypeError("expected a list for refresh");
  }
  const refresh = new Set(rawRefresh);
  const rawObserved = "observed" in request ? request.observed : {};
  if (!isPlainObject(rawObserved)) {
    throw new TypeError("expected an object for observed");
  }
  const observations = rawObserved;

  const missing: string[] = [];
  const gaps: string[] = [];
  for (const need of Array.from(needs).sort()) {
    const capabilityKey = [...key, "capability", need];
    const capKeyStr = keyString(capabilityKey);
    if (Object.prototype.hasOwnProperty.call(observations, need)) {
      if (observations[need] === true) {
        changes.set(capKeyStr, { key: capabilityKey, value: true });
      } else {
        gaps.push(need);
        if (rows.has(capKeyStr)) {
          changes.set(capKeyStr, { key: capabilityKey, value: false });
        }
      }
    } else if (refresh.has(need) || rows.get(capKeyStr) !== true) {
      missing.push(need);
    }
  }
  const status = missing.length > 0 ? "setup-required" : gaps.length > 0 ? "limited" : "ready";
  return { status, missing, gaps };
}

export function directory(status: unknown, body: unknown): { status: string; ids: string[] } {
  if (status === 401) {
    return { status: "unauthorized", ids: [] };
  }
  if (status !== 200) {
    return { status: "unavailable", ids: [] };
  }
  try {
    if (!isPlainObject(body) || !Array.isArray(body.data)) {
      return { status: "invalid-directory", ids: [] };
    }
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const row of body.data) {
      if (!isPlainObject(row) || !("id" in row)) {
        return { status: "invalid-directory", ids: [] };
      }
      const id = identifier(row.id);
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    if (ids.length > 0) {
      return { status: "ok", ids };
    }
  } catch {
    // Fall through to invalid-directory.
  }
  return { status: "invalid-directory", ids: [] };
}

export function model_entry(row: unknown): ModelEntry {
  if (!isPlainObject(row)) {
    throw new TypeError("expected a model entry object");
  }
  // Project only fields that belong to the settings and dispatch contract.
  const catalog_id = identifier(row.catalog_id);
  const model = identifier(row.model);
  const connection = identifier(row.connection);
  const source = identifier(row.source);
  const rawRequested = "requested_id" in row ? row.requested_id : row.catalog_id;
  const requested_id = rawRequested !== null && rawRequested !== undefined ? identifier(rawRequested) : null;

  const rawEffective = "effective_ids" in row ? row.effective_ids : [row.model];
  if (!Array.isArray(rawEffective)) {
    throw new TypeError("expected effective_ids list");
  }
  const effective_ids = Array.from(new Set(rawEffective.map((m) => identifier(m)))).sort();

  const rawCaps = "capabilities" in row ? row.capabilities : [];
  if (!Array.isArray(rawCaps)) {
    throw new TypeError("expected capabilities list");
  }
  const capabilities = Array.from(new Set(rawCaps.map((c) => identifier(c)))).sort();

  const rawEfforts = "efforts" in row ? row.efforts : [];
  if (!Array.isArray(rawEfforts)) {
    throw new TypeError("expected efforts list");
  }
  const effortSet = new Set<string>(EFFORTS);
  const knownEfforts = EFFORTS.filter((e) => rawEfforts.includes(e));
  const seenExtra = new Set<string>();
  const extraEfforts: string[] = [];
  for (const effort of rawEfforts) {
    if (typeof effort === "string" && effortSet.has(effort)) continue;
    const id = identifier(effort);
    if (!seenExtra.has(id)) {
      seenExtra.add(id);
      extraEfforts.push(id);
    }
  }

  const result: ModelEntry = {
    catalog_id,
    model,
    connection,
    source,
    requested_id,
    effective_ids,
    capabilities,
    efforts: [...knownEfforts, ...extraEfforts],
    independent: row.independent === true,
    isolated_write: row.isolated_write === true,
    model_override_verified: row.model_override_verified === true,
  };
  if (row.agent !== undefined && row.agent !== null) {
    result.agent = identifier(row.agent);
  }
  if ("credential_ref" in row) {
    result.credential_ref = identifier(row.credential_ref);
  }
  return result;
}

export function extract_version(slug: string): VersionTuple {
  const cleaned = slug.replace(DATE_STAMP, "");
  const dotted = DOTTED_VERSION.exec(cleaned);
  if (dotted) {
    return [-Number.parseInt(dotted[1], 10), -Number.parseInt(dotted[2], 10), -Number.parseInt(dotted[3] ?? "0", 10)];
  }
  const hyphen = HYPHEN_VERSION.exec(cleaned);
  if (hyphen) {
    return [-Number.parseInt(hyphen[1], 10), -Number.parseInt(hyphen[2], 10), 0];
  }
  const single = SINGLE_VERSION.exec(cleaned);
  if (single) {
    return [-Number.parseInt(single[1], 10), 0, 0];
  }
  return [1, 0, 0];
}

export function parse_model(model: string): [string, string, VersionTuple] {
  const lower = model.toLowerCase();
  const slashIdx = lower.lastIndexOf("/");
  const slug = slashIdx >= 0 ? lower.slice(slashIdx + 1) : lower;
  const ver = extract_version(slug);

  if (slug.includes("claude")) {
    let tier = "other";
    if (slug.includes("opus")) tier = "opus";
    else if (slug.includes("sonnet")) tier = "sonnet";
    else if (slug.includes("haiku")) tier = "haiku";
    return ["claude", tier, ver];
  }
  if (slug.includes("gemini")) {
    let tier = "other";
    if (slug.includes("neon")) tier = "neon";
    else if (slug.includes("pro") || slug.includes("ultra")) tier = "pro";
    else if (slug.includes("flash-lite") || slug.includes("lite")) tier = "flash-lite";
    else if (slug.includes("flash")) tier = "flash";
    return ["gemini", tier, ver];
  }
  if (slug.startsWith("gpt") || slug.includes("-gpt-")) {
    let tier = "other";
    if (slug.includes("astra")) tier = "astra";
    else if (slug.includes("sol")) tier = "sol";
    else if (slug.includes("luna")) tier = "luna";
    else if (slug.includes("terra")) tier = "terra";
    return ["gpt", tier, ver];
  }
  if (slug.startsWith("glm") || slug.includes("-glm-")) {
    const tier =
      slug.includes("flash") || slug.includes("air") || slug.includes("lite") ? "flash" : "main";
    return ["glm", tier, ver];
  }
  if (slug.startsWith("deepseek") || slug.includes("-deepseek-")) {
    let tier = "other";
    if (slug.includes("flash")) tier = "flash";
    else if (slug.includes("pro") || slug.includes("reasoner") || /(^|-)r\d+/.test(slug)) {
      tier = "pro";
    }
    return ["deepseek", tier, ver];
  }
  return ["other", "other", ver];
}

function version_label(ver: VersionTuple): string {
  if (ver[0] === 1 && ver[1] === 0 && ver[2] === 0) return "";
  const [major, minor, patch] = [-ver[0], -ver[1], -ver[2]];
  if (patch) return `${major}.${minor}.${patch}`;
  if (minor) return `${major}.${minor}`;
  return String(major);
}

export function family(model: string): string {
  const lower = model.toLowerCase();
  const slashIdx = lower.lastIndexOf("/");
  const slug = slashIdx >= 0 ? lower.slice(slashIdx + 1) : lower;
  const [brand, tier, ver] = parse_model(slug);
  const vlabel = version_label(ver);
  if (brand === "deepseek" && tier === "flash") return "deepseek-flash";
  if (brand === "gpt" && (tier === "astra" || tier === "sol" || tier === "luna" || tier === "terra")) {
    return vlabel ? `gpt-${vlabel}-${tier}` : `gpt-${tier}`;
  }
  if (brand === "glm") {
    const base = vlabel ? `glm-${vlabel}` : "glm";
    return tier === "flash" ? `${base}-flash` : base;
  }
  if ((brand === "claude" || brand === "gemini") && tier !== "other") {
    return vlabel ? `${brand}-${tier}-${vlabel}` : `${brand}-${tier}`;
  }
  return slug;
}

function matches_excluded(row: ModelEntry, excludedPatterns: readonly string[]): boolean {
  if (excludedPatterns.length === 0) return false;
  const values: string[] = [];
  for (const val of [row.model, row.catalog_id, row.requested_id, ...row.effective_ids]) {
    if (val) values.push(val.toLowerCase());
  }
  for (const pattern of excludedPatterns) {
    const pat = pattern.toLowerCase();
    const regex = new RegExp(`(^|[^a-z0-9])${escapeRegExp(pat)}([^a-z0-9]|$)`);
    if (values.some((val) => val === pat || regex.test(val))) {
      return true;
    }
  }
  return false;
}

function same_planning_tier(candidateModel: string, planningModel: string | null): boolean {
  if (!planningModel) return false;
  const [cBrand, cTier] = parse_model(candidateModel);
  const [pBrand, pTier] = parse_model(planningModel);
  if (pBrand === "gpt" && pTier === "astra") return cBrand === "gpt" && cTier === "astra";
  if (pBrand === "claude" && pTier === "opus") return cBrand === "claude" && cTier === "opus";
  if (pBrand === "gemini" && (pTier === "neon" || pTier === "pro")) {
    return cBrand === "gemini" && (cTier === "neon" || cTier === "pro");
  }
  return family(candidateModel) === family(planningModel);
}

function planning_rank(row: ModelEntry): RankTuple {
  const [brand, tier, ver] = parse_model(row.model);
  if (brand === "claude" && tier === "opus") return [0, 0, ver];
  if (brand === "gemini" && tier === "neon") return [1, 0, ver];
  if (brand === "gemini" && tier === "pro") return [1, 1, ver];
  if (brand === "gpt" && tier === "astra") return [2, 0, ver];
  if (brand === "glm" && tier === "main") return [3, 0, ver];
  if (brand === "deepseek" && tier === "flash") return [4, 0, ver];
  if (brand === "claude" && tier === "sonnet") return [5, 0, ver];
  if (brand === "gpt" && tier === "sol") return [5, 1, ver];
  if (brand === "deepseek" && tier === "pro") return [5, 2, ver];
  if (brand === "gemini" && tier === "flash") return [5, 3, ver];
  if (brand === "glm" && tier === "flash") return [5, 4, ver];
  if (brand !== "other") return [5, 5 + BRAND_ORDER[brand], ver];
  return [6, 0, ver];
}

function implementation_rank(
  row: ModelEntry,
  opts: {
    planningModel?: string | null;
    singleBrand?: boolean;
    singleModel?: boolean;
    explicitlyPreferred?: boolean;
  } = {},
): RankTuple | null {
  const {
    planningModel = null,
    singleBrand = false,
    singleModel = false,
    explicitlyPreferred = false,
  } = opts;
  const [brand, tier, ver] = parse_model(row.model);
  if (singleModel) return planning_rank(row);
  if (singleBrand) {
    const bIdx = BRAND_ORDER[brand];
    let sub: number;
    if (brand === "claude") {
      sub = tier === "sonnet" ? 0 : tier === "haiku" ? 1 : 2;
    } else if (brand === "gemini") {
      sub = tier === "flash" ? 0 : tier === "flash-lite" ? 1 : 2;
    } else if (brand === "gpt") {
      sub = tier === "sol" ? 0 : tier === "luna" ? 1 : tier === "terra" ? 2 : 3;
    } else if (brand === "glm") {
      sub = tier === "flash" ? 0 : tier === "main" ? 1 : 2;
    } else if (brand === "deepseek") {
      sub = tier === "flash" ? 0 : tier === "pro" ? 1 : 2;
    } else {
      sub = 0;
    }
    return [bIdx, sub, ver];
  }
  // Normal implementation pool: Claude and Gemini are reserved for planning unless explicitly preferred.
  if (brand === "claude" || brand === "gemini") {
    if (explicitlyPreferred) return [99, BRAND_ORDER[brand], ver];
    return null;
  }
  if (brand === "gpt" && tier === "astra") {
    // GPT Astra is eligible for implementation only when planning did not use GPT Astra (or explicitly preferred).
    if (planningModel && same_planning_tier(row.model, planningModel) && !explicitlyPreferred) {
      return null;
    }
    return [0, 0, ver];
  }
  if (brand === "gpt" && tier === "sol") return [1, 0, ver];
  if (brand === "glm" && tier === "main") return [2, 0, ver];
  if (brand === "deepseek" && tier === "flash") return [3, 0, ver];
  if (brand === "gpt" && tier === "luna") return [4, 0, ver];
  if (brand === "gpt" && tier === "terra") return [4, 1, ver];
  if (brand === "glm" && tier === "flash") return [4, 2, ver];
  if (brand === "gpt") return [4, 3, ver];
  if (brand === "deepseek") return [4, 4, ver];
  return [5, 0, ver];
}

function rank(
  row: ModelEntry,
  request: JsonRecord,
  opts: {
    explicitlyPreferred?: boolean;
    excludedPatterns?: readonly string[];
    planningModel?: string | null;
    singleBrand?: boolean;
    singleModel?: boolean;
  } = {},
): RankTuple | null {
  const {
    explicitlyPreferred = false,
    excludedPatterns = [],
    planningModel = null,
    singleBrand = false,
    singleModel = false,
  } = opts;
  if (matches_excluded(row, excludedPatterns)) return null;
  const role = request.role as string;
  const source = row.source;
  if (MEDIA.has(role)) {
    const configured = isPlainObject(request.plan_model) ? request.plan_model : {};
    return source === "volcengine" &&
      configured.connection === row.connection &&
      configured.model === row.model
      ? [0, 0, []]
      : null;
  }
  if (source !== "trusted-relay" && source !== "native" && source !== "volcengine") {
    return null;
  }
  if (role === "planning" || role === "review" || role === "competition") {
    return planning_rank(row);
  }
  return implementation_rank(row, {
    planningModel,
    singleBrand,
    singleModel,
    explicitlyPreferred,
  });
}

function effort_rank(effort: string | null, rowEfforts: readonly string[] = []): number {
  if (effort === null) return 0;
  const knownIdx = (EFFORTS as readonly string[]).indexOf(effort);
  if (knownIdx !== -1) return knownIdx + 1;
  const customIdx = rowEfforts.indexOf(effort);
  if (customIdx !== -1) return EFFORTS.length + customIdx + 1;
  return EFFORTS.length + 1;
}

function resolve_efforts(
  rowEfforts: readonly string[],
  role: string,
  request: JsonRecord,
  inherited: boolean,
): (string | null)[] {
  if (inherited || rowEfforts.length === 0) return [null];
  let sessionEffort = request.session_effort;
  if (sessionEffort === undefined || sessionEffort === null) {
    sessionEffort = request.parent_effort;
  }
  if (sessionEffort !== undefined && sessionEffort !== null) {
    const validated = identifier(sessionEffort);
    let targetIdx: number;
    const directIdx = rowEfforts.indexOf(validated);
    if (directIdx !== -1) {
      targetIdx = directIdx;
    } else if ((EFFORTS as readonly string[]).includes(validated)) {
      const wanted = (EFFORTS as readonly string[]).indexOf(validated);
      const atOrBelow: number[] = [];
      for (let idx = 0; idx < rowEfforts.length; idx++) {
        const level = rowEfforts[idx];
        const levelIdx = (EFFORTS as readonly string[]).indexOf(level);
        if (levelIdx !== -1 && levelIdx <= wanted) {
          atOrBelow.push(idx);
        }
      }
      targetIdx = atOrBelow.length > 0 ? atOrBelow[atOrBelow.length - 1] : 0;
    } else {
      targetIdx = rowEfforts.length - 1;
    }
    return rowEfforts.slice(0, targetIdx + 1).reverse();
  }
  if (role === "planning" || role === "review" || role === "competition" || request.complex === true) {
    return [...rowEfforts].reverse();
  }
  const targetIdx = rowEfforts.length >= 2 ? rowEfforts.length - 2 : 0;
  return rowEfforts.slice(0, targetIdx + 1).reverse();
}

function preference_index(row: ModelEntry, concretePreferences: readonly string[]): number | null {
  const keys = [row.catalog_id, row.requested_id, row.model];
  for (let idx = 0; idx < concretePreferences.length; idx++) {
    if (keys.includes(concretePreferences[idx])) return idx;
  }
  return null;
}

function feasible_rows(
  entries: readonly ModelEntry[],
  request: JsonRecord,
  preferences: readonly string[],
  excludedPatterns: readonly string[] = [],
): [ModelEntry, boolean][] {
  const role = request.role as string;
  const rawCaps = "capabilities" in request ? request.capabilities : [];
  if (!Array.isArray(rawCaps)) {
    throw new TypeError("expected capabilities list");
  }
  const required = MEDIA.has(role) ? new Set<string>([role]) : new Set<string>(["text", ...rawCaps]);
  if (required.has("worktree-write")) {
    required.add("tools");
    required.add("worktree-read");
  }
  const crossFamily = request.cross_family === true;
  const parent = request.parent_model as string | undefined | null;
  const comparison =
    "comparison_models" in request
      ? request.comparison_models
      : parent
        ? [parent]
        : [];
  if (crossFamily && (!Array.isArray(comparison) || comparison.length === 0)) {
    return [];
  }
  const excludedFamilies = crossFamily
    ? new Set((comparison as string[]).map((m) => family(m)))
    : new Set<string>();
  const hasAliasPreference = preferences.some((pref) => ALIASES.has(pref));

  const rows: [ModelEntry, boolean][] = [];
  for (const row of entries) {
    if (matches_excluded(row, excludedPatterns)) continue;
    const capSet = new Set(row.capabilities);
    let hasAllRequired = true;
    for (const reqCap of required) {
      if (!capSet.has(reqCap)) {
        hasAllRequired = false;
        break;
      }
    }
    if (!hasAllRequired) continue;
    if (!MEDIA.has(role) && !row.independent) continue;
    if (
      required.has("worktree-write") &&
      (!row.isolated_write || request.worktree_write_verified !== true)
    ) {
      continue;
    }
    if (excludedFamilies.has(family(row.model))) continue;
    const matchesParent =
      row.model === parent && row.connection === request.parent_connection;
    const inherited =
      !crossFamily &&
      !MEDIA.has(role) &&
      matchesParent &&
      request.inherit_verified === true &&
      (row.requested_id === null || hasAliasPreference);
    if (
      !inherited &&
      (row.requested_id === null ||
        (request.host === "cursor" && !row.model_override_verified))
    ) {
      continue;
    }
    rows.push([row, inherited]);
  }
  return rows;
}

function infer_planning_model(
  rows: readonly [ModelEntry, boolean][],
  request: JsonRecord,
  excludedPatterns: readonly string[] = [],
): string | null {
  const explicit = request.planning_model;
  if (explicit !== undefined && explicit !== null) {
    return identifier(explicit);
  }
  if (
    request.inherit_verified !== true &&
    request.parent_model !== undefined &&
    request.parent_model !== null
  ) {
    return identifier(request.parent_model);
  }
  const planReq: JsonRecord = { ...request, role: "planning" };
  const ranked: [RankTuple, string][] = [];
  for (const [row] of rows) {
    const score = rank(row, planReq, { excludedPatterns });
    if (score !== null) {
      ranked.push([score, row.model]);
    }
  }
  if (ranked.length === 0) return null;
  ranked.sort((a, b) => compareLex(a[0], b[0]));
  return ranked[0][1];
}

export function resolve_worker_agent_order(policy: JsonRecord = {}): string[] {
  const explicitOrder = Array.isArray(policy.worker_agent_order)
    ? (policy.worker_agent_order as string[])
    : null;
  const base =
    explicitOrder && explicitOrder.length > 0 ? explicitOrder : [...DEFAULT_WORKER_AGENT_ORDER];
  const legacyAgent =
    typeof policy.worker_agent === "string" && policy.worker_agent.length > 0
      ? policy.worker_agent
      : null;
  const raw = legacyAgent && !explicitOrder ? [legacyAgent, ...base] : base;
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!seen.has(item)) {
      seen.add(item);
      deduped.push(item);
    }
  }
  return deduped;
}

function agent_rank(agent: string | undefined, agentOrder: readonly string[]): number {
  if (agent === undefined) return agentOrder.length;
  const idx = agentOrder.indexOf(agent);
  return idx !== -1 ? idx : agentOrder.length;
}

function build_candidates(
  rows: readonly [ModelEntry, boolean][],
  request: JsonRecord,
  concretePreferences: readonly string[],
  opts: {
    excludedPatterns?: readonly string[];
    planningModel?: string | null;
    agentOrder?: readonly string[];
    singleBrand?: boolean;
    singleModel?: boolean;
  } = {},
): Candidate[] {
  const {
    excludedPatterns = [],
    planningModel = null,
    agentOrder = DEFAULT_WORKER_AGENT_ORDER,
    singleBrand = false,
    singleModel = false,
  } = opts;
  const role = request.role as string;
  const ordered: [unknown[], Candidate][] = [];

  for (const [row, inherited] of rows) {
    const explicitIdx = preference_index(row, concretePreferences);
    if (
      role === "implementation" &&
      !singleModel &&
      !inherited &&
      explicitIdx === null &&
      planningModel &&
      same_planning_tier(row.model, planningModel)
    ) {
      continue;
    }
    const preference = rank(row, request, {
      explicitlyPreferred: explicitIdx !== null,
      excludedPatterns,
      planningModel,
      singleBrand,
      singleModel,
    });
    if (preference === null) continue;
    const efforts = resolve_efforts(row.efforts, role, request, inherited);
    const explicitOrder: [number, number] =
      explicitIdx !== null ? [0, explicitIdx] : [1, concretePreferences.length];
    const agentOrderRank = agent_rank(row.agent, agentOrder);
    for (const effort of efforts) {
      const result: Candidate = {
        catalog_id: row.catalog_id,
        requested_id: inherited ? null : row.requested_id,
        expected_model: row.model,
        effective_ids: row.effective_ids,
        connection: row.connection,
        effort,
      };
      if (row.agent !== undefined) {
        result.agent = row.agent;
      }
      const order: unknown[] = [
        !inherited,
        explicitOrder,
        preference,
        agentOrderRank,
        -effort_rank(effort, row.efforts),
        row.source !== "trusted-relay",
      ];
      ordered.push([order, result]);
    }
  }
  ordered.sort((a, b) => compareLex(a[0], b[0]));
  return ordered.map(([, result]) => result);
}

export function candidates_with_gaps(
  entries: readonly ModelEntry[],
  request: JsonRecord,
  preferences: readonly string[],
  policy: JsonRecord | null = null,
): [Candidate[], string[]] {
  const pol = policy ?? {};
  const excluded: string[] = Array.isArray(pol.exclude_models)
    ? [...(pol.exclude_models as string[])]
    : [];
  const rawReqExcluded = request.exclude_models;
  if (rawReqExcluded !== undefined && rawReqExcluded !== null) {
    if (!Array.isArray(rawReqExcluded)) {
      throw new ValueError("expected a list of excluded models");
    }
    for (const item of rawReqExcluded) {
      excluded.push(identifier(item));
    }
  }
  const agentOrder = resolve_worker_agent_order(pol);
  const concretePreferences = preferences.filter((pref) => !ALIASES.has(pref));
  const rows = feasible_rows(entries, request, preferences, excluded);
  const role = request.role as string;
  if (role !== "implementation") {
    return [
      build_candidates(rows, request, concretePreferences, {
        excludedPatterns: excluded,
        agentOrder,
      }),
      [],
    ];
  }
  const planningModel = infer_planning_model(rows, request, excluded);
  const primary = build_candidates(rows, request, concretePreferences, {
    excludedPatterns: excluded,
    planningModel,
    agentOrder,
  });
  if (primary.length > 0) return [primary, []];
  const twoTier = build_candidates(rows, request, concretePreferences, {
    excludedPatterns: excluded,
    planningModel,
    agentOrder,
    singleBrand: true,
  });
  if (twoTier.length > 0) return [twoTier, []];
  const reused = build_candidates(rows, request, concretePreferences, {
    excludedPatterns: excluded,
    planningModel,
    agentOrder,
    singleModel: true,
  });
  if (reused.length > 0) return [reused, ["single-model-environment"]];
  return [[], []];
}

export function candidates(
  entries: readonly ModelEntry[],
  request: JsonRecord,
  preferences: readonly string[],
  policy: JsonRecord | null = null,
): Candidate[] {
  const [options] = candidates_with_gaps(entries, request, preferences, policy);
  return options;
}

export function choose(
  options: readonly Candidate[],
  attempts: readonly unknown[],
  rejectedConnections: Iterable<string> = [],
  fallbackPolicy = "auto",
): JsonRecord {
  if (!FALLBACK_POLICIES.has(fallbackPolicy)) {
    throw new ValueError("unknown fallback policy");
  }
  const skippedConnections = new Set<string>(rejectedConnections);
  const unavailableModels = new Set<string>();
  const unavailableEfforts = new Set<string>();
  const retries = new Map<string, number>();
  let previousFailure: JsonRecord = {};

  const receiptFields = ["catalog_id", "requested_id", "effective_id", "connection", "effort"] as const;

  for (let index = 0; index < attempts.length; index++) {
    const attempt = attempts[index];
    if (!isPlainObject(attempt)) {
      throw new TypeError("expected attempt object");
    }
    const status = attempt.status as string;
    const receipt: Record<string, string | null> = {};
    for (const field of receiptFields) {
      const val = attempt[field];
      receipt[field] = val !== undefined && val !== null ? identifier(val) : null;
    }
    const matched =
      options.find((option) =>
        receiptFields.every(
          (field) => field === "effective_id" || receipt[field] === option[field],
        ),
      ) ?? null;

    if (
      status === "accepted" &&
      matched &&
      receipt.effective_id !== null &&
      matched.effective_ids.includes(receipt.effective_id)
    ) {
      return { status: "accepted", receipt };
    }
    const reason = status === "accepted" ? "unverified-effective-model" : status;
    if (
      receipt.connection === null ||
      receipt.catalog_id === null ||
      (!FAILURES.has(status) && status !== "accepted")
    ) {
      throw new ValueError("invalid attempt status or missing dispatch identity");
    }
    if (attempt.side_effects !== "none") {
      return { status: "reconcile", reason, receipt };
    }
    previousFailure = { reason, receipt };
    const connection = receipt.connection;
    const modelKey = JSON.stringify([connection, receipt.catalog_id]);
    const variantKey = JSON.stringify([connection, receipt.catalog_id, receipt.effort]);
    if (status === "unauthorized") {
      skippedConnections.add(connection);
    } else if (status === "effort-unavailable") {
      unavailableEfforts.add(variantKey);
    } else if (TRANSIENT.has(status)) {
      const count = (retries.get(connection) ?? 0) + 1;
      retries.set(connection, count);
      if (fallbackPolicy === "auto") {
        if (matched && count === 1) {
          // Decide from the last receipt so a delayed second receipt cannot trigger a third call.
          if (index === attempts.length - 1 && !skippedConnections.has(connection)) {
            return { status: "retry", reason, selection: matched, receipt };
          }
        } else {
          skippedConnections.add(connection);
        }
      } else {
        skippedConnections.add(connection);
      }
    } else {
      unavailableModels.add(modelKey);
    }
  }

  const remaining = options.filter(
    (option) =>
      !skippedConnections.has(option.connection) &&
      !unavailableModels.has(JSON.stringify([option.connection, option.catalog_id])) &&
      !unavailableEfforts.has(JSON.stringify([option.connection, option.catalog_id, option.effort])),
  );

  if (fallbackPolicy === "ask-human" && Object.keys(previousFailure).length > 0) {
    return {
      status: "human-decision-required",
      fallback_policy: "ask-human",
      ...previousFailure,
      next_candidates: remaining,
    };
  }
  if (remaining.length > 0) {
    return { status: "selected", selection: remaining[0], ...previousFailure };
  }
  return { status: "unavailable", reason: "no-eligible-model", ...previousFailure };
}

function host_number(health: JsonRecord, name: string): [boolean, number | null] {
  const value = health[name];
  if (value === undefined || value === null) return [false, null];
  const finite = typeof value === "number" && Number.isFinite(value);
  return [true, finite ? value : null];
}

function host_flag(health: JsonRecord, name: string): boolean | null {
  const value = health[name];
  return typeof value === "boolean" ? value : null;
}

function host_identifiers(value: unknown): Set<string> | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) {
    throw new ValueError("expected a list of identifiers");
  }
  return new Set(value.map((item) => identifier(item)));
}

function live_catalog(value: unknown): Map<string, Set<string>> | null {
  if (value === undefined || value === null) return null;
  let rows: [unknown, unknown][];
  if (isPlainObject(value)) {
    rows = Object.entries(value);
  } else if (Array.isArray(value) && value.every((row) => isPlainObject(row))) {
    rows = value.map((row) => [
      row.slug,
      "supported_reasoning_levels" in row ? row.supported_reasoning_levels : [],
    ]);
  } else {
    throw new ValueError("expected a live model catalog");
  }
  if (!rows.every(([, levels]) => Array.isArray(levels))) {
    throw new ValueError("expected supported reasoning levels");
  }
  const result = new Map<string, Set<string>>();
  for (const [slug, levels] of rows) {
    result.set(identifier(slug), new Set((levels as unknown[]).map((lvl) => identifier(lvl))));
  }
  return result;
}

function chosen(
  health: JsonRecord,
  selection: JsonRecord,
  names: readonly string[],
  ...fallbacks: string[]
): string | null {
  for (const name of names) {
    const value = health[name];
    if (value !== undefined && value !== null) {
      return identifier(value);
    }
  }
  for (const fallback of fallbacks) {
    const value = selection[fallback];
    if (value !== undefined && value !== null) {
      return value as string;
    }
  }
  return null;
}

export function evaluate_host_health(
  host: string,
  health: unknown,
  result: JsonRecord,
): JsonRecord {
  if (!isPlainObject(health)) {
    throw new ValueError("expected a host_health object");
  }
  const strict = health.strict === true;
  const selection = isPlainObject(result.selection) ? result.selection : {};
  const hasSelection = Object.keys(selection).length > 0;
  const warnings: WarningItem[] = [];
  const checks: Record<string, boolean> = {};
  let block: string | null = null;

  const warn = (code: string, message: string, remediation: string): void => {
    warnings.push({ code, message, remediation });
  };

  const opencodeChecks = (): void => {
    // Every host that dispatches coding work to OpenCode reads the same compaction and skills signals.
    const [, context] = host_number(health, "limit_context");
    const [outputFound, output] = host_number(health, "limit_output");
    if (health.custom_provider === true) {
      checks.limit_context_ok = context !== null && context > 0;
      if (!checks.limit_context_ok) {
        warn(
          "opencode_missing_limit_context",
          "A custom provider model has no positive limit.context, so automatic compaction can be silently disabled.",
          "Set limit.context on the custom provider model in the OpenCode configuration, for example 1000000, then check again.",
        );
      }
      if (outputFound) {
        checks.limit_output_ok = output !== null && output > 0;
        if (!checks.limit_output_ok) {
          warn(
            "opencode_invalid_limit_output",
            "A custom provider model has a non-positive limit.output.",
            "Set limit.output on the custom provider model to a positive number, or remove it to use the host default, then check again.",
          );
        }
      }
    }
    const readable = host_flag(health, "skills_paths_readable");
    if (readable !== null) {
      checks.skills_paths_readable = readable;
      if (!readable) {
        warn(
          "opencode_skills_path_unreadable",
          "A configured skills path is not readable by OpenCode.",
          "Check the skills paths in the OpenCode configuration, correct the path or its permissions, then check again.",
        );
      }
    }
  };

  if (host === "opencode") {
    opencodeChecks();
  } else if (host === "codex") {
    const catalog = live_catalog(health.live_models);
    const model = chosen(
      health,
      selection,
      ["requested_id", "selected_model"],
      "requested_id",
      "expected_model",
    );
    const effort = chosen(health, selection, ["selected_effort", "effort"], "effort");
    if (catalog !== null && model !== null) {
      checks.codex_model_in_live_catalog = catalog.has(model);
      if (!catalog.has(model)) {
        warn(
          "codex_model_not_in_live_catalog",
          `Model ${model} is not in the live Codex catalog.`,
          "Run codex debug models, choose a listed slug, update the catalog and role preference, then check again.",
        );
        if (hasSelection) {
          block = "effort-or-model-not-in-live-catalog";
        }
      } else if (effort !== null) {
        const supported = catalog.get(model)!.has(effort);
        checks.codex_effort_supported = supported;
        if (!supported) {
          warn(
            "codex_effort_unsupported",
            `Effort ${effort} is not a supported reasoning level of ${model} in the live Codex catalog.`,
            "Choose a reasoning level that codex debug models reports for this model, or lower the effort, then check again.",
          );
          if (hasSelection) {
            block = "codex_effort_unsupported";
          }
        }
      }
    }
    const home = host_flag(health, "codex_home_matches_host");
    if (home !== null) {
      checks.codex_home_matches_host = home;
      if (!home) {
        warn(
          "codex_home_mismatch",
          "CODEX_HOME does not match the Codex host being checked.",
          "Check from the Codex host that uses the expected CODEX_HOME, or update the recorded profile, then check again.",
        );
      }
    }
  } else if (host === "claude") {
    const supported = host_identifiers(health.supported_models);
    const model = chosen(
      health,
      selection,
      ["selected_model", "requested_id"],
      "requested_id",
      "expected_model",
    );
    if (supported !== null && model !== null) {
      checks.claude_model_available = supported.has(model);
      if (!supported.has(model)) {
        warn(
          "claude_model_unavailable",
          `Model ${model} is not available in /model or supportedModels().`,
          "Choose a model that /model or the SDK lists, or make it available in this Claude Code host, then check again.",
        );
      }
    }
    const ready = host_flag(health, "agent_tool_ready");
    if (ready !== null) {
      checks.agent_tool_ready = ready;
      if (!ready) {
        warn(
          "claude_agent_tool_unavailable",
          "The Agent subagent tool is not ready in this Claude Code session.",
          "Check from a session where the Agent tool is available, or use a verified SDK worker path, then check again.",
        );
      }
    }
  } else if (host === "antigravity") {
    // Gemini plans, reviews and synthesizes in the main session; OpenCode is the coding worker it launches.
    const ready = host_flag(health, "opencode_cli_ready");
    if (ready !== null) {
      checks.opencode_cli_ready = ready;
      if (!ready) {
        warn(
          "antigravity_opencode_cli_unavailable",
          "The OpenCode CLI that Antigravity launches as its coding worker is not available.",
          "Install or restore the OpenCode CLI on the PATH of the Antigravity host, confirm opencode --version runs there, then check again.",
        );
      }
    }
    if (health.worker_agent !== undefined && health.worker_agent !== null) {
      const worker = identifier(health.worker_agent);
      checks.opencode_worker_configured = worker === "opencode";
      if (worker !== "opencode") {
        warn(
          "antigravity_unexpected_worker_agent",
          `Antigravity launches ${worker} as its coding worker instead of OpenCode.`,
          "Set the Antigravity coding worker agent to opencode so implementation follows the same role and catalog policy, then check again.",
        );
      }
    }
    opencodeChecks();
  }

  const escalated = warnings.length > 0 && (strict || block !== null);
  const status = result.status as string | undefined;
  if (
    escalated &&
    ("missing" in result || status === "selected" || status === "retry" || status === "unavailable")
  ) {
    if ("missing" in result) {
      result.status = "setup-required";
    } else {
      delete result.selection;
      result.reason = block ?? "host-health-failed";
      result.status = "setup-required";
    }
    result.remediation = warnings.map((w) => w.remediation);
  }
  result.warnings = warnings;
  result.host_health = {
    status: warnings.length === 0 ? "ready" : escalated ? "setup-required" : "warning",
    checks,
  };
  return result;
}

function parse_policy_value(field: string, rawValue: string): string | string[] {
  if (field === "exclude_models") {
    const items = rawValue
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => identifier(item));
    if (items.length === 0) {
      throw new ValueError("expected at least one excluded model identifier");
    }
    return items;
  }
  if (field === "worker_agent_order") {
    const items: string[] = [];
    const seen = new Set<string>();
    for (const rawItem of rawValue.split(",")) {
      const trimmed = rawItem.trim();
      if (!trimmed) continue;
      const agent = identifier(trimmed);
      if (!seen.has(agent)) {
        seen.add(agent);
        items.push(agent);
      }
    }
    if (items.length === 0) {
      throw new ValueError("expected at least one worker agent identifier");
    }
    return items;
  }
  if (field === "orca_seats") {
    const seats: string[] = [];
    for (const rawSeat of rawValue.split(",")) {
      const seat = rawSeat.trim();
      if (!seat) continue;
      const words = seat.split(/\s+/);
      if (words.length < 1 || words.length > 3 || words.some((w) => w.startsWith("-"))) {
        throw new ValueError("expected 1 to 3 non-flag tokens per orca seat");
      }
      seats.push(words.map((w) => identifier(w)).join(" "));
    }
    if (seats.length === 0) {
      throw new ValueError("expected at least one orca seat");
    }
    return seats;
  }
  const parsed = identifier(rawValue.trim());
  if (field === "fallback_policy" && !FALLBACK_POLICIES.has(parsed)) {
    throw new ValueError("unknown fallback policy");
  }
  return parsed;
}

export function parse_dispatch_policy(contents: Buffer, host?: string | null): JsonRecord {
  if (!contents || contents.length === 0) return {};
  const globalPolicy: JsonRecord = {};
  const scopedPolicy: JsonRecord = {};
  const targetHost = host ? normalize_host(host) : null;

  for (const raw of splitTextLines(stripBom(contents.toString("utf8")))) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("<!--")) continue;
    const [name, separator, value] = partition(line, ":");
    if (!separator) continue;
    const rawKey = name.trim().toLowerCase();
    const [prefix, dot, suffix] = partition(rawKey, ".");
    if (dot) {
      const keyHost = normalize_host(prefix);
      if (!HOSTS.has(keyHost)) continue;
      const field = POLICY_FIELDS[suffix];
      if (!field) continue;
      const parsed = parse_policy_value(field, value);
      if (targetHost !== null && keyHost === targetHost) {
        scopedPolicy[field] = parsed;
      }
      continue;
    }
    const field = POLICY_FIELDS[rawKey];
    if (!field) continue;
    const parsed = parse_policy_value(field, value);
    globalPolicy[field] = parsed;
  }
  return { ...globalPolicy, ...scopedPolicy };
}

export function legacy_preferences(
  contents: Buffer,
  roleLine: unknown,
  host?: string | null,
): string[] {
  if (!roleLine || typeof roleLine !== "string" || !contents || contents.length === 0) return [];
  const targetHost = host ? normalize_host(host) : null;
  let scoped: string[] = [];
  let generic: string[] = [];
  for (const line of splitTextLines(stripBom(contents.toString("utf8")))) {
    const [name, separator, value] = partition(line, ":");
    if (!separator) continue;
    const key = name.trim();
    const items = value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (key === roleLine) {
      generic = items;
    } else if (targetHost && key.includes(".")) {
      const [prefix, , suffix] = partition(key, ".");
      if (normalize_host(prefix.toLowerCase()) === targetHost && suffix === roleLine) {
        scoped = items;
      }
    }
  }
  return scoped.length > 0 ? scoped : generic;
}

function readBytesIfExists(filePath: string | null | undefined): Buffer {
  if (!filePath || !fs.existsSync(filePath)) return Buffer.alloc(0);
  return fs.readFileSync(filePath);
}

export function run(
  request: unknown,
  settingsPath: string,
  write = false,
  projectSettings: string | null = null,
): JsonRecord {
  if (!isPlainObject(request)) {
    throw new TypeError("expected request object");
  }
  if (!("host" in request)) {
    throw new ValueError("missing host");
  }
  const host = normalize_host(request.host);
  if (typeof host !== "string" || !HOSTS.has(host)) {
    throw new ValueError("unknown host");
  }
  const profileVal = "profile" in request ? request.profile : "default";
  const key: [string, string] = [host, identifier(profileVal)];

  const current = readBytesIfExists(settingsPath);
  const projectBytes = readBytesIfExists(projectSettings);
  let sharedClaude = Buffer.alloc(0);
  if (host === "claude") {
    const old = path.join(
      path.dirname(path.dirname(path.dirname(settingsPath))),
      ".agents",
      path.basename(settingsPath),
    );
    try {
      if (fs.statSync(old).isFile()) {
        sharedClaude = fs.readFileSync(old);
      }
    } catch {
      // Absent.
    }
  }

  const policy: JsonRecord = {
    ...parse_dispatch_policy(sharedClaude, host),
    ...parse_dispatch_policy(current, host),
    ...parse_dispatch_policy(projectBytes, host),
  };
  if (request.fallback_policy !== undefined && request.fallback_policy !== null) {
    const explicitPolicy = identifier(request.fallback_policy);
    if (!FALLBACK_POLICIES.has(explicitPolicy)) {
      throw new ValueError("unknown fallback policy");
    }
    policy.fallback_policy = explicitPolicy;
  }
  if (request.worker_agent_order !== undefined && request.worker_agent_order !== null) {
    if (!Array.isArray(request.worker_agent_order)) {
      throw new ValueError("expected a list of worker agent identifiers");
    }
    const items: string[] = [];
    const seen = new Set<string>();
    for (const item of request.worker_agent_order) {
      const agent = identifier(item);
      if (!seen.has(agent)) {
        seen.add(agent);
        items.push(agent);
      }
    }
    if (items.length === 0) {
      throw new ValueError("expected at least one worker agent identifier");
    }
    policy.worker_agent_order = items;
  }

  const rows = new Map<string, unknown>();
  for (const row of profile_rows(current)) {
    rows.set(keyString(row.key), row.value);
  }
  const changes = new Map<string, { key: string[]; value: unknown }>();
  let result: JsonRecord;

  if ("role" in request) {
    const role = request.role;
    if (typeof role !== "string" || !ROLES.has(role)) {
      throw new ValueError("unknown role");
    }
    const catalogKey = [...key, "models", role];
    const discovery = request.catalog;
    let entries: ModelEntry[];
    if (discovery !== undefined && discovery !== null) {
      if (!isPlainObject(discovery)) {
        throw new TypeError("expected catalog object");
      }
      const rawVerified = "verified_entries" in discovery ? discovery.verified_entries : [];
      if (!Array.isArray(rawVerified)) {
        throw new TypeError("expected verified_entries list");
      }
      entries = rawVerified.map((row) => model_entry(row));
      if (discovery.status === "ok") {
        if (!Array.isArray(discovery.entries)) {
          throw new TypeError("expected catalog entries list");
        }
        entries.push(...discovery.entries.map((row) => model_entry(row)));
      }
      if (entries.length > 0 && discovery.status === "ok") {
        changes.set(keyString(catalogKey), { key: catalogKey, value: entries });
      }
    } else {
      const saved = rows.get(keyString(catalogKey));
      const savedList = saved === undefined ? [] : saved;
      if (!Array.isArray(savedList)) {
        throw new TypeError("expected saved catalog list");
      }
      entries = savedList.map((row) => model_entry(row));
    }

    const discoveryObj = isPlainObject(discovery) ? discovery : null;
    const reason =
      discoveryObj && discoveryObj.status !== "ok"
        ? (discoveryObj.status as string)
        : "empty-catalog";

    const roleLine = request.role_line;
    let preferences = legacy_preferences(projectBytes, roleLine, host);
    if (preferences.length === 0) {
      preferences = legacy_preferences(current, roleLine, host);
    }
    if (preferences.length === 0 && sharedClaude.length > 0 && roleLine) {
      preferences = legacy_preferences(sharedClaude, roleLine, host);
    }
    if ("seat" in request) {
      const seat = request.seat;
      if (typeof seat !== "number" || !Number.isInteger(seat) || seat < 0) {
        throw new ValueError("expected a zero-based panel seat");
      }
      preferences = preferences.slice(seat, seat + 1);
    }

    const [optionsRaw, modelGaps] = candidates_with_gaps(entries, request, preferences, policy);
    let options = optionsRaw;
    const rawAttempts = "attempts" in request ? request.attempts : [];
    if (!Array.isArray(rawAttempts)) {
      throw new TypeError("expected attempts list");
    }
    const attempts = rawAttempts;

    if (entries.length === 0 && attempts.length === 0) {
      result = {
        status: discovery === undefined || discovery === null ? "setup-required" : "unavailable",
        reason,
      };
    } else if (!MEDIA.has(role) && request.worker_tool !== true && attempts.length === 0) {
      result = { status: "unavailable", reason: "no-verified-worker-tool" };
    } else {
      if (!MEDIA.has(role) && request.worker_tool !== true) {
        options = [];
      }
      const rawRejected = "rejected_connections" in request ? request.rejected_connections : [];
      if (!Array.isArray(rawRejected)) {
        throw new TypeError("expected rejected_connections list");
      }
      const rejected = new Set<string>(rawRejected as string[]);
      if (discoveryObj && discoveryObj.status === "unauthorized") {
        if (typeof discoveryObj.connection !== "string") {
          throw new TypeError("missing unauthorized connection");
        }
        rejected.add(discoveryObj.connection);
      }
      result = choose(
        options,
        attempts,
        rejected,
        (policy.fallback_policy as string | undefined) ?? "auto",
      );
      if (modelGaps.length > 0 && (result.status === "selected" || result.status === "retry")) {
        result.gaps = modelGaps;
      }
    }
  } else {
    result = assess(request, key, rows, changes);
  }

  if (Object.keys(policy).length > 0) {
    result.dispatch_policy = policy;
  }
  if ("host_health" in request) {
    let health = request.host_health;
    if (isPlainObject(health) && request.strict_host_health === true) {
      health = { ...health, strict: true };
    }
    evaluate_host_health(host, health, result);
  }
  if (write) {
    save_rows(settingsPath, changes);
  }
  return result;
}

interface ParsedArgs {
  action: "check" | "setup" | "directory";
  settings?: string;
  projectSettings?: string;
  help?: boolean;
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  let action: string | undefined;
  let settings: string | undefined;
  let projectSettings: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      return { action: "check", help: true };
    }
    if (arg === "--settings") {
      if (i + 1 >= argv.length) throw new ValueError("--settings requires a value");
      settings = argv[++i];
    } else if (arg.startsWith("--settings=")) {
      settings = arg.slice("--settings=".length);
    } else if (arg === "--project-settings") {
      if (i + 1 >= argv.length) throw new ValueError("--project-settings requires a value");
      projectSettings = argv[++i];
    } else if (arg.startsWith("--project-settings=")) {
      projectSettings = arg.slice("--project-settings=".length);
    } else if (arg.startsWith("-")) {
      throw new ValueError(`unknown option: ${arg}`);
    } else if (action === undefined) {
      action = arg;
    } else {
      throw new ValueError(`unexpected argument: ${arg}`);
    }
  }

  if (action !== "check" && action !== "setup" && action !== "directory") {
    throw new ValueError("expected action: check, setup, or directory");
  }
  return { action, settings, projectSettings };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(
      "Usage: node resolve_models.ts {check,setup,directory} [--settings PATH] [--project-settings PATH]\n",
    );
    return 0;
  }

  try {
    const rawStdin = fs.readFileSync(0);
    const request: unknown = JSON.parse(stripBom(rawStdin.toString("utf8")));
    if (!isPlainObject(request)) {
      throw new TypeError("expected JSON object on stdin");
    }
    let result: unknown;
    if (args.action === "directory") {
      if (!("http_status" in request)) {
        throw new ValueError("missing http_status");
      }
      result = directory(request.http_status, request.body);
    } else {
      if (!("host" in request)) {
        throw new ValueError("missing host");
      }
      const targetPath = args.settings ?? profile_path(request.host);
      result = run(request, targetPath, args.action === "setup", args.projectSettings ?? null);
    }
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  } catch {
    process.stdout.write('{"status":"invalid-input-or-settings"}\n');
    return 2;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  normCase(path.resolve(process.argv[1])) === normCase(fileURLToPath(import.meta.url));

if (isMain) {
  process.exitCode = main();
}
