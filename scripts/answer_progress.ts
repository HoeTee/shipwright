#!/usr/bin/env node
/** Project a task snapshot to Markdown, then use the selected am renderer. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const LABELS: Record<string, string> = {
  running: "Running",
  waiting_user: "Waiting for a result or decision",
  blocked: "Blocked",
  failed: "Failed",
  not_started: "Not started",
  completed: "Completed",
};

export const PHASE_LABELS: Record<string, string> = {
  prepare: "Set review scope",
  review: "Review and verify",
  human_review: "Human review",
  pre_pr: "Before PR",
  in_pr: "In PR",
  post_pr: "After PR",
};

export const ACTION_LABELS: Record<string, string> = {
  technical_replan: "Approach decision after three rounds",
  final_review: "Final human review before merge",
  target_acceptance: "Acceptance result in the real environment",
  missing_information: "Missing required information",
};

export interface AnswerProgressDeps {
  which?: (cmd: string) => string | null;
  run?: (command: string[]) => void;
  isFile?: (filePath: string) => boolean;
}

export interface ParsedZoneTimestamp {
  epochMs: number;
  offsetMinutes: number;
  zoneLabel: string;
}

const ISO_WITH_TZ =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|z|([+-])(\d{2}):?(\d{2}))$/;

export function parseIsoWithZone(value: string): ParsedZoneTimestamp {
  if (typeof value !== "string") {
    throw new Error("Times must include a timezone");
  }
  const m = value.match(ISO_WITH_TZ);
  if (!m) {
    throw new Error("Times must include a timezone");
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  const fracMs = m[7] ? Number(m[7].slice(0, 3).padEnd(3, "0")) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new Error(`Invalid ISO timestamp: ${value}`);
  }
  // Verify calendar date doesn't roll over (e.g. Feb 30)
  const checkDate = new Date(Date.UTC(year, month - 1, day, hour, minute, second, fracMs));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    throw new Error(`Invalid ISO timestamp: ${value}`);
  }
  let offsetMinutes = 0;
  let zoneLabel = "UTC";
  const tzPart = m[8];
  if (tzPart !== "Z" && tzPart !== "z") {
    const sign = m[9] === "-" ? -1 : 1;
    const tzH = Number(m[10]);
    const tzM = Number(m[11]);
    if (tzH > 23 || tzM > 59) {
      throw new Error(`Invalid timezone offset: ${tzPart}`);
    }
    offsetMinutes = sign * (tzH * 60 + tzM);
    zoneLabel = offsetMinutes === 0 ? "UTC" : `UTC${m[9]}${m[10]}:${m[11]}`;
  }
  const epochMs = checkDate.getTime() - offsetMinutes * 60_000;
  return { epochMs, offsetMinutes, zoneLabel };
}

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

export function checkBadge(value: unknown): string {
  if (value === "passed" || value === "success" || value === "approved" || value === "no_blockers") {
    return "ok Passed";
  }
  if (
    value === "failed" ||
    value === "failure" ||
    value === "error" ||
    value === "timed_out" ||
    value === "changes_required"
  ) {
    return "no Failed";
  }
  if (
    value === "in_progress" ||
    value === "running" ||
    value === "third_review_running" ||
    value === "fourth_review_running"
  ) {
    return "warn In progress";
  }
  if (value === "pending" || value === "queued" || value === "waiting") {
    return "warn Pending";
  }
  if (value === "not_run" || value === "not_started") {
    return "warn Not run";
  }
  if (value === "cancelled") {
    return "warn Cancelled";
  }
  if (value === "completed") {
    return "warn Finished, result not recorded";
  }
  return "warn Not recorded";
}

export function text(value: unknown): string {
  const escaped = String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/`/g, "&#96;");
  return escaped
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\|/g, "\\|")
    .replace(/\n/g, " ")
    .trim();
}

export function paragraphs(value: string): string {
  // Preserve facts while separating long status sentences for reading.
  return value
    .split(/(?<=[.!?;])\s+|(?<=[\u3002\uff01\uff1f\uff1b])/)
    .filter((part) => part.trim())
    .map((part) => text(part))
    .join("\n\n");
}

function urlScheme(href: string): string {
  try {
    return new URL(href).protocol.slice(0, -1).toLowerCase();
  } catch {
    return "";
  }
}

const SAFE_URL_CHAR = /^[A-Za-z0-9_.~:/?=&%#@+;,$!*-]$/;

function quoteUrl(href: string): string {
  let out = "";
  for (const ch of href) {
    if (SAFE_URL_CHAR.test(ch)) {
      out += ch;
    } else {
      for (const byte of Buffer.from(ch, "utf8")) {
        out += "%" + byte.toString(16).toUpperCase().padStart(2, "0");
      }
    }
  }
  return out;
}

export function link(label: string, href: string): string {
  const scheme = urlScheme(href);
  if (scheme !== "https" && scheme !== "http" && scheme !== "file") {
    throw new Error("Evidence links must use http, https or file");
  }
  return `[${text(label)}](${quoteUrl(href)})`;
}

export function when(value: string, offsetMinutes: number): string {
  const { epochMs } = parseIsoWithZone(value);
  const shifted = new Date(epochMs + offsetMinutes * 60_000);
  const yyyy = String(shifted.getUTCFullYear()).padStart(4, "0");
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(shifted.getUTCDate()).padStart(2, "0");
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const min = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function withSuffix(filePath: string, suffix: string): string {
  const ext = path.extname(filePath);
  return ext ? filePath.slice(0, -ext.length) + suffix : filePath + suffix;
}

export function buildDraft(state: Record<string, any>, statePath: string): string {
  const view: Record<string, any> = state.presentation ?? {};
  let displayZone: ParsedZoneTimestamp;
  try {
    displayZone = parseIsoWithZone(state.updated_at);
  } catch {
    throw new Error("The task's display time must include a timezone");
  }
  const checks: Array<[string, Set<string>, string]> = [
    ["theme", new Set(["shadcn", "blueprint"]), "blueprint"],
    ["template", new Set(["doc", "sheet"]), "sheet"],
    ["mode", new Set(["light", "dark", "auto"]), "light"],
  ];
  for (const [key, allowed, fallback] of checks) {
    const val = view[key] ?? fallback;
    if (!allowed.has(val)) {
      throw new Error(`Unsupported presentation ${key}`);
    }
  }
  const criteria: Array<Record<string, any>> = state.goal.criteria;
  const pending = criteria.some((c) => c.status === "pending");
  const conclusion = pending ? "The whole flow is not closed yet" : LABELS[state.status];
  const tone = state.status === "failed" ? "err" : pending ? "warn" : "ok";
  const issues: Array<Record<string, any>> = state.issues.filter(
    (item: Record<string, any>) => item.blocking,
  );
  const owners =
    Array.from(new Set(issues.map((item) => item.owner))).join(", ") || state.next_step.owner;

  const lines: string[] = [
    "---",
    `template: ${view.template ?? "sheet"}`,
    `theme: ${view.theme ?? "blueprint"}`,
    `mode: ${view.mode ?? "light"}`,
    "lang: en",
    "cols: 2",
    `title: ${text(state.project)} · Current progress`,
    `subtitle: ${PHASE_LABELS[state.phase]} · ${LABELS[state.status]}`,
    `source: State record ${when(state.updated_at, displayZone.offsetMinutes)} (${displayZone.zoneLabel})`,
    "---",
    "",
    `**${text(state.user_message)}**`,
    "",
    "## A Current state {span=2}",
    "",
    `\`\`\`callout ${tone} ${conclusion}`,
    paragraphs(state.current_action),
    "```",
    "",
    "```kv cols=2",
    `Current phase: ${PHASE_LABELS[state.phase]}`,
    `Current version: ${text(String(state.source_commit).slice(0, 8))}`,
    `Blocker owner: ${text(owners)}`,
    `Next step owner: ${text(state.next_step.owner)}`,
    "```",
    "",
  ];

  for (const issue of issues) {
    lines.push(`**Blocker: ${text(issue.title)}**`, "");
    if (state.status === "failed" || state.status === "blocked") {
      lines.push(paragraphs(issue.impact), "");
    }
  }

  if (Array.isArray(state.prs) && state.prs.length > 0) {
    lines.push(
      "**PR checks and merge, recorded separately:**",
      "",
      "| PR | Reviewed version | CI | Independent AI | Human review | Merge |",
      "|---|---|---|---|---|---|",
    );
    for (const pr of state.prs) {
      let ai = checkBadge(pr.ai_status);
      if (pr.ai_completed_reviews !== undefined && pr.ai_completed_reviews !== null) {
        ai += ` (${text(pr.ai_completed_reviews)} reviews)`;
      }
      const merged =
        pr.merged === true
          ? "ok Merged"
          : pr.merged === false
            ? "warn Not merged"
            : "warn Not recorded";
      const prNum = pr.number !== undefined && pr.number !== null ? pr.number : "not recorded";
      const prHead = String(pr.head || "not recorded").slice(0, 8);
      lines.push(
        `| #${text(prNum)} | ${text(prHead)} | ${checkBadge(pr.ci_status)} | ${ai} | ${checkBadge(pr.human_status)} | ${merged} |`,
      );
    }
    lines.push(
      "",
      "CI and AI can run in parallel. Passing checks, human approval, and the actual merge are separate states.",
      "",
    );
  }

  lines.push("## B What you need to do now", "");
  if (state.user_actions.length > 0) {
    for (const action of state.user_actions) {
      if (action.kind && action.kind in ACTION_LABELS) {
        lines.push(`**Current gate: ${ACTION_LABELS[action.kind]}**`, "");
      }
      lines.push(
        `**${text(action.question)}**`,
        "",
        paragraphs(action.recommendation),
        "",
        paragraphs(action.reply_hint ?? ""),
        "",
      );
      if (action.instruction) {
        lines.push("Reply with this in the current chat:", "", "```text", action.instruction, "```", "");
      }
      lines.push("Impact: " + paragraphs(action.impact), "");
    }
  } else {
    lines.push("**Nothing to do for now.**", "", paragraphs(state.user_message), "");
  }

  lines.push(
    "**Next:**",
    "",
    paragraphs(state.next_step.text),
    "",
    "## C Review phases",
    "",
    "| Phase | Status | Current record |",
    "|---|---|---|",
  );
  for (const phase of state.phases) {
    const label = phase.status === "waiting_user" ? "Awaiting feedback" : LABELS[phase.status];
    const badge = phase.status === "completed" ? "ok Completed" : `warn ${label}`;
    lines.push(`| ${PHASE_LABELS[phase.id]} | ${badge} | ${text(phase.note)} |`);
  }

  lines.push("", "## D Review results and evidence", "");
  const deliveryCriterion = criteria.find((c) => c.id === "delivery") ?? {};
  const deliveryEvidence = deliveryCriterion.evidence;
  let delivery = deliveryCriterion.evidence_href;
  if (
    !delivery &&
    typeof deliveryEvidence === "string" &&
    ["https", "http", "file"].includes(urlScheme(deliveryEvidence))
  ) {
    delivery = deliveryEvidence;
  }
  if (delivery) {
    lines.push(link("Open the delivery package", delivery), "");
  } else if (deliveryEvidence) {
    lines.push("Delivery basis: " + text(deliveryEvidence), "");
  }

  for (const criterion of criteria) {
    if (criterion.id === "delivery") continue;
    const ev = criterion.evidence;
    const evHref = criterion.evidence_href;
    if (!ev && !evHref) continue;
    lines.push(`**${text(criterion.title)}**`, "");
    if (ev) lines.push(text(ev), "");
    if (evHref) lines.push(link("View evidence", evHref), "");
  }

  if (state.results.length > 0) {
    lines.push("| Result | Note |", "|---|---|");
    for (const item of state.results) {
      lines.push(`| **${text(item.value)}** | ${text(item.label)} |`);
    }
    lines.push("");
  }

  const chosen = state.links.filter((item: Record<string, any>) => item.href !== delivery).slice(0, 3);
  if (chosen.length > 0) {
    lines.push(chosen.map((item: Record<string, any>) => link(item.label, item.href)).join(" · "), "");
  }

  lines.push("## E Raw evidence, as needed", "", "| Check | Result | Recorded at and link |", "|---|---|---|");
  const badgeMap: Record<string, string> = {
    passed: "ok Passed",
    failed: "no Failed",
    not_run: "warn Not run yet",
  };
  for (const checkItem of state.checks.slice(0, 5)) {
    const badge = badgeMap[checkItem.status];
    const label = checkItem.observed_at
      ? when(checkItem.observed_at, displayZone.offsetMinutes)
      : "View record";
    const source = checkItem.href ? link(label, checkItem.href) : "See the full state record";
    lines.push(`| ${text(checkItem.title)} | ${badge} | ${source} |`);
  }
  for (const checkItem of state.checks.slice(0, 5)) {
    if (checkItem.command) {
      lines.push(
        "",
        `**${text(checkItem.title)}: excerpt and note**`,
        "",
        paragraphs(checkItem.summary),
        "",
        "```text",
        checkItem.command,
        "```",
        "",
      );
    }
  }

  let stateUri: string;
  try {
    stateUri = pathToFileURL(fs.realpathSync(statePath)).href;
  } catch {
    stateUri = pathToFileURL(path.resolve(statePath)).href;
  }

  lines.push(
    "",
    "Each check keeps its own recorded time. A new page version does not mean the checks ran again.",
    "",
    link("Full checks, files, and history", stateUri),
    "",
    paragraphs(state.boundary ?? ""),
    "",
    "This page is a progress snapshot. Reopen it after the agent updates it.",
    "",
  );
  return lines.join("\n");
}

function defaultIsFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function defaultRunChecked(command: string[]): void {
  const res = spawnSync(command[0], command.slice(1), {
    stdio: "inherit",
    windowsHide: true,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${command.join(" ")}`);
  }
}

export function renderAnswerProgress(
  state: Record<string, any>,
  statePath: string,
  output: string,
  deps: AnswerProgressDeps = {},
): void {
  const view: Record<string, any> = state.presentation ?? {};
  const explicit = view.am_cli;
  const cli = explicit ? String(explicit) : path.join(HERE, "render_html.mjs");
  const isFile = deps.isFile ?? defaultIsFile;
  if (!isFile(cli)) {
    throw new Error(`HTML renderer not found: ${cli}`);
  }
  const whichFn = deps.which ?? which;
  const node = whichFn("node");
  if (!node) {
    throw new Error("HTML rendering requires Node.js 20 or newer");
  }
  const draft = buildDraft(state, statePath);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const draftPath = withSuffix(output, ".view.md");
  fs.writeFileSync(draftPath, draft, "utf8");
  const command = [node, cli, "render", draftPath, "-o", output, "--no-open"];
  if ("footer" in view) {
    if (typeof view.footer !== "string") {
      throw new Error("presentation.footer must be text");
    }
    command.push(`--footer=${view.footer}`);
  }
  const runFn = deps.run ?? defaultRunChecked;
  runFn(command);
}

const HELP_TEXT = [
  "usage: answer_progress.ts [-h]",
  "",
  "Project a task snapshot to Markdown, then use the selected am renderer.",
  "Normally imported by render_progress.ts.",
  "",
  "options:",
  "  -h, --help  show this help message and exit",
].join("\n");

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
  const args = process.argv.slice(2);
  if (args.includes("-h") || args.includes("--help") || args.length === 0) {
    process.stdout.write(`${HELP_TEXT}\n`);
    process.exit(0);
  }
  process.stderr.write("answer_progress.ts: error: invoke via scripts/render_progress.ts\n");
  process.exit(2);
}
