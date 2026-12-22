/** The AI review cap is counted from PR open and is not reset. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "review_count.ts");
const PLAN = `# Plan 001: Example

## Run record

- **Pre-PR iterations**: 2
- **AI reviews since PR**: 0 / 3
`;

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-review-count-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runScript(planPath: string, ...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, planPath, ...args], {
    encoding: "utf8",
  });
}

test("pre-PR iteration does not touch the review count", () => {
  withTempDir((tmp) => {
    const plan = path.join(tmp, "001.md");
    fs.writeFileSync(plan, PLAN, "utf8");
    const result = runScript(plan, "--bump-iteration");
    assert.equal(result.status, 0, result.stderr);
    const text = fs.readFileSync(plan, "utf8");
    assert.ok(text.includes("**Pre-PR iterations**: 3"));
    assert.ok(text.includes("**AI reviews since PR**: 0 / 3"));
  });
});

test("cap stops the fourth review", () => {
  withTempDir((tmp) => {
    const plan = path.join(tmp, "001.md");
    fs.writeFileSync(plan, PLAN.replace("0 / 3", "3 / 3"), "utf8");
    const result = runScript(plan, "--bump-review");
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes("cap reached"));
    assert.ok(fs.readFileSync(plan, "utf8").includes("**AI reviews since PR**: 3 / 3"));
  });
});

test("verbal override raises the denominator", () => {
  withTempDir((tmp) => {
    const plan = path.join(tmp, "001.md");
    fs.writeFileSync(plan, PLAN.replace("0 / 3", "3 / 3"), "utf8");
    const result = runScript(plan, "--bump-review", "--cap", "4");
    assert.equal(result.status, 0, result.stderr);
    assert.ok(fs.readFileSync(plan, "utf8").includes("**AI reviews since PR**: 4 / 4"));
  });
});

test("count increments and keeps history", () => {
  withTempDir((tmp) => {
    const plan = path.join(tmp, "001.md");
    fs.writeFileSync(plan, PLAN, "utf8");
    const first = runScript(plan, "--bump-review");
    assert.equal(first.status, 0, first.stderr);
    assert.ok(fs.readFileSync(plan, "utf8").includes("1 / 3"));
  });
});

test("show prints counters and respects --cap preview without editing file", () => {
  withTempDir((tmp) => {
    const plan = path.join(tmp, "001.md");
    fs.writeFileSync(plan, PLAN.replaceAll("\n", "\r\n"), "utf8");
    const result = runScript(plan, "--show", "--cap", "5");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "pre-pr-iterations 2; ai-reviews 0 / 5; default-cap 3");
    assert.ok(fs.readFileSync(plan, "utf8").includes("0 / 3"));
  });
});
