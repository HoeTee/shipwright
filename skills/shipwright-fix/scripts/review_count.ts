#!/usr/bin/env node
/**
 * Update AI-review accounting on one plan file.
 *
 * The default cap is 3. It is defined only in shipwright-fix. Counting starts
 * when the PR is opened and never resets. Pre-PR iterations are a different
 * counter. A verbal override is `--cap N` on this task's plan file.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_CAP = 3;
const ITER = /^(- \*\*Pre-PR iterations\*\*:\s*)(\d+)[ \t]*(\r?)$/m;
const REVIEWS = /^(- \*\*AI reviews since PR\*\*:\s*)(\d+)\s*\/\s*(\d+)[ \t]*(\r?)$/m;

export function readPlan(planPath: string): string {
  let isFile = false;
  try {
    isFile = fs.statSync(planPath).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) {
    throw new Error(`plan not found: ${planPath}`);
  }
  return fs.readFileSync(planPath, "utf8");
}

export function status(text: string): [number, number, number] {
  const iterations = ITER.exec(text);
  const reviews = REVIEWS.exec(text);
  if (!iterations || !reviews) {
    throw new Error("plan is missing Pre-PR iterations or AI reviews since PR");
  }
  return [
    Number.parseInt(iterations[2], 10),
    Number.parseInt(reviews[2], 10),
    Number.parseInt(reviews[3], 10),
  ];
}

export function writeStatus(
  text: string,
  iterations: number,
  count: number,
  cap: number,
): string {
  let n1 = 0;
  let updated = text.replace(ITER, (_full, prefix: string, _val: string, cr: string) => {
    n1 += 1;
    return `${prefix}${iterations}${cr}`;
  });
  let n2 = 0;
  updated = updated.replace(
    REVIEWS,
    (_full, prefix: string, _c: string, _cap: string, cr: string) => {
      n2 += 1;
      return `${prefix}${count} / ${cap}${cr}`;
    },
  );
  if (n1 !== 1 || n2 !== 1) {
    throw new Error("failed to update the Run record counters");
  }
  return updated;
}

export function bumpIteration(planPath: string): string {
  const text = readPlan(planPath);
  const [iterations, count, cap] = status(text);
  const updated = writeStatus(text, iterations + 1, count, cap);
  fs.writeFileSync(planPath, updated, "utf8");
  return `pre-pr-iterations ${iterations + 1}; ai-reviews ${count} / ${cap}`;
}

export function bumpReview(planPath: string, capOverride: number | null): string {
  const text = readPlan(planPath);
  const [iterations, count, currentCap] = status(text);
  let cap = currentCap;
  if (capOverride !== null) {
    if (capOverride < 1) {
      throw new Error("cap must be at least 1");
    }
    cap = capOverride;
  }
  if (count >= cap) {
    fs.writeFileSync(planPath, writeStatus(text, iterations, count, cap), "utf8");
    throw new Error(
      `cap reached: ${count} / ${cap}. Stop the automatic fix loop and write the bounded retrospective. ` +
        "A further review needs an explicit new plan and a new authorization. " +
        `The default cap is ${DEFAULT_CAP} and lives only in shipwright-fix.`,
    );
  }
  const updated = writeStatus(text, iterations, count + 1, cap);
  fs.writeFileSync(planPath, updated, "utf8");
  return `pre-pr-iterations ${iterations}; ai-reviews ${count + 1} / ${cap}`;
}

interface ParsedCli {
  help: boolean;
  plan?: string;
  show: boolean;
  bumpIteration: boolean;
  bumpReview: boolean;
  cap: number | null;
}

function parseIntStrict(raw: string): number {
  if (!/^[+-]?\d+$/.test(raw)) {
    throw new Error(`invalid int value: '${raw}'`);
  }
  return Number.parseInt(raw, 10);
}

function parseCliArgs(argv: readonly string[]): ParsedCli {
  const parsed: ParsedCli = {
    help: false,
    show: false,
    bumpIteration: false,
    bumpReview: false,
    cap: null,
  };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--show") {
      parsed.show = true;
    } else if (arg === "--bump-iteration") {
      parsed.bumpIteration = true;
    } else if (arg === "--bump-review") {
      parsed.bumpReview = true;
    } else if (arg === "--cap") {
      if (i + 1 >= argv.length) throw new Error("--cap requires an integer value");
      parsed.cap = parseIntStrict(argv[++i]);
    } else if (arg.startsWith("--cap=")) {
      parsed.cap = parseIntStrict(arg.slice("--cap=".length));
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized argument: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length > 1) {
    throw new Error(`unrecognized arguments: ${positional.slice(1).join(" ")}`);
  }
  if (positional.length === 1) {
    parsed.plan = positional[0];
  }
  return parsed;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedCli;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(
      "Usage: node review_count.ts PLAN (--show | --bump-iteration | --bump-review) [--cap N]\n",
    );
    return 0;
  }
  if (!args.plan) {
    process.stderr.write("the following arguments are required: plan\n");
    return 2;
  }
  const chosen = Number(args.show) + Number(args.bumpIteration) + Number(args.bumpReview);
  if (chosen !== 1) {
    process.stderr.write("choose one of --show, --bump-iteration, --bump-review\n");
    return 2;
  }
  if (args.show) {
    try {
      const [iterations, count, currentCap] = status(readPlan(args.plan));
      const cap = args.cap !== null ? args.cap : currentCap;
      process.stdout.write(
        `pre-pr-iterations ${iterations}; ai-reviews ${count} / ${cap}; default-cap ${DEFAULT_CAP}\n`,
      );
      return 0;
    } catch (err) {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }
  }
  if (args.cap !== null && !args.bumpReview) {
    process.stderr.write("--cap is only valid with --bump-review or --show\n");
    return 2;
  }
  if (args.bumpIteration) {
    try {
      process.stdout.write(`${bumpIteration(args.plan)}\n`);
      return 0;
    } catch (err) {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      return 1;
    }
  }
  try {
    process.stdout.write(`${bumpReview(args.plan, args.cap)}\n`);
    return 0;
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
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
  process.exitCode = main();
}
