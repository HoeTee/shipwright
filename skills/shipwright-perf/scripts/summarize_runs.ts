#!/usr/bin/env node
/**
 * Median, range, and noise check for alternating before/after runs.
 *
 * Question 5 of the benchmark checklist: a gap smaller than the run-to-run
 * variation is no measurable difference. Missing error or work counts make
 * the verdict inconclusive (questions 4 and 7).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type Verdict = "inconclusive" | "no measurable difference" | "faster" | "slower";

export interface SummarizeOptions {
  errorsBefore?: number | null;
  errorsAfter?: number | null;
  workBefore?: number | null;
  workAfter?: number | null;
  lowerIsBetter?: boolean;
}

export interface SummaryResult {
  median_before: number;
  median_after: number;
  range_before: [number, number];
  range_after: [number, number];
  variation: number;
  gap: number;
  delta: number;
  runs_before: number;
  runs_after: number;
  one_run: boolean;
  lower_is_better: boolean;
  verdict: Verdict;
  reasons: string[];
}

export class SummarizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SummarizeError";
  }
}

function spread(values: readonly number[]): number {
  if (values.length < 2) return 0.0;
  return Math.max(...values) - Math.min(...values);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function summarize(
  before: readonly number[],
  after: readonly number[],
  options: SummarizeOptions = {},
): SummaryResult {
  if (before.length === 0 || after.length === 0) {
    throw new SummarizeError("both sides need at least one sample");
  }
  const errorsBefore = options.errorsBefore ?? null;
  const errorsAfter = options.errorsAfter ?? null;
  const workBefore = options.workBefore ?? null;
  const workAfter = options.workAfter ?? null;
  const lowerIsBetter = options.lowerIsBetter ?? true;

  const medBefore = median(before);
  const medAfter = median(after);
  const variation = Math.max(spread(before), spread(after));
  const gap = Math.abs(medAfter - medBefore);
  const oneRun = before.length < 2 || after.length < 2;
  const improved = lowerIsBetter ? medAfter < medBefore : medAfter > medBefore;

  const blocking: string[] = [];
  const notes: string[] = [];
  if (errorsBefore === null || errorsAfter === null) {
    blocking.push("error counts missing");
  } else if (errorsBefore !== 0 || errorsAfter !== 0) {
    notes.push(`errors before=${errorsBefore} after=${errorsAfter}`);
  }
  if (workBefore === null || workAfter === null) {
    blocking.push("work counts missing");
  } else if (workBefore <= 0 || workAfter <= 0) {
    blocking.push("work count is zero");
  }

  let verdict: Verdict;
  if (blocking.length > 0) {
    verdict = "inconclusive";
  } else if (gap <= variation) {
    verdict = "no measurable difference";
  } else if (improved) {
    verdict = "faster";
  } else {
    verdict = "slower";
  }

  const delta = lowerIsBetter ? medBefore - medAfter : medAfter - medBefore;
  return {
    median_before: medBefore,
    median_after: medAfter,
    range_before: [Math.min(...before), Math.max(...before)],
    range_after: [Math.min(...after), Math.max(...after)],
    variation,
    gap,
    delta,
    runs_before: before.length,
    runs_after: after.length,
    one_run: oneRun,
    lower_is_better: lowerIsBetter,
    verdict,
    reasons: [...blocking, ...notes],
  };
}

export function loadNumbers(filePath: string): number[] {
  const values: number[] = [];
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const text = rawLine.trim();
    if (!text || text.startsWith("#")) continue;
    const token = text.split(/\s+/)[0];
    const parsed = Number(token);
    if (Number.isNaN(parsed)) {
      throw new SummarizeError(`could not convert string to float: ${JSON.stringify(token)}`);
    }
    values.push(parsed);
  }
  return values;
}

export function render(result: SummaryResult): string {
  const lines: string[] = [
    `verdict: ${result.verdict}`,
    `median: ${result.median_before} → ${result.median_after}`,
    `delta: ${result.delta}`,
    `range before: ${result.range_before[0]} .. ${result.range_before[1]} (${result.runs_before} runs)`,
    `range after: ${result.range_after[0]} .. ${result.range_after[1]} (${result.runs_after} runs)`,
    `variation: ${result.variation}`,
    result.lower_is_better
      ? "direction: lower is better"
      : "direction: higher is better (faster means the after side is higher)",
  ];
  if (result.one_run) {
    lines.push("note: one side has a single run; say so if you report it as a ballpark.");
  }
  for (const reason of result.reasons) {
    lines.push(`reason: ${reason}`);
  }
  return lines.join("\n");
}

export function selfTest(): number {
  const quiet = summarize([10, 11, 9, 10, 12], [10.2, 9.8, 10.1, 10.4, 9.9], {
    errorsBefore: 0,
    errorsAfter: 0,
    workBefore: 5,
    workAfter: 5,
  });
  assert.equal(quiet.verdict, "no measurable difference");

  const faster = summarize([40, 42, 39, 41, 40], [30, 31, 29, 32, 30], {
    errorsBefore: 0,
    errorsAfter: 0,
    workBefore: 5,
    workAfter: 5,
  });
  assert.equal(faster.verdict, "faster");

  const missing = summarize([40, 42, 39], [30, 31, 29]);
  assert.equal(missing.verdict, "inconclusive");

  const zeroWork = summarize([40, 42], [30, 31], {
    errorsBefore: 0,
    errorsAfter: 0,
    workBefore: 0,
    workAfter: 3,
  });
  assert.equal(zeroWork.verdict, "inconclusive");

  const higher = summarize([10, 11, 12], [20, 21, 19], {
    errorsBefore: 0,
    errorsAfter: 0,
    workBefore: 1,
    workAfter: 1,
    lowerIsBetter: false,
  });
  assert.equal(higher.verdict, "faster");

  process.stdout.write("summarize_runs self-test ok\n");
  return 0;
}

const HELP_TEXT = [
  "usage: summarize_runs.ts [-h] [--before BEFORE] [--after AFTER]",
  "                         [--json PAYLOAD] [--higher-is-better]",
  "                         [--errors-before ERRORS_BEFORE]",
  "                         [--errors-after ERRORS_AFTER]",
  "                         [--work-before WORK_BEFORE]",
  "                         [--work-after WORK_AFTER] [--self-test]",
  "",
  "Compare alternating benchmark samples.",
  "",
  "options:",
  "  -h, --help            show this help message and exit",
  "  --before BEFORE       File of before samples, one number per line",
  "  --after AFTER         File of after samples, one number per line",
  "  --json PAYLOAD        JSON object with before, after, and optional counts",
  "  --higher-is-better",
  "  --errors-before ERRORS_BEFORE",
  "  --errors-after ERRORS_AFTER",
  "  --work-before WORK_BEFORE",
  "  --work-after WORK_AFTER",
  "  --self-test",
].join("\n");

interface ParsedArgs {
  help: boolean;
  before?: string;
  after?: string;
  payload?: string;
  higherIsBetter: boolean;
  errorsBefore: number | null;
  errorsAfter: number | null;
  workBefore: number | null;
  workAfter: number | null;
  selfTest: boolean;
}

function parseIntArg(flag: string, raw: string): number {
  if (!/^[+-]?\d+$/.test(raw.trim())) {
    throw new Error(`argument ${flag}: invalid int value: ${JSON.stringify(raw)}`);
  }
  return Number.parseInt(raw, 10);
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const out: ParsedArgs = {
    help: false,
    higherIsBetter: false,
    errorsBefore: null,
    errorsAfter: null,
    workBefore: null,
    workAfter: null,
    selfTest: false,
  };
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      out.help = true;
      return out;
    }
    if (arg === "--higher-is-better") {
      out.higherIsBetter = true;
      i += 1;
      continue;
    }
    if (arg === "--self-test") {
      out.selfTest = true;
      i += 1;
      continue;
    }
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
    if (flag === "--before") {
      out.before = takeValue();
    } else if (flag === "--after") {
      out.after = takeValue();
    } else if (flag === "--json") {
      out.payload = takeValue();
    } else if (flag === "--errors-before") {
      out.errorsBefore = parseIntArg("--errors-before", takeValue());
    } else if (flag === "--errors-after") {
      out.errorsAfter = parseIntArg("--errors-after", takeValue());
    } else if (flag === "--work-before") {
      out.workBefore = parseIntArg("--work-before", takeValue());
    } else if (flag === "--work-after") {
      out.workAfter = parseIntArg("--work-after", takeValue());
    } else {
      throw new Error(`unrecognized arguments: ${arg}`);
    }
  }
  return out;
}

function toNumberArray(value: unknown, label: string): number[] {
  if (!Array.isArray(value)) {
    throw new SummarizeError(`JSON field ${label} must be an array of numbers`);
  }
  return value.map((item) => {
    const n = Number(item);
    if (Number.isNaN(n)) {
      throw new SummarizeError(`invalid number in ${label}: ${JSON.stringify(item)}`);
    }
    return n;
  });
}

function pickOptionalCount(
  data: Record<string, unknown>,
  key: string,
  fallback: number | null,
): number | null {
  if (!Object.prototype.hasOwnProperty.call(data, key)) {
    return fallback;
  }
  const value = data[key];
  if (value === null || value === undefined) return null;
  const n = Number(value);
  if (Number.isNaN(n)) {
    throw new SummarizeError(`invalid count for ${key}: ${JSON.stringify(value)}`);
  }
  return n;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`summarize_runs.ts: error: ${message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }
  if (args.selfTest) {
    return selfTest();
  }

  let errorsBefore = args.errorsBefore;
  let errorsAfter = args.errorsAfter;
  let workBefore = args.workBefore;
  let workAfter = args.workAfter;
  let before: number[];
  let after: number[];

  try {
    if (args.payload !== undefined) {
      const parsed: unknown = JSON.parse(args.payload);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new SummarizeError("--json payload must be a JSON object");
      }
      const data = parsed as Record<string, unknown>;
      before = toNumberArray(data.before, "before");
      after = toNumberArray(data.after, "after");
      errorsBefore = pickOptionalCount(data, "errors_before", errorsBefore);
      errorsAfter = pickOptionalCount(data, "errors_after", errorsAfter);
      workBefore = pickOptionalCount(data, "work_before", workBefore);
      workAfter = pickOptionalCount(data, "work_after", workAfter);
    } else if (args.before && args.after) {
      before = loadNumbers(args.before);
      after = loadNumbers(args.after);
    } else {
      process.stderr.write("summarize_runs.ts: error: pass --before and --after, or --json\n");
      return 2;
    }

    const result = summarize(before, after, {
      errorsBefore,
      errorsAfter,
      workBefore,
      workAfter,
      lowerIsBetter: !args.higherIsBetter,
    });
    process.stdout.write(`${render(result)}\n`);
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    return 1;
  }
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
