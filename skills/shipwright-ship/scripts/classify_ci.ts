#!/usr/bin/env node
/**
 * Classify one CI failure before any retry.
 *
 * Rules from the babysit procedure:
 *
 * - A flake or infrastructure failure gets one fresh build, not a job retry.
 * - The same failure a second time is not a flake.
 * - A failure outside the diff is a stale base when the target is not an ancestor
 *   of HEAD. Do not spend the retry on it.
 * - Only a failure in the diff's own code gets a commit.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface Classification {
  class: string;
  action: string;
}

const YES_NO = new Set(["yes", "no"]);
const ANCESTOR_CHOICES = new Set(["yes", "no", "unknown"]);

export function classify(
  touchesDiff: boolean,
  repeat: boolean,
  infrastructure: boolean,
  ancestor: string,
): Classification {
  if (!ANCESTOR_CHOICES.has(ancestor)) {
    throw new Error("ancestor must be yes, no, or unknown");
  }
  if (repeat) {
    return {
      class: "not-flake",
      action:
        "read the child logs and reclassify; do not retry the same failure again",
    };
  }
  if (!touchesDiff) {
    if (ancestor === "no") {
      return {
        class: "stale-base",
        action:
          "report the branch that needs a rebase; do not retry and do not commit",
      };
    }
    if (ancestor === "yes") {
      return {
        class: "outside-diff",
        action:
          "the failing code is not in this diff and the base is current; do not commit a speculative fix",
      };
    }
    return {
      class: "unknown",
      action:
        "run git merge-base --is-ancestor on the target before calling this a flake",
    };
  }
  if (infrastructure) {
    return {
      class: "retry-once",
      action:
        "one fresh build only; a second identical failure is not a flake",
    };
  }
  return {
    class: "fix-in-diff",
    action:
      "the failure is in the diff; fix it with a commit after reading the log",
  };
}

interface ParsedArgs {
  help: boolean;
  touchesDiff?: string;
  repeat: string;
  infrastructure: string;
  ancestor: string;
}

function takeValue(
  argv: readonly string[],
  index: number,
  flag: string,
): [string, number] {
  const raw = argv[index];
  const eq = raw.indexOf("=");
  if (eq !== -1) {
    return [raw.slice(eq + 1), index];
  }
  if (index + 1 >= argv.length) {
    throw new Error(`argument ${flag}: expected one argument`);
  }
  return [argv[index + 1], index + 1];
}

function validateChoice(
  flag: string,
  value: string,
  choices: Set<string>,
): string {
  if (!choices.has(value)) {
    const allowed = Array.from(choices)
      .map((item) => `'${item}'`)
      .join(", ");
    throw new Error(
      `argument ${flag}: invalid choice: '${value}' (choose from ${allowed})`,
    );
  }
  return value;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    help: false,
    repeat: "no",
    infrastructure: "no",
    ancestor: "unknown",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--touches-diff" || arg.startsWith("--touches-diff=")) {
      const [val, next] = takeValue(argv, i, "--touches-diff");
      i = next;
      parsed.touchesDiff = validateChoice("--touches-diff", val, YES_NO);
    } else if (arg === "--repeat" || arg.startsWith("--repeat=")) {
      const [val, next] = takeValue(argv, i, "--repeat");
      i = next;
      parsed.repeat = validateChoice("--repeat", val, YES_NO);
    } else if (
      arg === "--infrastructure" ||
      arg.startsWith("--infrastructure=")
    ) {
      const [val, next] = takeValue(argv, i, "--infrastructure");
      i = next;
      parsed.infrastructure = validateChoice("--infrastructure", val, YES_NO);
    } else if (arg === "--ancestor" || arg.startsWith("--ancestor=")) {
      const [val, next] = takeValue(argv, i, "--ancestor");
      i = next;
      parsed.ancestor = validateChoice("--ancestor", val, ANCESTOR_CHOICES);
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }
  if (!parsed.help && parsed.touchesDiff === undefined) {
    throw new Error("the following arguments are required: --touches-diff");
  }
  return parsed;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(
      "Usage: node classify_ci.ts --touches-diff {yes,no} [--repeat {yes,no}] [--infrastructure {yes,no}] [--ancestor {yes,no,unknown}]\n\n" +
        "Classify one CI failure before any retry.\n",
    );
    return 0;
  }
  try {
    const result = classify(
      args.touchesDiff === "yes",
      args.repeat === "yes",
      args.infrastructure === "yes",
      args.ancestor,
    );
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    return 1;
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
    return (
      path.resolve(process.argv[1]) ===
      path.resolve(fileURLToPath(import.meta.url))
    );
  }
}

if (isMainModule()) {
  process.exitCode = main();
}
