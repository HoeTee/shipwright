/**
 * Unit tests for check_rule_table.ts.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { findWeakRows } from "./check_rule_table.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "check_rule_table.ts");

describe("check_rule_table", () => {
  it("passes its built-in --self-test", () => {
    const res = spawnSync(process.execPath, [SCRIPT, "--self-test"], {
      encoding: "utf8",
    });
    assert.equal(res.error, undefined);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout.trim(), "check_rule_table self-test ok");
  });

  it("flags prose-only and empty enforcement rows while allowing structural rules", () => {
    const markdown = [
      "| Area | Enforcement | Rule |",
      "| :--- | :---: | ---: |",
      "| API | Zod boundary schema | Validate request bodies |",
      "| Auth | agent rules | Always check session |",
      "| Jobs | | Idempotent retry key |",
      "| Logs | N/A | Mask secrets |",
      "| UI | — | Avoid raw HTML |",
    ].join("\n");
    assert.deepEqual(findWeakRows(markdown), [
      "Always check session \u2192 agent rules",
      "Idempotent retry key \u2192 (empty)",
      "Mask secrets \u2192 N/A",
      "Avoid raw HTML \u2192 —",
    ]);
  });

  it("exits 0 on structurally enforced tables via stdin and 1 on weak tables via file", () => {
    const okTable =
      "| Rule | Enforcement |\n| --- | --- |\n| No raw SQL | lint bans query strings |\n";
    const okRes = spawnSync(process.execPath, [SCRIPT], {
      input: okTable,
      encoding: "utf8",
    });
    assert.equal(okRes.status, 0, okRes.stderr);
    assert.match(
      okRes.stdout,
      /Rule table: every listed rule names a structural enforcement\./,
    );

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rule-table-"));
    try {
      const file = path.join(tmpDir, "AGENTS.md");
      fs.writeFileSync(
        file,
        "| Rule | Enforcement |\n| --- | --- |\n| Check ownership | reminder |\n",
        "utf8",
      );
      const failRes = spawnSync(process.execPath, [SCRIPT, file], {
        encoding: "utf8",
      });
      assert.equal(failRes.status, 1);
      assert.match(failRes.stdout, /Prose-only rules:/);
      assert.match(failRes.stdout, /- Check ownership \u2192 reminder/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("prints usage on --help and exits 2 on unknown flags", () => {
    const helpRes = spawnSync(process.execPath, [SCRIPT, "--help"], {
      encoding: "utf8",
    });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /Usage: node check_rule_table\.ts/);

    const badRes = spawnSync(process.execPath, [SCRIPT, "--bogus"], {
      encoding: "utf8",
    });
    assert.equal(badRes.status, 2);
  });
});
