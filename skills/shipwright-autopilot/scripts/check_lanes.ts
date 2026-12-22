#!/usr/bin/env node
/**
 * Check a multi-PR lane plan. Disabled unless --enable is passed.
 *
 * The upstream checker is scripts/check-plan.mjs. It stays off the default
 * path because it expects the upstream wording, including a host wake command.
 * This script checks the shipwright rules: ten live lanes, unit/live/perf
 * boxes, and a review gate. Passing it does not authorize a merge.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RULE = "Tests alone are not sufficient verification.";
const LANE = /Lane (\d+)\. /g;
const BOX = /^\s*- \[[ x]\] (.*)$/;

export function problems(text: string): string[] {
  const found: string[] = [];
  if (!text.includes(RULE)) {
    found.push("missing the unit/live/perf verification sentence");
  }
  const numbers: number[] = [];
  LANE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LANE.exec(text)) !== null) {
    numbers.push(Number.parseInt(match[1], 10));
  }
  numbers.sort((a, b) => a - b);
  const expected = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const sameLanes =
    numbers.length === expected.length &&
    numbers.every((value, idx) => value === expected[idx]);
  if (!sameLanes) {
    found.push(`lanes are [${numbers.join(", ")}], expected 1 through 10`);
  }
  for (const label of ["Verify, unit.", "Verify, live.", "Verify, perf."]) {
    if (!text.includes(label)) {
      found.push(`missing ${label}`);
    }
  }
  if (!text.includes("/tmp/shipwright-")) {
    found.push("live lanes must store screenshots under /tmp/shipwright-<plan>/<sha7>/");
  }
  if (!text.includes("Review gate.")) {
    found.push("missing Review gate.");
  } else {
    const gate = text.slice(text.indexOf("Review gate.") + "Review gate.".length);
    if (!gate.slice(0, 80).includes("None.")) {
      for (const word of ["screenshot", "video", "operator"]) {
        if (!gate.includes(word)) {
          found.push(`review gate lacks ${word}`);
        }
      }
    }
  }
  if (!text.split(/\r?\n/).some((line) => BOX.test(line))) {
    found.push("no evidence boxes");
  }
  return found;
}

interface ParsedCli {
  help: boolean;
  enable: boolean;
  plan?: string;
}

function parseCliArgs(argv: readonly string[]): ParsedCli {
  const parsed: ParsedCli = { help: false, enable: false };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--enable") {
      parsed.enable = true;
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
    process.stdout.write("Usage: node check_lanes.ts [PLAN] [--enable]\n");
    return 0;
  }
  if (!args.enable) {
    process.stdout.write(
      "disabled: multi-PR lane checks stay off unless the operator enables them (--enable)\n",
    );
    return 0;
  }
  if (!args.plan) {
    process.stderr.write("pass the plan file\n");
    return 1;
  }
  let text: string;
  try {
    text = fs.readFileSync(args.plan, "utf8");
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
  const found = problems(text);
  if (found.length > 0) {
    for (const item of found) {
      process.stderr.write(`${item}\n`);
    }
    return 1;
  }
  process.stdout.write("lanes ok\n");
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
  process.exitCode = main();
}
