/**
 * Unit tests for check_model.ts (argument parsing, candidate hashing, and guardrails).
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { candidate, fileHash, parseArgs } from "./check_model.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "check_model.ts");

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function initCommitRepo(repo: string): void {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "Shipwright Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Shipwright Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  assert.equal(spawnSync("git", ["init", "-q", repo], { env }).status, 0);
  fs.writeFileSync(path.join(repo, "README.md"), "hello\n", "utf8");
  assert.equal(spawnSync("git", ["-C", repo, "add", "README.md"], { env }).status, 0);
  assert.equal(
    spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { env }).status,
    0,
  );
}

describe("check_model", () => {
  it("prints usage and exits 0 on --help", () => {
    const res = spawnSync(process.execPath, [SCRIPT, "--help"], {
      encoding: "utf8",
    });
    assert.equal(res.error, undefined);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /Usage: node check_model\.ts/);
  });

  it("parses repeatable --input and optional --config/--view flags", () => {
    const parsed = parseArgs([
      "--worktree",
      "/repo",
      "--scope",
      "safety bounds",
      "--out",
      "/tmp/out",
      "--config=model.cfg",
      "--view",
      "view.ts",
      "--input",
      "a.tla",
      "--input=b.tla",
      "Main.tla",
    ]);
    assert.equal(parsed.help, false);
    assert.deepEqual(parsed.args, {
      spec: "Main.tla",
      worktree: "/repo",
      scope: "safety bounds",
      out: "/tmp/out",
      config: "model.cfg",
      view: "view.ts",
      input: ["a.tla", "b.tla"],
    });
  });

  it("exits 2 when required arguments are missing", () => {
    const res = spawnSync(
      process.execPath,
      [SCRIPT, "--worktree", ".", "Main.tla"],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 2);
    assert.match(res.stderr, /required/);
  });

  it("rejects --out inside the worktree or an already existing --out directory", () => {
    withTempDir("statechart-guard-", (tmp) => {
      const repo = path.join(tmp, "repo");
      fs.mkdirSync(repo);
      initCommitRepo(repo);

      const spec = path.join(tmp, "Model.tla");
      fs.writeFileSync(spec, "---- MODULE Model ----\n====\n", "utf8");
      fs.writeFileSync(path.join(tmp, "Model.cfg"), "SPECIFICATION Spec\n", "utf8");

      const insideOut = path.join(repo, "evidence");
      const resInside = spawnSync(
        process.execPath,
        [
          SCRIPT,
          "--worktree",
          repo,
          "--scope",
          "test",
          "--out",
          insideOut,
          spec,
        ],
        { encoding: "utf8" },
      );
      assert.equal(resInside.status, 2);
      assert.match(
        resInside.stderr,
        /Use a new evidence directory outside the target worktree\./,
      );

      const existingOut = path.join(tmp, "existing-out");
      fs.mkdirSync(existingOut);
      const resExisting = spawnSync(
        process.execPath,
        [
          SCRIPT,
          "--worktree",
          repo,
          "--scope",
          "test",
          "--out",
          existingOut,
          spec,
        ],
        { encoding: "utf8" },
      );
      assert.equal(resExisting.status, 2);
      assert.match(
        resExisting.stderr,
        /Use a new evidence directory outside the target worktree\./,
      );
    });
  });

  it("fails with exit 2 when the spec or default .cfg file is missing", () => {
    withTempDir("statechart-missing-", (tmp) => {
      const repo = path.join(tmp, "repo");
      fs.mkdirSync(repo);
      initCommitRepo(repo);

      const spec = path.join(tmp, "OnlySpec.tla");
      fs.writeFileSync(spec, "---- MODULE OnlySpec ----\n====\n", "utf8");
      const out = path.join(tmp, "fresh-out");

      const res = spawnSync(
        process.execPath,
        [SCRIPT, "--worktree", repo, "--scope", "test", "--out", out, spec],
        { encoding: "utf8" },
      );
      assert.equal(res.status, 2);
      assert.match(res.stderr, /^statechart:/);
    });
  });

  it("computes deterministic candidate fingerprints and detects tracked and untracked changes", () => {
    withTempDir("statechart-cand-", (tmp) => {
      const repo = path.join(tmp, "repo");
      fs.mkdirSync(repo);
      initCommitRepo(repo);
      const realRepo = fs.realpathSync(repo);

      const clean1 = candidate(realRepo);
      const clean2 = candidate(realRepo);
      assert.deepEqual(clean1, clean2);
      assert.match(clean1.head, /^[0-9a-f]{40}$/);

      const extra = path.join(realRepo, "untracked.txt");
      fs.writeFileSync(extra, "draft\n", "utf8");
      const withUntracked = candidate(realRepo);
      assert.notEqual(withUntracked.changes_sha256, clean1.changes_sha256);

      fs.writeFileSync(path.join(realRepo, "README.md"), "modified\n", "utf8");
      const withTracked = candidate(realRepo);
      assert.notEqual(
        withTracked.changes_sha256,
        withUntracked.changes_sha256,
      );
      assert.equal(fileHash(extra).length, 64);
    });
  });
});
