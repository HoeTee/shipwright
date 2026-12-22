/** Unit tests for shipwright-perf scripts: decision_log.ts and summarize_runs.ts. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { COLUMNS } from "./decision_log.ts";
import { summarize } from "./summarize_runs.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DECISION_LOG = path.join(HERE, "decision_log.ts");
const SUMMARIZE_RUNS = path.join(HERE, "summarize_runs.ts");

function runNode(script: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    windowsHide: true,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

describe("decision_log.ts", () => {
  it("runs --self-test cleanly", () => {
    const res = runNode(DECISION_LOG, ["--self-test"]);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes("decision_log self-test ok"), res.stdout);
  });

  it("appends validated rows with negative delta and enforces uniqueness and schema", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-perf-log-"));
    try {
      const logPath = path.join(tmp, "nested", "decision.tsv");
      const baseArgs = [
        "--path",
        logPath,
        "--id",
        "1",
        "--hypothesis",
        "avoid regex compile in loop",
        "--change",
        "hoist regex",
        "--before",
        "50",
        "--after",
        "35",
        "--delta",
        "-15",
        "--tests",
        "green",
        "--verdict",
        "kept",
        "--note",
        "clear win",
      ];

      const first = runNode(DECISION_LOG, baseArgs);
      assert.equal(first.status, 0, first.stderr);
      assert.ok(first.stdout.includes("appended 1 (kept)"), first.stdout);

      const lines = fs.readFileSync(logPath, "utf8").trim().split(/\r?\n/);
      assert.equal(lines.length, 2);
      assert.equal(lines[0], COLUMNS.join("\t"));
      assert.ok(lines[1].includes("\t-15\tgreen\tkept\tclear win"));

      const dup = runNode(DECISION_LOG, baseArgs);
      assert.equal(dup.status, 1);
      assert.ok(dup.stderr.includes("id already in the log: 1"), dup.stderr);

      const badVerdict = runNode(DECISION_LOG, [
        ...baseArgs.slice(0, -4),
        "--verdict",
        "unsure",
        "--note",
        "nope",
      ].map((v, idx, arr) => (idx > 0 && arr[idx - 1] === "--id" ? "2" : v)));
      assert.equal(badVerdict.status, 1);
      assert.ok(badVerdict.stderr.includes("verdict must be kept or reverted"), badVerdict.stderr);

      const missingCol = runNode(DECISION_LOG, ["--path", logPath, "--id", "3"]);
      assert.equal(missingCol.status, 1);
      assert.ok(missingCol.stderr.includes("missing columns:"), missingCol.stderr);

      const withTab = runNode(DECISION_LOG, [
        "--path",
        logPath,
        "--id",
        "4",
        "--hypothesis",
        "a\tb",
        "--change",
        "c",
        "--before",
        "10",
        "--after",
        "9",
        "--delta",
        "-1",
        "--tests",
        "green",
        "--verdict",
        "reverted",
        "--note",
        "noise",
      ]);
      assert.equal(withTab.status, 1);
      assert.ok(withTab.stderr.includes("fields cannot contain tabs or newlines"), withTab.stderr);

      const missingPath = runNode(DECISION_LOG, ["--id", "1"]);
      assert.equal(missingPath.status, 2);
      assert.ok(missingPath.stderr.includes("--path is required"), missingPath.stderr);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("refuses writing inside a git worktree unless --allow-inside-repo is set", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-perf-repo-"));
    try {
      const init = spawnSync("git", ["init", "-q"], { cwd: tmp, encoding: "utf8", windowsHide: true });
      assert.equal(init.status, 0, init.stderr);
      const insidePath = path.join(tmp, "decision.tsv");
      const rowArgs = [
        "--path",
        insidePath,
        "--id",
        "1",
        "--hypothesis",
        "h",
        "--change",
        "c",
        "--before",
        "20",
        "--after",
        "10",
        "--delta",
        "-10",
        "--tests",
        "green",
        "--verdict",
        "kept",
        "--note",
        "n",
      ];

      const refused = runNode(DECISION_LOG, rowArgs);
      assert.equal(refused.status, 1);
      assert.ok(refused.stderr.includes("refusing to write"), refused.stderr);
      assert.equal(fs.existsSync(insidePath), false);

      const allowed = runNode(DECISION_LOG, [...rowArgs, "--allow-inside-repo"]);
      assert.equal(allowed.status, 0, allowed.stderr);
      assert.equal(fs.existsSync(insidePath), true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("summarize_runs.ts", () => {
  it("runs --self-test cleanly", () => {
    const res = runNode(SUMMARIZE_RUNS, ["--self-test"]);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes("summarize_runs self-test ok"), res.stdout);
  });

  it("renders verdicts from --json and flags single-run and non-zero errors", () => {
    const faster = runNode(SUMMARIZE_RUNS, [
      "--json",
      JSON.stringify({
        before: [40, 42, 39, 41, 40],
        after: [30, 31, 29, 32, 30],
        errors_before: 0,
        errors_after: 1,
        work_before: 5,
        work_after: 5,
      }),
    ]);
    assert.equal(faster.status, 0, faster.stderr);
    assert.ok(faster.stdout.includes("verdict: faster"), faster.stdout);
    assert.ok(faster.stdout.includes("median: 40 → 30"), faster.stdout);
    assert.ok(faster.stdout.includes("delta: 10"), faster.stdout);
    assert.ok(faster.stdout.includes("variation: 3"), faster.stdout);
    assert.ok(faster.stdout.includes("direction: lower is better"), faster.stdout);
    assert.ok(faster.stdout.includes("reason: errors before=0 after=1"), faster.stdout);

    const slowerHigher = runNode(SUMMARIZE_RUNS, [
      "--higher-is-better",
      "--json",
      JSON.stringify({
        before: [100],
        after: [80, 81],
        errors_before: 0,
        errors_after: 0,
        work_before: 10,
        work_after: 10,
      }),
    ]);
    assert.equal(slowerHigher.status, 0, slowerHigher.stderr);
    assert.ok(slowerHigher.stdout.includes("verdict: slower"), slowerHigher.stdout);
    assert.ok(
      slowerHigher.stdout.includes("direction: higher is better (faster means the after side is higher)"),
      slowerHigher.stdout,
    );
    assert.ok(
      slowerHigher.stdout.includes("note: one side has a single run; say so if you report it as a ballpark."),
      slowerHigher.stdout,
    );
  });

  it("reads sample files via --before and --after while skipping comments and blanks", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-perf-runs-"));
    try {
      const beforeFile = path.join(tmp, "before.txt");
      const afterFile = path.join(tmp, "after.txt");
      fs.writeFileSync(beforeFile, "# baseline ms\n40\n\n42 extra\n39\n", "utf8");
      fs.writeFileSync(afterFile, "# candidate ms\n30\n31\n29\n", "utf8");

      const res = runNode(SUMMARIZE_RUNS, [
        "--before",
        beforeFile,
        "--after",
        afterFile,
        "--errors-before",
        "0",
        "--errors-after",
        "0",
        "--work-before",
        "10",
        "--work-after",
        "10",
      ]);
      assert.equal(res.status, 0, res.stderr);
      assert.ok(res.stdout.includes("verdict: faster"), res.stdout);
      assert.ok(res.stdout.includes("range before: 39 .. 42 (3 runs)"), res.stdout);
      assert.ok(res.stdout.includes("range after: 29 .. 31 (3 runs)"), res.stdout);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("handles missing inputs, empty samples, and even-length medians", () => {
    const missing = runNode(SUMMARIZE_RUNS, []);
    assert.equal(missing.status, 2);
    assert.ok(missing.stderr.includes("pass --before and --after, or --json"), missing.stderr);

    const empty = runNode(SUMMARIZE_RUNS, [
      "--json",
      JSON.stringify({ before: [], after: [10], errors_before: 0, errors_after: 0, work_before: 1, work_after: 1 }),
    ]);
    assert.equal(empty.status, 1);
    assert.ok(empty.stderr.includes("both sides need at least one sample"), empty.stderr);

    const even = summarize([10, 20], [30, 40], {
      errorsBefore: 0,
      errorsAfter: 0,
      workBefore: 2,
      workAfter: 2,
      lowerIsBetter: false,
    });
    assert.equal(even.median_before, 15);
    assert.equal(even.median_after, 35);
    assert.equal(even.delta, 20);
    assert.equal(even.verdict, "faster");
  });
});
