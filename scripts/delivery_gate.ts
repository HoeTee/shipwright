#!/usr/bin/env node
/** Check one proposed delivery action against a Flow v1 brief and current facts. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const OPERATIONS: Record<string, readonly string[]> = {
  push: ["open_pr", "push"],
  open_pr: ["open_pr"],
  follow_up: ["follow_up"],
  comment: ["comment"],
  request_review: ["request_review"],
  merge: ["merge"],
};

export const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export type DeliveryDecision =
  | {
      allowed: true;
      action: string;
      candidate: string;
      repository: unknown;
      base: unknown;
      head_branch: unknown;
      pr: unknown;
    }
  | {
      allowed: false;
      reason: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireKey(obj: Record<string, unknown>, key: string): unknown {
  if (!(key in obj)) {
    throw new Error(`Missing key: ${key}`);
  }
  return obj[key];
}

/** Return a decision for an action. The caller supplies live forge facts. */
export function check(
  brief: Record<string, unknown>,
  action: string,
  facts: Record<string, unknown>,
): DeliveryDecision {
  if (!isRecord(brief) || !isRecord(facts)) {
    throw new TypeError("brief and facts must be JSON objects");
  }
  const auth = requireKey(brief, "authorization");
  const project = requireKey(brief, "project");
  if (!isRecord(auth) || !isRecord(project)) {
    throw new TypeError("authorization and project must be objects");
  }
  const head = requireKey(project, "candidate");
  const version = requireKey(brief, "version");
  if (version !== 1 || typeof head !== "string" || !SHA.test(head)) {
    return { allowed: false, reason: "invalid_candidate_pin" };
  }
  const ops = requireKey(auth, "operations");
  if (!Array.isArray(ops) || !ops.every((op) => typeof op === "string")) {
    return { allowed: false, reason: "invalid_operation_grants" };
  }
  const allowedGrants = OPERATIONS[action];
  if (!allowedGrants) {
    throw new Error(`Unknown action: ${action}`);
  }
  const readOnly = requireKey(auth, "read_only");
  if (readOnly !== false || !allowedGrants.some((op) => ops.includes(op))) {
    return { allowed: false, reason: "missing_operation_grant" };
  }
  if (facts.stop_pending !== false) {
    return { allowed: false, reason: "stop_pending" };
  }
  if (facts.verified_head !== head) {
    return { allowed: false, reason: "candidate_not_verified" };
  }
  if (!facts.repository || !facts.base || !facts.head_branch) {
    return { allowed: false, reason: "missing_destination" };
  }
  if (
    facts.head_branch === facts.default_branch ||
    facts.head_branch === facts.base ||
    !facts.default_branch
  ) {
    return { allowed: false, reason: "unsafe_feature_branch" };
  }
  if (action === "push") {
    if (facts.local_branch !== facts.head_branch) {
      return { allowed: false, reason: "feature_branch_mismatch" };
    }
    if (facts.rewrite !== false) {
      const expected = facts.observed_remote_head;
      if (
        !ops.includes("rewrite") ||
        typeof expected !== "string" ||
        !SHA.test(expected) ||
        facts.lease !== `refs/heads/${facts.head_branch}:${expected}`
      ) {
        return { allowed: false, reason: "rewrite_without_exact_lease" };
      }
    }
  } else if (facts.observed_remote_head !== head) {
    return { allowed: false, reason: "remote_head_mismatch" };
  }
  if (action === "open_pr" && facts.existing_pr !== false) {
    return { allowed: false, reason: "reconcile_existing_pr" };
  }
  if (
    action === "follow_up" ||
    action === "comment" ||
    action === "request_review" ||
    action === "merge"
  ) {
    if (facts.pr_state !== "OPEN" || !facts.pr) {
      return { allowed: false, reason: "pr_not_open" };
    }
  }
  if (action === "merge") {
    if (
      facts.reviewed_head !== head ||
      facts.required_checks_head !== head ||
      facts.required_approvals_met !== true ||
      (facts.independent_verdict !== "PASS" && facts.independent_verdict !== "PASS+NOTES") ||
      facts.mergeable !== true
    ) {
      return { allowed: false, reason: "landing_requirements_pending" };
    }
  }
  return {
    allowed: true,
    action,
    candidate: head,
    repository: facts.repository,
    base: facts.base,
    head_branch: facts.head_branch,
    pr: facts.pr ?? null,
  };
}

