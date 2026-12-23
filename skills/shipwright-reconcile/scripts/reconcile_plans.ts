#!/usr/bin/env node
/**
 * Read plans/README.md and report each plan's status.
 *
 * This does not delete plan files and does not edit them. DONE still needs a
 * spot check. BLOCKED and stale IN PROGRESS are listed for the operator.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROW = /^\|\s*(\d+)\s*\|/;
export const STATUSES = ["TODO", "IN PROGRESS", "DONE", "BLOCKED", "REJECTED"] as const;
const ATTENTION_STATUSES = new Set(["BLOCKED", "IN PROGRESS", "UNKNOWN"]);

export type PlanRow = [number: string, title: string, status: string];

export class ReconcileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReconcileError";
  }
}

export function statusFromRow(line: string): string | null {
  const cells = line
    .trim()
    .replace(/^\|+|\|+$/g, "")
    .split("|")
    .map((cell) => cell.trim());
  if (cells.length < 2) {
    return null;
  }
  for (let i = cells.length - 1; i >= 0; i--) {
    const upper = cells[i].toUpperCase();
    for (const name of STATUSES) {
      if (upper.startsWith(name)) {
        return name;
      }
    }
  }
  return null;
}

function isFileSafe(targetPath: string): boolean {
  try {
    return fs.statSync(targetPath).isFile();
  } catch {
    return false;
  }
}

export function scan(plansDir: string): PlanRow[] {
  const index = path.join(plansDir, "README.md");
  if (!isFileSafe(index)) {
    throw new ReconcileError(`missing index: ${index}`);
  }
  const rows: PlanRow[] = [];
  const text = fs.readFileSync(index, "utf8");
  for (const line of text.split(/\r?\n/)) {
    if (!ROW.test(line)) {
      continue;
    }
    const cells = line
      .trim()
      .replace(/^\|+|\|+$/g, "")
      .split("|")
      .map((cell) => cell.trim());
    const status = statusFromRow(line) ?? "UNKNOWN";
    rows.push([cells[0], cells.length > 1 ? cells[1] : "", status]);
  }
  return rows;
}

const HELP_TEXT = [
  "usage: reconcile_plans.ts [-h] [--plans PLANS]",
  "",
  "Read plans/README.md and report each plan's status.",
  "",
  "options:",
  "  -h, --help     show this help message and exit",
  "  --plans PLANS",
].join("\n");

interface ParsedArgs {
  help: boolean;
  plans: string;
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const out: ParsedArgs = { help: false, plans: "plans" };
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      out.help = true;
      return out;
    }
    const eq = arg.indexOf("=");
    const flag = eq >= 0 ? arg.slice(0, eq) : arg;
    if (flag === "--plans") {
      if (eq >= 0) {
        out.plans = arg.slice(eq + 1);
        i += 1;
      } else {
        if (i + 1 >= argv.length) {
          throw new Error("argument --plans: expected one argument");
        }
        out.plans = argv[i + 1];
        i += 2;
      }
    } else {
      throw new Error(`unrecognized arguments: ${arg}`);
    }
  }
  return out;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`reconcile_plans.ts: error: ${message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }
  let rows: PlanRow[];
  try {
    rows = scan(args.plans);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    return 1;
  }
  const attention = rows.filter((row) => ATTENTION_STATUSES.has(row[2]));
  process.stdout.write(`plans ${rows.length}\n`);
  for (const [number, title, status] of rows) {
    process.stdout.write(`${number}\t${status}\t${title}\n`);
  }
  if (attention.length > 0) {
    process.stdout.write("attention\n");
    for (const [number, _title, status] of attention) {
      process.stdout.write(`${number}\t${status}\n`);
    }
  }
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
