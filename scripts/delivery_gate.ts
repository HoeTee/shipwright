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
].join("\n");

interface ParsedArgs {
  help: boolean;
  action?: string;
  brief?: string;
  facts?: string;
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