export function git(worktree: string, ...args: string[]): string {
  const res = spawnSync("git", ["-C", worktree, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed with status ${res.status}`);
  }
  return (res.stdout ?? "").trim();
}

const TIERS = ["HIGH", "MED-AI/Sys", "MED-UI", "MED-Logic", "LOW"] as const;
type Tier = typeof TIERS[number];
type Mode = "feature" | "fix" | "qa-maintain" | "docs";
type GateResult = { allowed: true } | {
  allowed: false;
  reason: string;
  blocked_paths?: string[];
  triggered_paths?: string[];
  assets?: string[];
};
interface Policy {
  tiers?: Partial<Record<Tier, string[]>>;
  holdout_paths?: string[];
  architecture_paths?: string[];
  public_asset_globs?: string[];
}

function globs(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((g) => typeof g === "string" && g.length)) {
    throw new Error("Expected an array of path globs");
  }
  return value;
}

function loadPolicy(file: string): Policy {
  if (!fs.existsSync(file)) return {};
  const raw = readJsonUtf8Sig(file);
  if (!isRecord(raw)) throw new Error("Invalid policy");
  const tiers: Policy["tiers"] = {};
  if (raw.tiers !== undefined) {
    if (!isRecord(raw.tiers)) throw new Error("Invalid tiers");
    for (const tier of TIERS) tiers[tier] = globs(raw.tiers[tier]);
  }
  return {
    tiers,
    holdout_paths: globs(raw.holdout_paths),
    architecture_paths: globs(raw.architecture_paths),
    public_asset_globs: globs(raw.public_asset_globs),
  };
}

function matches(file: string, patterns: string[] = []): boolean {
  return patterns.some((pattern) => path.posix.matchesGlob(file, pattern.endsWith("/") ? `${pattern}**` : pattern));
}

const triggers: Record<Tier, RegExp> = {
  HIGH: /state[-_]?machine|concurren|retr(?:y|ies)|lease|sync|formal|\.tla$/i,
  "MED-AI/Sys": /protocol|wire|stream|websocket|realtime|\b(?:ws|sse)\b|prompt|context|migrat|\.sql$|deploy|recover/i,
  "MED-UI": /\.(?:tsx|jsx|vue|svelte|css|scss|html)$|(?:^|\/)(?:ui|web|frontend|components?|pages|views|modals|forms|routes|routing|layouts?)(?:[./]|$)/i,
  "MED-Logic": /serializ|pars|redact|sanitiz|encod|decod|reduc|compact|pagin/i,
  LOW: /.*/,
};

export function classifyTier(files: string[], policy: Policy = {}): Tier {
  return TIERS.find((tier) => files.some((f) => triggers[tier].test(f) || matches(f, policy.tiers?.[tier]))) ?? "LOW";
}

function optionalJson(file: string): unknown {
  try { return readJsonUtf8Sig(file); } catch { return undefined; }
}

export function checkGateEvidence(evidence: unknown, head: string, tier: Tier): GateResult {
  if (!isRecord(evidence)) return { allowed: false, reason: "GATE_EVIDENCE_MISSING" };
  if (evidence.sha !== head && evidence.sha !== head.slice(0, 7)) {
    return { allowed: false, reason: "GATE_EVIDENCE_SHA_MISMATCH" };
  }
  if (evidence.passed !== true) return { allowed: false, reason: "GATE_EVIDENCE_FAILED" };
  const rank = TIERS.findIndex((t) => t === evidence.tier);
  if (rank < 0 || rank > TIERS.indexOf(tier)) {
    return { allowed: false, reason: "GATE_EVIDENCE_TIER_INSUFFICIENT" };
  }
  if (tier === "MED-UI") {
    const driver = typeof evidence.driver === "string" ? evidence.driver.trim() : "";
    if (!driver || /^mock[-.]html$/i.test(driver) || evidence.consoleErrors !== 0 || evidence.pageErrors !== 0) {
      return { allowed: false, reason: "GATE_EVIDENCE_UI_INVALID" };
    }
  }
  if (tier === "HIGH") {
    const formal = isRecord(evidence.checks) && evidence.checks.formal;
    if (evidence.formalPassed !== true && formal !== true && !(isRecord(formal) && formal.passed === true)) {
      return { allowed: false, reason: "GATE_EVIDENCE_FORMAL_MISSING" };
    }
  }
  return { allowed: true };
}

const holdouts = [".shipwright/e2e/", ".shipwright/formal/", "e2e/", "formal/", ".agents/skills/verify-*/", ".claude/skills/verify-*/"];

export function checkHoldoutLock(files: string[], mode: Mode = "feature", policy: Policy = {}): GateResult {
  if (mode === "qa-maintain") return { allowed: true };
  const patterns = holdouts.concat(policy.holdout_paths ?? []);
  const blocked_paths = files.filter((f) => matches(f, patterns));
  return blocked_paths.length ? { allowed: false, reason: "HOLDOUT_MUTATION_BLOCKED", blocked_paths } : { allowed: true };
}

const publicJs = /(?:^|\/)public\/[^/]+\.js$/i;
const architecture = /(?:^|\/)(?:contracts|proto|migrations)\/|openapi|\.sql$/i;

export function checkArchitectureDocSync(worktree: string, files: string[], policy: Policy = {}, stack?: unknown): GateResult {
  const triggered_paths = files.filter((f) => architecture.test(f) || publicJs.test(f) || matches(f, policy.architecture_paths));
  if (!triggered_paths.length) return { allowed: true };
  const exists = (f: string) => fs.existsSync(path.join(worktree, f));
  const adrs = ["adr/", "docs/adr/"].filter(exists);
  const designOk = exists("DESIGN.md") === files.includes("DESIGN.md");
  const adrFiles = files.filter((f) => /^(?:docs\/)?adr\//.test(f));
  const adrOk = (!adrs.length && !adrFiles.length) || adrFiles.some(exists);
  if (designOk && adrOk) return { allowed: true };
  if (isRecord(stack) && Array.isArray(stack.docs) && stack.docs.some((doc) =>
    isRecord(doc) && (doc.status === "pending" || doc.status === "open" || doc.status === "planned")
  )) return { allowed: true };
  return { allowed: false, reason: "ARCHITECTURE_DOC_SYNC_REQUIRED", triggered_paths };
}

function versionChanged(diff: string, basename: string): boolean {
  const escaped = basename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const reference = new RegExp(`(?<![\\w.-])${escaped}\\?v=([^\\s&#"'\x60<>)]+)`, "g");
  const added = new Set<string>();
  const removed = new Set<string>();
  for (const line of diff.split("\n")) {
    if (!/^[+-]/.test(line) || /^(?:\+\+\+|---) /.test(line)) continue;
    const versions = line[0] === "+" ? added : removed;
    for (const match of line.matchAll(reference)) versions.add(match[1]);
  }
  return [...added].some((v) => !removed.has(v));
}

export function checkUnhashedPublicAssets(worktree: string, range: string, modified: string[], policy: Policy = {}): GateResult {
  const assets = modified.filter((file) => {
    if (!publicJs.test(file) && !matches(file, policy.public_asset_globs)) return false;
    const name = path.posix.basename(file);
    if (/\.[a-f\d]{8,}\.js$/i.test(name)) return false;
    const diff = git(worktree, "diff", "--no-ext-diff", "--no-textconv", "--no-color", "-U0", range, "--", `:(exclude,literal)${file}`);
    return !versionChanged(diff, name);
  });
  return assets.length ? { allowed: false, reason: "UNHASHED_PUBLIC_ASSET_PROTOCOL_DRIFT", assets } : { allowed: true };
}

export function evaluateHardeningGates(worktree: string, diffBase: string, mode: Mode = "feature", deliveryStack?: string,
  head = git(worktree, "rev-parse", "HEAD")): GateResult {
  const base = git(worktree, "rev-parse", "--verify", "--end-of-options", `${diffBase}^{commit}`);
  const range = `${base}..${head}`;
  const policy = loadPolicy(path.join(worktree, ".shipwright/policy.json"));
  // The name-status stream also gives us the old path for moves out of holdouts.
  const fields = git(worktree, "diff", "--name-status", "-z", "-M", range, "--").split("\0");
  const files: string[] = [];
  const modified: string[] = [];
  for (let i = 0; i < fields.length - 1;) {
    const status = fields[i++];
    const file = fields[i++];
    files.push(file);
    if (status.startsWith("R")) files.push(fields[i++]);
    if (status === "M") modified.push(file);
  }
  const lock = checkHoldoutLock(files, mode, policy);
  if (!lock.allowed) return lock;
  const docs = checkArchitectureDocSync(worktree, files, policy, deliveryStack && optionalJson(deliveryStack));
  if (!docs.allowed) return docs;
  const assets = checkUnhashedPublicAssets(worktree, range, modified, policy);
  if (!assets.allowed) return assets;
  const evidence = optionalJson(path.join(worktree, `.shipwright/evidence/gate-${head.slice(0, 7)}.json`));
  return checkGateEvidence(evidence, head, classifyTier(files, policy));
}

const HELP_TEXT = [
  `usage: delivery_gate.ts [-h] {${Object.keys(OPERATIONS).join(",")}} --brief BRIEF --facts FACTS`,
  "",
  "Check one proposed delivery action against a Flow v1 brief and current facts.",
  "",
  "positional arguments:",
  `  {${Object.keys(OPERATIONS).join(",")}}`,
  "",
  "options:",
  "  -h, --help     show this help message and exit",
  "  --brief BRIEF",
  "  --facts FACTS",
  "  --diff-base REF",
  "  --mode {feature,fix,qa-maintain,docs} (default: feature)",
  "  --delivery-stack PATH",
].join("\n");

interface ParsedArgs {
  help: boolean;
  action?: string;
  brief?: string;
  facts?: string;
  diffBase?: string;
  mode?: Mode;
  deliveryStack?: string;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = { help: false };
  const positionals: string[] = [];
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      out.help = true;
      return out;
    }
    if (arg.startsWith("--")) {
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
      if (flag === "--brief") {
        out.brief = takeValue();
      } else if (flag === "--facts") {
        out.facts = takeValue();
      } else if (flag === "--diff-base") {
        out.diffBase = takeValue();
        if (!out.diffBase) throw new Error("--diff-base requires a ref");
      } else if (flag === "--mode") {
        const mode = takeValue();
        if (mode !== "feature" && mode !== "fix" && mode !== "qa-maintain" && mode !== "docs") {
          throw new Error("invalid mode: expected feature, fix, qa-maintain or docs");
        }
        out.mode = mode;
      } else if (flag === "--delivery-stack") {
        out.deliveryStack = takeValue();
      } else {
        throw new Error(`unrecognized arguments: ${arg}`);
      }
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized arguments: ${arg}`);
    } else {
      positionals.push(arg);
      i += 1;
    }
  }
  if (positionals.length === 0) {
    throw new Error("the following arguments are required: action");
  }
  if (positionals.length > 1) {
    throw new Error(`unrecognized arguments: ${positionals.slice(1).join(" ")}`);
  }
  const action = positionals[0];
  if (!(action in OPERATIONS)) {
    throw new Error(
      `argument action: invalid choice: '${action}' (choose from ${Object.keys(OPERATIONS)
        .map((k) => `'${k}'`)
        .join(", ")})`,
    );
  }
  out.action = action;
  const missing: string[] = [];
  if (out.brief === undefined) missing.push("--brief");
  if (out.facts === undefined) missing.push("--facts");
  if (missing.length > 0) {
    throw new Error(`the following arguments are required: ${missing.join(", ")}`);
  }
  return out;
}

function readJsonUtf8Sig(filePath: string): unknown {
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(raw);
}

export function main(argv: string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(
      `delivery_gate.ts: error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }
  let result: DeliveryDecision;
  try {
    const brief = readJsonUtf8Sig(args.brief!);
    const facts = readJsonUtf8Sig(args.facts!);
    if (!isRecord(brief) || !isRecord(facts)) {
      throw new TypeError("brief and facts must be objects");
    }
    const project = requireKey(brief, "project");
    if (!isRecord(project)) {
      throw new TypeError("project must be an object");
    }
    const worktreeRaw = requireKey(project, "worktree");
    if (typeof worktreeRaw !== "string") {
      throw new TypeError("worktree must be a string");
    }
    const worktree = fs.realpathSync(worktreeRaw);
    const toplevel = fs.realpathSync(git(worktree, "rev-parse", "--show-toplevel"));
    if (toplevel !== worktree) {
      throw new Error("brief must name the actual worktree root");
    }
    const candidate = requireKey(project, "candidate");
    if (candidate !== git(worktree, "rev-parse", "HEAD")) {
      result = { allowed: false, reason: "local_head_mismatch" };
    } else {
      if (args.action === "push") {
        facts.local_branch = git(worktree, "branch", "--show-current");
      }
      result = check(brief, args.action!, facts);
      if (result.allowed && args.diffBase) {
        const gate = evaluateHardeningGates(worktree, args.diffBase, args.mode, args.deliveryStack, result.candidate);
        if (!gate.allowed) result = gate;
      }
    }
  } catch {
    result = { allowed: false, reason: "invalid_delivery_input" };
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
  return result.allowed ? 0 : 1;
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
