/** find_transcript.ts finds workspace-scoped transcripts without cross-project leaks. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { claudeSlug, resolveBestEffort, slugifyPath } from "./find_transcript.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "find_transcript.ts");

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

describe("FindTranscriptTests", () => {
  it("runs --self-test cleanly", () => {
    const result = runScript(["--self-test"]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes("find_transcript self-test ok"), result.stdout);
    assert.equal(slugifyPath("/tmp/My Proj"), "-tmp-My-Proj");
  });

  it("finds claude, codex, and extra-dir transcripts for one workspace only", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-transcript-test-"));
    try {
      const home = path.join(tmp, "home");
      const workspace = path.join(tmp, "proj");
      const other = path.join(tmp, "other");
      fs.mkdirSync(workspace);
      fs.mkdirSync(other);
      const prompt = "unique reflect prompt 42";

      const claudeDir = path.join(home, ".claude", "projects", claudeSlug(workspace));
      fs.mkdirSync(claudeDir, { recursive: true });
      const claudeMatch = path.join(claudeDir, "sess.jsonl");
      fs.writeFileSync(
        claudeMatch,
        `${JSON.stringify({ message: { content: [{ text: prompt }] } })}\n`,
        "utf8",
      );

      const otherClaude = path.join(home, ".claude", "projects", claudeSlug(other));
      fs.mkdirSync(otherClaude, { recursive: true });
      fs.writeFileSync(
        path.join(otherClaude, "foreign.jsonl"),
        `${JSON.stringify({ message: { content: [{ text: prompt }] } })}\n`,
        "utf8",
      );

      const codexDir = path.join(home, ".codex", "sessions", "2026", "12", "22");
      fs.mkdirSync(codexDir, { recursive: true });
      const codexPayload = path.join(codexDir, "rollout-payload.jsonl");
      fs.writeFileSync(
        codexPayload,
        `${JSON.stringify({ payload: { cwd: resolveBestEffort(workspace) } })}\n${JSON.stringify({ text: prompt })}\n`,
        "utf8",
      );
      const codexTop = path.join(codexDir, "rollout-top.jsonl");
      fs.writeFileSync(
        codexTop,
        `${JSON.stringify({ cwd: resolveBestEffort(workspace) })}\n${JSON.stringify({ text: prompt })}\n`,
        "utf8",
      );
      const codexForeign = path.join(codexDir, "rollout-other.jsonl");
      fs.writeFileSync(
        codexForeign,
        `${JSON.stringify({ payload: { cwd: resolveBestEffort(other) } })}\n${JSON.stringify({ text: prompt })}\n`,
        "utf8",
      );

      const extraDir = path.join(tmp, "extra");
      fs.mkdirSync(extraDir);
      const extraMatch = path.join(extraDir, "oc.jsonl");
      fs.writeFileSync(extraMatch, `${JSON.stringify({ text: prompt })}\n`, "utf8");

      const result = runScript([
        "--workspace",
        workspace,
        "--home",
        home,
        "--extra-dir",
        extraDir,
        "--prompt",
        prompt,
      ]);
      assert.equal(result.status, 0, result.stderr);
      const lines = result.stdout
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((p) => path.basename(p));
      assert.deepEqual(
        new Set(lines),
        new Set(["sess.jsonl", "rollout-payload.jsonl", "rollout-top.jsonl", "oc.jsonl"]),
      );
      assert.ok(!lines.includes("foreign.jsonl"));
      assert.ok(!lines.includes("rollout-other.jsonl"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("exits 2 with fallback message when no transcript matches", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-transcript-none-"));
    try {
      const home = path.join(tmp, "home");
      const workspace = path.join(tmp, "proj");
      fs.mkdirSync(home);
      fs.mkdirSync(workspace);

      const result = runScript([
        "--workspace",
        workspace,
        "--home",
        home,
        "--prompt",
        "does-not-exist",
      ]);
      assert.equal(result.status, 2);
      assert.ok(
        result.stdout.includes("No transcript matched this workspace. Pass a tight digest of the session."),
        result.stdout,
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("deduplicates overlapping directories and respects --scan-limit", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-transcript-dedup-"));
    try {
      const home = path.join(tmp, "home");
      const workspace = path.join(tmp, "proj");
      fs.mkdirSync(workspace);

      const claudeDir = path.join(home, ".claude", "projects", claudeSlug(workspace));
      fs.mkdirSync(claudeDir, { recursive: true });
      fs.writeFileSync(path.join(claudeDir, "only.jsonl"), "{}\n", "utf8");

      const codexDir = path.join(home, ".codex", "sessions", "2026", "12", "22");
      fs.mkdirSync(codexDir, { recursive: true });
      const older = path.join(codexDir, "rollout-older.jsonl");
      const newer = path.join(codexDir, "rollout-newer.jsonl");
      fs.writeFileSync(
        older,
        `${JSON.stringify({ payload: { cwd: resolveBestEffort(workspace) } })}\n`,
        "utf8",
      );
      fs.writeFileSync(
        newer,
        `${JSON.stringify({ payload: { cwd: resolveBestEffort(workspace) } })}\n`,
        "utf8",
      );
      fs.utimesSync(older, 1_700_000_000, 1_700_000_000);
      fs.utimesSync(newer, 1_700_000_200, 1_700_000_200);

      const result = runScript([
        "--workspace",
        workspace,
        "--home",
        home,
        "--extra-dir",
        claudeDir,
        "--scan-limit",
        "1",
      ]);
      assert.equal(result.status, 0, result.stderr);
      const lines = result.stdout
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((p) => path.basename(p));
      assert.deepEqual(lines, ["only.jsonl", "rollout-newer.jsonl"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
