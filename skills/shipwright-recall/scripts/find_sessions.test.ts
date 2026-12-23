/** find_sessions.ts stays inside one workspace and orders by mtime. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { claudeSlug, cursorSlug, resolveBestEffort, toPosix } from "./find_sessions.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "find_sessions.ts");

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

describe("FindSessionsTests", () => {
  it("lists this workspace and skips another", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-find-sessions-"));
    try {
      const home = path.join(tmp, "home");
      const workspace = path.join(tmp, "proj");
      const other = path.join(tmp, "other");
      fs.mkdirSync(workspace);
      fs.mkdirSync(other);

      const claudeDir = path.join(home, ".claude", "projects", claudeSlug(workspace));
      fs.mkdirSync(claudeDir, { recursive: true });
      const older = path.join(claudeDir, "old.jsonl");
      const newer = path.join(claudeDir, "new.jsonl");
      fs.writeFileSync(older, "{}\n", "utf8");
      fs.writeFileSync(newer, "{}\n", "utf8");
      fs.utimesSync(older, 1_700_000_000, 1_700_000_000);
      fs.utimesSync(newer, 1_700_000_100, 1_700_000_100);

      const otherDir = path.join(home, ".claude", "projects", claudeSlug(other));
      fs.mkdirSync(otherDir, { recursive: true });
      fs.writeFileSync(path.join(otherDir, "secret.jsonl"), "{}\n", "utf8");

      const codex = path.join(home, ".codex", "sessions", "2026", "11", "11");
      fs.mkdirSync(codex, { recursive: true });
      const match = path.join(codex, "rollout-match.jsonl");
      fs.writeFileSync(
        match,
        `${JSON.stringify({ payload: { cwd: resolveBestEffort(workspace) } })}\n`,
        "utf8",
      );
      const miss = path.join(codex, "rollout-miss.jsonl");
      fs.writeFileSync(
        miss,
        `${JSON.stringify({ payload: { cwd: resolveBestEffort(other) } })}\n`,
        "utf8",
      );
      const nowSec = Math.floor(Date.now() / 1000);
      fs.utimesSync(match, nowSec, nowSec);
      fs.utimesSync(miss, nowSec, nowSec);

      const result = runScript([
        "--home",
        home,
        "--workspace",
        workspace,
        "--all-time",
      ]);
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.includes("new.jsonl"), result.stdout);
      assert.ok(result.stdout.includes("rollout-match.jsonl"), result.stdout);
      assert.ok(!result.stdout.includes("secret.jsonl"), result.stdout);
      assert.ok(!result.stdout.includes("rollout-miss.jsonl"), result.stdout);
      assert.ok(
        result.stdout.indexOf("rollout-match.jsonl") < result.stdout.indexOf("new.jsonl"),
        result.stdout,
      );
      assert.ok(result.stderr.includes("3 session files"), result.stderr);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("filters by harness, days window, and matches opencode/cursor/pi", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-find-sessions-extra-"));
    try {
      const home = path.join(tmp, "home");
      const workspace = path.join(tmp, "proj");
      fs.mkdirSync(workspace);

      const opencodeDir = path.join(home, ".local", "share", "opencode", "storage", "session");
      fs.mkdirSync(opencodeDir, { recursive: true });
      const ocMatch = path.join(opencodeDir, "sess.json");
      fs.writeFileSync(
        ocMatch,
        JSON.stringify({ directory: toPosix(resolveBestEffort(workspace)) }),
        "utf8",
      );
      fs.writeFileSync(path.join(opencodeDir, "ignored.txt"), toPosix(resolveBestEffort(workspace)), "utf8");

      const cursorDir = path.join(
        home,
        ".cursor",
        "projects",
        cursorSlug(workspace),
        "agent-transcripts",
      );
      fs.mkdirSync(cursorDir, { recursive: true });
      const oldCursor = path.join(cursorDir, "stale.jsonl");
      fs.writeFileSync(oldCursor, "{}\n", "utf8");
      fs.utimesSync(oldCursor, 1_600_000_000, 1_600_000_000);

      const piDir = path.join(home, ".pi", "agent", "sessions", `--${cursorSlug(workspace)}--`);
      fs.mkdirSync(piDir, { recursive: true });
      const freshPi = path.join(piDir, "recent.jsonl");
      fs.writeFileSync(freshPi, "{}\n", "utf8");

      const recent = runScript(["--home", home, "--workspace", workspace, "--days", "7"]);
      assert.equal(recent.status, 0, recent.stderr);
      assert.ok(recent.stdout.includes("sess.json"), recent.stdout);
      assert.ok(recent.stdout.includes("recent.jsonl"), recent.stdout);
      assert.ok(!recent.stdout.includes("stale.jsonl"), recent.stdout);
      assert.ok(!recent.stdout.includes("ignored.txt"), recent.stdout);
      assert.ok(recent.stderr.includes("2 session files"), recent.stderr);

      const onlyCursor = runScript([
        "--home",
        home,
        "--workspace",
        workspace,
        "--harness",
        "cursor",
        "--all-time",
      ]);
      assert.equal(onlyCursor.status, 0, onlyCursor.stderr);
      assert.ok(onlyCursor.stdout.includes("stale.jsonl"), onlyCursor.stdout);
      assert.ok(!onlyCursor.stdout.includes("recent.jsonl"), onlyCursor.stdout);
      assert.ok(onlyCursor.stderr.includes("1 session files"), onlyCursor.stderr);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("exits 2 when required --workspace is missing or --harness is invalid", () => {
    const missing = runScript([]);
    assert.equal(missing.status, 2);
    assert.ok(missing.stderr.includes("--workspace"), missing.stderr);

    const badHarness = runScript(["--workspace", ".", "--harness", "bogus"]);
    assert.equal(badHarness.status, 2);
    assert.ok(badHarness.stderr.includes("invalid choice"), badHarness.stderr);
  });
});
