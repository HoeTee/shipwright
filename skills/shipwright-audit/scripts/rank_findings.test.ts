/** rank_findings.ts orders by the audit rubric, not by input order. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "rank_findings.ts");

const SAMPLE = `### [P2][structure] Rename a helper
- **Evidence**: \`src/a.py:1\` — name
- **Impact**: LOW cosmetic
- **Effort**: S
- **Risk**: LOW
- **Confidence**: HIGH
- **Domain**: structure

### [P1][security] Check the download owner
- **Evidence**: \`api/orders.py:88\` — no owner check
- **Impact**: HIGH other users can download
- **Effort**: S
- **Risk**: LOW
- **Confidence**: HIGH
- **Domain**: security

### [P1][test] Add a verification baseline
- **Evidence**: \`package.json:1\` — no test script
- **Impact**: HIGH nothing can be checked
- **Effort**: M
- **Risk**: LOW
- **Confidence**: HIGH
- **Domain**: test
- **Unblocks**: yes
`;

describe("RankFindingsTests", () => {
  it("unblocked security beats a cosmetic fix", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-rank-findings-"));
    try {
      const filePath = path.join(tmp, "findings.md");
      fs.writeFileSync(filePath, SAMPLE, "utf8");
      const result = spawnSync(process.execPath, [SCRIPT, filePath], {
        encoding: "utf8",
        windowsHide: true,
      });
      assert.equal(result.status, 0, result.stderr);
      const titles = result.stdout
        .split(/\r?\n/)
        .filter((line) => line.length > 0)
        .map((line) => line.split("  ")[0]);
      assert.ok(
        titles[0].endsWith("Add a verification baseline") ||
          titles[0].includes("verification baseline"),
      );
      assert.ok(
        result.stdout.indexOf("download owner") <
          result.stdout.indexOf("Rename a helper"),
      );
      assert.ok(
        result.stdout.indexOf("verification baseline") <
          result.stdout.indexOf("download owner"),
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("reads from stdin and warns on unprefixed impact", () => {
    const input = `### [P2][bugs] Unprefixed impact
- **Impact**: slows down checkout
- **Effort**: S
- **Risk**: LOW
- **Confidence**: HIGH
`;
    const result = spawnSync(process.execPath, [SCRIPT], {
      input,
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stderr.includes("counted as MED"));
    assert.ok(result.stdout.includes("impact=MED"));
  });
});
