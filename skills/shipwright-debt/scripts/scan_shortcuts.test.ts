/** Tests for scan_shortcuts.ts CLI and parsing behavior. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { DEFAULT_PATTERN, parseHit, splitCeiling } from "./scan_shortcuts.ts";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "scan_shortcuts.ts");

function runGit(repo: string, ...args: string[]): string {
  const res = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" },
  });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.trim();
}

function withGitRepo(fn: (repo: string) => void): void {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-debt-test-"));
  try {
    runGit(repo, "init", "-q");
    runGit(repo, "config", "user.name", "Ledger Author");
    runGit(repo, "config", "user.email", "ledger@example.invalid");
    fn(repo);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

test("--self-test succeeds", () => {
  const result = spawnSync(process.execPath, [SCRIPT, "--self-test"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "scan_shortcuts self-test ok");
});

test("reports clean ledger when no shortcut markers exist", () => {
  withGitRepo((repo) => {
    fs.writeFileSync(path.join(repo, "index.ts"), "export const ok = true;\n", "utf8");
    const result = spawnSync(process.execPath, [SCRIPT, repo], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "No shortcut debt. Clean ledger.");
  });
});

test("scans tracked and untracked files, respects .gitignore, and skips prose", () => {
  withGitRepo((repo) => {
    fs.writeFileSync(path.join(repo, ".gitignore"), "ignored.ts\n", "utf8");
    fs.writeFileSync(
      path.join(repo, "src.ts"),
      [
        "// shortcut: single writer, add file lock on concurrency",
        "/* ponytail: fixed buffer */",
        "// prose mentioning shortcut: not a comment marker",
      ].join("\n") + "\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(repo, "untracked.py"),
      "# shortcut: linear scan, index when > 10k rows\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(repo, "ignored.ts"),
      "// shortcut: must be ignored, never\n",
      "utf8",
    );
    runGit(repo, "add", ".gitignore", "src.ts");
    runGit(repo, "commit", "-qm", "initial");

    const result = spawnSync(process.execPath, [SCRIPT, repo], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout.trim();
    assert.ok(!out.includes("ignored.ts"), out);
    assert.ok(!out.includes("prose mentioning"), out);
    assert.ok(out.includes("src.ts:1") && out.includes("ceiling: single writer. upgrade: add file lock on concurrency."), out);
    assert.ok(out.includes("src.ts:2") && out.includes("ceiling: fixed buffer. upgrade: (none). no-trigger"), out);
    assert.ok(out.includes("untracked.py:1") && out.includes("ceiling: linear scan. upgrade: index when > 10k rows."), out);
    assert.ok(out.endsWith("3 markers, 1 with no trigger."), out);
  });
});

test("supports --marker, --prefix, and --blame flags", () => {
  withGitRepo((repo) => {
    fs.writeFileSync(path.join(repo, "query.sql"), "-- DEBT: full scan, add index\n", "utf8");
    fs.writeFileSync(path.join(repo, "worker.ts"), "// DEBT: retry once\n", "utf8");
    runGit(repo, "add", "query.sql", "worker.ts");
    runGit(repo, "commit", "-qm", "add markers");

    const result = spawnSync(
      process.execPath,
      [SCRIPT, repo, "--marker", "DEBT", "--prefix", "-- ?DEBT:", "--blame"],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout.trim();
    assert.ok(out.includes("query.sql:1") && out.includes("owner: Ledger Author."), out);
    assert.ok(out.includes("worker.ts:1") && out.includes("owner: Ledger Author. no-trigger"), out);
    assert.ok(out.endsWith("2 markers, 1 with no trigger."), out);
  });
});

test("parseHit and splitCeiling handle block comments and edge cases", () => {
  const hit = parseHit(
    "pkg/a.c:12:  /* shortcut: small array, switch to map, keep order */",
    new RegExp(DEFAULT_PATTERN),
  );
  assert.ok(hit !== null);
  assert.equal(hit.path, "pkg/a.c");
  assert.equal(hit.line, 12);
  assert.equal(hit.comment, "small array, switch to map, keep order");
  assert.deepEqual(splitCeiling(hit.comment), ["small array", "switch to map, keep order"]);
  assert.deepEqual(splitCeiling("in-memory only,"), ["in-memory only", null]);
});
