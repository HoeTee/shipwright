#!/usr/bin/env node
/**
 * Rank vetted audit findings by leverage.
 *
 * Leverage is impact ÷ effort, discounted by confidence and by the risk of the
 * fix. Tiebreakers follow the audit rubric: unblockers first, then HIGH-confidence
 * security findings, then a clean verification story, then the score.
 *
 * Impact, when it is a sentence, counts as MED unless it starts with HIGH, MED,
 * or LOW. The script says so on stderr.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const IMPACT: Record<string, number> = { HIGH: 3.0, MED: 2.0, LOW: 1.0 };
export const EFFORT: Record<string, number> = { S: 1.0, M: 2.0, L: 3.0 };
export const CONFIDENCE: Record<string, number> = { HIGH: 1.0, MED: 0.6, LOW: 0.3 };
export const RISK: Record<string, number> = { LOW: 1.0, MED: 0.7, HIGH: 0.4 };

const HEADING = /^###\s+(.*)$/;
const FIELD = /^-\s+\*\*([^*]+)\*\*:\s*(.*)$/;
const LEVEL = /^(HIGH|MED|LOW)\b/i;

export interface Finding {
  title: string;
  fields: Record<string, string>;
}

export type SortKey = [number, number, number, number];

export type ScoreResult = [
  SortKey,
  number,
  string,
  string,
  string,
  string,
  string,
];

export function parse(text: string): Finding[] {
  const findings: Finding[] = [];
  let current: Finding | null = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading) {
      if (current) {
        findings.push(current);
      }
      current = { title: heading[1].trim(), fields: {} };
      continue;
    }
    if (current === null) {
      continue;
    }
    const field = FIELD.exec(line);
    if (field) {
      current.fields[field[1].trim().toLowerCase()] = field[2].trim();
    }
  }
  if (current) {
    findings.push(current);
  }
  return findings;
}

export function level(
  value: string,
  table: Record<string, number>,
  fallback: string,
): [string, boolean] {
  const match = LEVEL.exec(value.trim());
  let token = match ? match[1].toUpperCase() : fallback;
  if (!Object.prototype.hasOwnProperty.call(table, token)) {
    token = fallback;
  }
  return [token, match === null];
}

function firstToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.split(/\s+/)[0].toUpperCase().replace(/^[.,]+|[.,]+$/g, "");
}

export function score(finding: Finding, notes: string[]): ScoreResult {
  const fields = finding.fields;
  const [impact, impactDefaulted] = level(fields.impact ?? "", IMPACT, "MED");
  if (impactDefaulted) {
    notes.push(`${finding.title}: impact has no HIGH/MED/LOW prefix, counted as MED`);
  }

  let effortToken = firstToken(fields.effort ?? "M");
  if (!Object.prototype.hasOwnProperty.call(EFFORT, effortToken)) {
    effortToken = "M";
    notes.push(`${finding.title}: effort missing, counted as M`);
  }

  let confidenceToken = firstToken(fields.confidence ?? "MED");
  if (!Object.prototype.hasOwnProperty.call(CONFIDENCE, confidenceToken)) {
    confidenceToken = "MED";
  }

  let riskToken = firstToken(fields.risk ?? "MED");
  if (!Object.prototype.hasOwnProperty.call(RISK, riskToken)) {
    riskToken = "MED";
  }

  const value =
    (IMPACT[impact] / EFFORT[effortToken]) *
    CONFIDENCE[confidenceToken] *
    RISK[riskToken];

  let domain = (fields.domain ?? "").split(",")[0].trim().toLowerCase();
  const title = finding.title.toLowerCase();
  if (!domain && title.includes("security")) {
    domain = "security";
  }
  const unblocks = (fields.unblocks ?? "").toLowerCase().startsWith("y");
  const clean = (fields.verification ?? "").toLowerCase().startsWith("clean");
  const securityHigh = domain === "security" && confidenceToken === "HIGH";

  return [
    [unblocks ? 0 : 1, securityHigh ? 0 : 1, clean ? 0 : 1, -value],
    value,
    impact,
    effortToken,
    confidenceToken,
    riskToken,
    domain,
  ];
}

function compareKeys(a: SortKey, b: SortKey): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

export function rank(text: string): [string[], string[]] {
  const notes: string[] = [];
  const ranked: Array<{
    key: SortKey;
    value: number;
    title: string;
    impact: string;
    effort: string;
    confidence: string;
    risk: string;
    domain: string;
  }> = [];

  for (const finding of parse(text)) {
    const [key, value, impact, effort, confidence, risk, domain] = score(finding, notes);
    ranked.push({
      key,
      value,
      title: finding.title,
      impact,
      effort,
      confidence,
      risk,
      domain,
    });
  }

  ranked.sort((a, b) => compareKeys(a.key, b.key));

  const lines = ranked.map(
    (item, idx) =>
      `${idx + 1}. ${item.title}  score=${item.value.toFixed(2)}  impact=${item.impact}  ` +
      `effort=${item.effort}  confidence=${item.confidence}  risk=${item.risk}  ` +
      `domain=${item.domain || "-"}`,
  );
  return [lines, notes];
}

function parseArgs(argv: readonly string[]): { filePath: string | null; help: boolean } {
  let filePath: string | null = null;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg.startsWith("-") && arg !== "-") {
      throw new Error(`unrecognized argument: ${arg}`);
    } else if (filePath === null) {
      filePath = arg;
    } else {
      throw new Error(`unexpected positional argument: ${arg}`);
    }
  }
  return { filePath, help };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const { filePath, help } = parseArgs(argv);
  if (help) {
    process.stdout.write(
      "Usage: node skills/shipwright-audit/scripts/rank_findings.ts [path]\n\n" +
        "Rank vetted audit findings by leverage.\n",
    );
    return 0;
  }
  const text =
    filePath && filePath !== "-"
      ? fs.readFileSync(filePath, "utf8")
      : fs.readFileSync(0, "utf8");
  const [lines, notes] = rank(text);
  for (const note of notes) {
    process.stderr.write(`${note}\n`);
  }
  for (const line of lines) {
    process.stdout.write(`${line}\n`);
  }
  return 0;
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      fs.realpathSync(process.argv[1]) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    process.exitCode = 2;
  }
}
