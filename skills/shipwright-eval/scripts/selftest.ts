#!/usr/bin/env node
/**
 * Prove the eval instruments before any paid run.
 *
 * A reference answer must pass its hidden check. A known-bad answer must be
 * caught. The three injected bugs must be visible to a suite that actually
 * asserts the boundary.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { inject_bug, test_strength } from "./mine_questions.ts";
import { decide, summarize, summarize_quality } from "./stats.ts";

export const FIXTURE = `
function score(n) {
    if (n < 0) {
        return 0;
    }
    return n - 1;
}
`;

export function hidden_check(source: string): boolean {
  const fn = vm.runInNewContext(`${source}\nscore;`, Object.create(null)) as (
    n: number,
  ) => number;
  return fn(-1) === 0 && fn(0) === -1 && fn(2) === 1;
}

export function suite_fails(source: string): boolean {
  return !hidden_check(source);
}

export function main(): number {
  if (!hidden_check(FIXTURE)) {
    process.stderr.write("selftest: reference answer failed its hidden check\n");
    return 1;
  }
  const broken = inject_bug(FIXTURE, "reversed-comparison");
  if (broken === null || hidden_check(broken)) {
    process.stderr.write("selftest: known-bad answer was not caught\n");
    return 1;
  }
  const strength = test_strength(FIXTURE, suite_fails);
  if (strength.caught_rate !== 1) {
    process.stderr.write(
      `selftest: injected bugs were not all caught: ${JSON.stringify(strength)}\n`,
    );
    return 1;
  }
  const quality = summarize_quality({
    clamp: [
      [1, 1, 1, 1, 1],
      [1, 1, 1, 1, 1],
    ],
  });
  const hard = summarize(
    {
      clamp: [
        [8, 9, 8, 8, 10],
        [16, 15, 17, 16, 16],
      ],
    },
    { lower_is_better: true, seed: 1 },
  );
  const verdict = decide({
    quality: quality as unknown as Record<string, unknown>,
    hard: hard as unknown as Record<string, unknown>,
    limiter_named: true,
    settings_match: true,
    errors_checked: true,
    work_confirmed: true,
  });
  if (verdict !== "inconclusive") {
    process.stderr.write(
      `selftest: five identical scores do not prove noninferiority, got ${verdict}\n`,
    );
    return 1;
  }
  const failed = summarize_quality({
    clamp: [
      [0, 0, 0, 0, 0],
      [1, 1, 1, 1, 1],
    ],
  });
  if (failed.experiment.passes !== 0 || failed.difference !== -1) {
    process.stderr.write("selftest: binary failures were lost\n");
    return 1;
  }
  const missing = decide({
    quality: quality as unknown as Record<string, unknown>,
    hard: hard as unknown as Record<string, unknown>,
    limiter_named: false,
    settings_match: true,
    errors_checked: true,
    work_confirmed: true,
  });
  if (missing !== "inconclusive") {
    process.stderr.write(
      `selftest: missing limiter should be inconclusive, got ${missing}\n`,
    );
    return 1;
  }
  process.stdout.write("selftest: all instruments valid\n");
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
