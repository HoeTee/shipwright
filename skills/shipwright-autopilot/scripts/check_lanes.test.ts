/** Lane checks stay disabled until the operator passes --enable. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "check_lanes.ts");
const GOOD = `
Tests alone are not sufficient verification.
**Verify, unit.**
**Verify, live.**
**Verify, perf.**
- [ ] Lane 1. Save \`/tmp/shipwright-001/e4f5a6b/lane01-checkout.png\`.
- [ ] Lane 2. Save \`/tmp/shipwright-001/e4f5a6b/lane02-checkout.png\`.
- [ ] Lane 3. Save \`/tmp/shipwright-001/e4f5a6b/lane03-checkout.png\`.
- [ ] Lane 4. Save \`/tmp/shipwright-001/e4f5a6b/lane04-checkout.png\`.
- [ ] Lane 5. Save \`/tmp/shipwright-001/e4f5a6b/lane05-checkout.png\`.
- [ ] Lane 6. Save \`/tmp/shipwright-001/e4f5a6b/lane06-checkout.png\`.
- [ ] Lane 7. Save \`/tmp/shipwright-001/e4f5a6b/lane07-checkout.png\`.
- [ ] Lane 8. Save \`/tmp/shipwright-001/e4f5a6b/lane08-checkout.png\`.
- [ ] Lane 9. Save \`/tmp/shipwright-001/e4f5a6b/lane09-checkout.png\`.
- [ ] Lane 10. Save \`/tmp/shipwright-001/e4f5a6b/lane10-checkout.png\`.
**Review gate.**
screenshot
video
operator
`;

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-lanes-test-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("default is disabled", () => {
  const result = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.ok(result.stdout.includes("disabled"));
});

test("enable accepts ten lanes", () => {
  withTempDir((tmp) => {
    const plan = path.join(tmp, "plan.md");
    fs.writeFileSync(plan, GOOD, "utf8");
    const result = spawnSync(process.execPath, [SCRIPT, "--enable", plan], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes("lanes ok"));
  });
});

test("enable reports missing lanes and review gate issues", () => {
  withTempDir((tmp) => {
    const plan = path.join(tmp, "bad.md");
    fs.writeFileSync(plan, "- [ ] Lane 1. Save `/tmp/shipwright-001/abc1234/lane01.png`.\n", "utf8");
    const result = spawnSync(process.execPath, [SCRIPT, "--enable", plan], {
      encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes("missing the unit/live/perf verification sentence"));
    assert.ok(result.stderr.includes("lanes are [1], expected 1 through 10"));
    assert.ok(result.stderr.includes("missing Review gate."));
  });
});
