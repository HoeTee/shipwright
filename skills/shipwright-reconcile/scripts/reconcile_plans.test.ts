/** The reconcile report keeps every status and flags blocked work. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "reconcile_plans.ts");

const INDEX = `# Plans

| Plan | Title | Priority | Effort | Depends on | Domains | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 001 | Close the day | P1 | S | — | bugs | DONE |
| 002 | Refresh excerpts | P2 | S | 001 | bugs | TODO |
| 003 | Stuck migration | P1 | M | — | structure | BLOCKED |
`;

function runScript(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    windowsHide: true,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

describe("ReconcileTests", () => {
  it("lists statuses and flags blocked work", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-reconcile-"));
    try {
      fs.writeFileSync(path.join(tmp, "README.md"), INDEX, "utf8");
      const result = runScript(["--plans", tmp]);
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.includes("plans 3"), result.stdout);
      assert.ok(result.stdout.includes("001\tDONE\tClose the day"), result.stdout);
      assert.ok(result.stdout.includes("002\tTODO\tRefresh excerpts"), result.stdout);
      assert.ok(result.stdout.includes("003\tBLOCKED\tStuck migration"), result.stdout);
      assert.ok(result.stdout.includes("attention"), result.stdout);
      assert.ok(result.stdout.includes("003\tBLOCKED"), result.stdout);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("flags IN PROGRESS and UNKNOWN statuses and omits attention when clean", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-reconcile-statuses-"));
    try {
      fs.writeFileSync(
        path.join(tmp, "README.md"),
        [
          "| Plan | Title | Status |",
          "| --- | --- | --- |",
          "| 001 | Active work | IN PROGRESS (batch B) |",
          "| 002 | Mystery | WEIRD |",
          "| 003 | Declined | REJECTED |",
          "",
        ].join("\n"),
        "utf8",
      );
      const flagged = runScript(["--plans", tmp]);
      assert.equal(flagged.status, 0, flagged.stderr);
      assert.ok(flagged.stdout.includes("001\tIN PROGRESS\tActive work"), flagged.stdout);
      assert.ok(flagged.stdout.includes("002\tUNKNOWN\tMystery"), flagged.stdout);
      assert.ok(flagged.stdout.includes("003\tREJECTED\tDeclined"), flagged.stdout);
      assert.ok(flagged.stdout.includes("attention\n001\tIN PROGRESS\n002\tUNKNOWN"), flagged.stdout);

      fs.writeFileSync(
        path.join(tmp, "README.md"),
        "| Plan | Title | Status |\n| --- | --- | --- |\n| 001 | Done | DONE |\n",
        "utf8",
      );
      const clean = runScript(["--plans", tmp]);
      assert.equal(clean.status, 0, clean.stderr);
      assert.ok(!clean.stdout.includes("attention"), clean.stdout);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("exits 1 when README.md is missing", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-reconcile-missing-"));
    try {
      const result = runScript(["--plans", tmp]);
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes("missing index:"), result.stderr);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
