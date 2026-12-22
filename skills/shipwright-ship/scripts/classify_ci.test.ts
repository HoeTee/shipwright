/**
 * CI classification: one retry, then a real cause.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "classify_ci.ts");

function run(kwargs: Record<string, string>): Record<string, string> {
  const args = [SCRIPT];
  for (const [key, value] of Object.entries(kwargs)) {
    args.push(`--${key.replace(/_/g, "-")}`, value);
  }
  const result = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as Record<string, string>;
}

describe("classify_ci", () => {
  it("retries infrastructure failures once", () => {
    assert.equal(
      run({ touches_diff: "yes", infrastructure: "yes" }).class,
      "retry-once",
    );
  });

  it("treats a second failure as not a flake", () => {
    assert.equal(
      run({ touches_diff: "yes", infrastructure: "yes", repeat: "yes" }).class,
      "not-flake",
    );
  });

  it("classifies untouched code with a moved base as stale-base", () => {
    assert.equal(
      run({ touches_diff: "no", ancestor: "no" }).class,
      "stale-base",
    );
  });

  it("classifies a failure in the diff as fix-in-diff", () => {
    assert.equal(
      run({ touches_diff: "yes", ancestor: "yes" }).class,
      "fix-in-diff",
    );
  });

  it("classifies untouched code with current base as outside-diff and unknown base as unknown", () => {
    assert.equal(
      run({ touches_diff: "no", ancestor: "yes" }).class,
      "outside-diff",
    );
    assert.equal(
      run({ touches_diff: "no", ancestor: "unknown" }).class,
      "unknown",
    );
  });

  it("exits 2 when required --touches-diff is missing", () => {
    const result = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
    assert.equal(result.status, 2);
  });
});
