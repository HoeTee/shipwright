#!/usr/bin/env node
/** Render an explicit task-state snapshot as a standalone progress interface. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseIsoWithZone, renderAnswerProgress } from "./answer_progress.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const STATUSES = new Set([
  "running",
  "waiting_user",
  "blocked",
  "failed",
  "not_started",
  "completed",
]);
export const REVIEW_PHASES = new Set(["prepare", "review", "human_review"]);
export const LEGACY_PHASES = new Set(["pre_pr", "in_pr", "post_pr"]);
export const TEMPLATE = path.resolve(HERE, "..", "assets", "progress.html");

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function setsEqual(a: Set<unknown>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of b) {
    if (!a.has(item)) return false;
  }
  return true;
}

function urlScheme(href: string): string {
  try {
    return new URL(href).protocol.slice(0, -1).toLowerCase();
  } catch {
    return "";
  }
}

export function timestamp(value: string): void {
  parseIsoWithZone(value);
}

export function validate(state: Record<string, any>): void {
  if (!isRecord(state)) {
    throw new Error("State must be a JSON object");
  }
  for (const field of [
    "task_id",
    "project",
    "title",
    "scope",
    "current_action",
    "user_message",
    "updated_at",
    "source_commit",
  ]) {
    if (typeof state[field] !== "string" || !state[field].trim()) {
      throw new Error(`Missing nonempty text field: ${field}`);
    }
  }
  timestamp(state.updated_at);
  if (!STATUSES.has(state.status)) {
    throw new Error("Invalid task status");
  }
  const goal = isRecord(state.goal) ? state.goal : {};
  if (!["review", "end_to_end", "scoped"].includes(goal.mode) || !goal.description) {
    throw new Error("Record the user's overall goal and its mode");
  }
  if (goal.mode === "scoped" && !goal.scope_confirmation) {
    throw new Error("A narrowed scope requires an explicit user instruction");
  }
  const criteria = goal.criteria;
  if (!Array.isArray(criteria) || criteria.length === 0) {
    throw new Error("Provide the goal's completion criteria");
  }
  for (const criterion of criteria) {
    if (
      !isRecord(criterion) ||
      !["passed", "pending", "not_applicable"].includes(criterion.status) ||
      !criterion.title ||
      !criterion.id
    ) {
      throw new Error("Invalid completion criterion");
    }
    if (criterion.status === "passed" && !criterion.evidence) {
      throw new Error("Passed completion criteria require evidence");
    }
    if (criterion.status === "not_applicable" && !criterion.reason) {
      throw new Error("Excluded criteria require a reason tied to the user's goal");
    }
  }
  if (state.status === "completed" && criteria.some((item) => item.status === "pending")) {
    throw new Error("Overall task cannot be completed while required stages remain pending");
  }
  for (const field of [
    "user_actions",
    "phases",
    "results",
    "issues",
    "checks",
    "files",
    "history",
    "links",
  ]) {
    if (!Array.isArray(state[field])) {
      throw new Error(`Expected list: ${field}`);
    }
  }
  if ((state.user_actions.length > 0) !== (state.status === "waiting_user")) {
    throw new Error(
      "Required user actions belong only to waiting_user; use next_step for proposals",
    );
  }
  const allowedActionKinds = new Set([
    "technical_replan",
    "final_review",
    "target_acceptance",
    "missing_information",
  ]);
  for (const action of state.user_actions) {
    if (!isRecord(action)) {
      throw new Error("User actions need question, recommendation and impact");
    }
    if (action.kind !== undefined && action.kind !== null && !allowedActionKinds.has(action.kind)) {
      throw new Error(
        "Action kind must distinguish technical_replan, final_review, target_acceptance or missing_information",
      );
    }
    if (
      !["question", "recommendation", "impact"].every(
        (key) => typeof action[key] === "string" && action[key].trim(),
      )
    ) {
      throw new Error("User actions need question, recommendation and impact");
    }
    if (
      !["instruction", "reply_hint"].some(
        (key) => typeof action[key] === "string" && action[key].trim(),
      )
    ) {
      throw new Error("User actions need a concrete instruction or direct-reply hint");
    }
  }
  const phaseIds = new Set(state.phases.map((item: unknown) => (isRecord(item) ? item.id : undefined)));
  if (
    (!setsEqual(phaseIds, REVIEW_PHASES) && !setsEqual(phaseIds, LEGACY_PHASES)) ||
    state.phases.length !== 3 ||
    !phaseIds.has(state.phase)
  ) {
    throw new Error("Provide the three distinct phases and a matching active phase");
  }
  for (const item of state.phases) {
    if (!isRecord(item) || !STATUSES.has(item.status)) {
      throw new Error("Invalid phase status");
    }
  }
  if (
    (state.status === "blocked" || state.status === "failed") &&
    !state.issues.some((item: unknown) => isRecord(item) && Boolean(item.blocking))
  ) {
    throw new Error("Blocked/failed tasks need an explicit blocking issue and owner");
  }
  for (const issue of state.issues) {
    if (
      !isRecord(issue) ||
      !["title", "impact", "owner", "next_action"].every(
        (key) => typeof issue[key] === "string" && issue[key].trim(),
      )
    ) {
      throw new Error("Issues need title, impact, owner and next_action");
    }
    if (typeof issue.blocking !== "boolean") {
      throw new Error("Issue blocking must be a boolean");
    }
  }
  const nextStep = isRecord(state.next_step) ? state.next_step : {};
  if (
    !["automatic", "proposal", "none"].includes(nextStep.kind) ||
    !nextStep.text ||
    !nextStep.owner
  ) {
    throw new Error("Next step needs owner, text and kind: automatic/proposal/none");
  }
  if (state.status === "completed" && nextStep.kind === "automatic") {
    throw new Error("Completed snapshots must not claim background continuation");
  }
  for (const checkItem of state.checks) {
    if (!isRecord(checkItem) || !["passed", "failed", "not_run"].includes(checkItem.status)) {
      throw new Error("Check status must be passed/failed/not_run");
    }
    if (checkItem.observed_at) {
      timestamp(checkItem.observed_at);
    }
  }

  const checkLinks = (value: unknown): void => {
    if (isRecord(value)) {
      for (const [key, item] of Object.entries(value)) {
        if (key === "href" || key === "evidence_href") {
          if (typeof item !== "string" || !["http", "https", "file"].includes(urlScheme(item))) {
            throw new Error("Evidence links must use http, https or file");
          }
        } else {
          checkLinks(item);
        }
      }
    } else if (Array.isArray(value)) {
      for (const item of value) {
        checkLinks(item);
      }
    }
  };

  checkLinks(state);
}

export function render(state: Record<string, any>): string {
  validate(state);
  const payload = JSON.stringify(state)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
  const template = fs.readFileSync(TEMPLATE, "utf8");
  if (template.split("__STATE_JSON__").length - 1 !== 1) {
    throw new Error("Progress template must contain one state marker");
  }
  return template.replace("__STATE_JSON__", () => payload);
}

const HELP_TEXT = [
  "usage: render_progress.ts [-h] --output OUTPUT state",
  "",
  "Render an explicit task-state snapshot as a standalone progress interface.",
  "",
  "positional arguments:",
  "  state            JSON task state; see assets/progress.example.json",
  "",
  "options:",
  "  -h, --help       show this help message and exit",
  "  --output OUTPUT  Stable HTML output path, reused for this task",
  "",
  "Default renderer: answer-me-with-html. Set presentation.renderer=native only when explicitly selected.",
].join("\n");

interface ParsedArgs {
  help: boolean;
  state?: string;
  output?: string;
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
    if (arg === "--output" || arg.startsWith("--output=")) {
      const eq = arg.indexOf("=");
      if (eq >= 0) {
        out.output = arg.slice(eq + 1);
        i += 1;
      } else {
        if (i + 1 >= argv.length) {
          throw new Error("argument --output: expected one argument");
        }
        out.output = argv[i + 1];
        i += 2;
      }
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized arguments: ${arg}`);
    } else {
      positionals.push(arg);
      i += 1;
    }
  }
  if (positionals.length === 0) {
    throw new Error("the following arguments are required: state");
  }
  if (positionals.length > 1) {
    throw new Error(`unrecognized arguments: ${positionals.slice(1).join(" ")}`);
  }
  out.state = positionals[0];
  if (out.output === undefined) {
    throw new Error("the following arguments are required: --output");
  }
  return out;
}

function sameResolvedPath(a: string, b: string): boolean {
  const norm = (p: string): string => {
    try {
      const real = fs.realpathSync(path.resolve(p));
      return process.platform === "win32" ? real.toLowerCase() : real;
    } catch {
      const resolved = path.resolve(p);
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    }
  };
  return norm(a) === norm(b);
}

export function main(argv: string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(
      `render_progress.ts: error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }
  if (sameResolvedPath(args.state!, args.output!)) {
    process.stderr.write(
      "render_progress.ts: error: State input and HTML output must be different files\n",
    );
    return 2;
  }
  let state: Record<string, any>;
  try {
    const raw = fs.readFileSync(args.state!, "utf8").replace(/^\uFEFF/, "");
    state = JSON.parse(raw);
    const presentation = isRecord(state.presentation) ? state.presentation : {};
    const renderer = presentation.renderer ?? "answer-me-with-html";
    if (renderer === "answer-me-with-html") {
      validate(state);
      renderAnswerProgress(state, args.state!, args.output!);
    } else if (renderer === "native") {
      const page = render(state);
      fs.mkdirSync(path.dirname(args.output!), { recursive: true });
      fs.writeFileSync(args.output!, page, "utf8");
    } else {
      throw new Error("Unknown progress renderer");
    }
  } catch (error) {
    process.stderr.write(
      `Progress page was not rendered: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  process.stdout.write(
    `Rendered ${state.task_id} [${state.status}] -> ${path.resolve(args.output!)}\n`,
  );
  return 0;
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
