/** code_archaeology.ts runs read-only git searches against a temp repo. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "code_archaeology.ts");

function run(repo: string, ...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [SCRIPT, "--repo", repo, ...args], {
    encoding: "utf8",
    windowsHide: true,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function gitRun(cwd: string, ...args: string[]): string {
  const res = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
  return (res.stdout ?? "").trim();
}

describe("CodeArchaeologyTests", () => {
  let repo: string;

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "sw-archaeology-"));
    gitRun(repo, "init", "-q", "-b", "main");
    gitRun(repo, "config", "user.email", "a@example.com");
    gitRun(repo, "config", "user.name", "Arch");
    const source = path.join(repo, "billing.py");
    fs.writeFileSync(source, "limit = 50\n# TODO: clamp\n", "utf8");
    const note = path.join(repo, "docs", "adr", "0001.md");
    fs.mkdirSync(path.dirname(note), { recursive: true });
    fs.writeFileSync(note, "architecture decision: clamp at 50\n", "utf8");
    gitRun(repo, "add", ".");
    gitRun(repo, "commit", "-q", "-m", "clamp at 50");
    fs.writeFileSync(source, "limit = 100\n# TODO: clamp\n", "utf8");
    gitRun(repo, "commit", "-aq", "-m", "raise the clamp");
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it("follow and pickaxe see the change", () => {
    const follow = run(repo, "follow", "billing.py");
    assert.equal(follow.status, 0, follow.stderr);
    assert.ok(follow.stdout.includes("raise the clamp"), follow.stdout);

    const pickaxe = run(repo, "pickaxe", "--text", "limit = 100", "billing.py");
    assert.equal(pickaxe.status, 0, pickaxe.stderr);
    assert.ok(pickaxe.stdout.includes("raise the clamp"), pickaxe.stdout);
  });

  it("blame and hints find lines, ADRs, and TODO markers", () => {
    const blame = run(repo, "blame", "--start", "1", "--end", "2", "billing.py");
    assert.equal(blame.status, 0, blame.stderr);
    assert.ok(blame.stdout.includes("limit = 100"), blame.stdout);

    const hints = run(repo, "hints", "--symbol", "limit", "billing.py");
    assert.equal(hints.status, 0, hints.stderr);
    assert.ok(hints.stdout.includes("0001.md"), hints.stdout);
    assert.ok(hints.stdout.includes("TODO"), hints.stdout);
  });

  it("supports regex, show, range, and validates blame bounds", () => {
    const regex = run(repo, "regex", "--pattern", "limit = [0-9]+", "billing.py");
    assert.equal(regex.status, 0, regex.stderr);
    assert.ok(regex.stdout.includes("clamp at 50"), regex.stdout);
    assert.ok(regex.stdout.includes("raise the clamp"), regex.stdout);

    const show = run(repo, "show", "HEAD");
    assert.equal(show.status, 0, show.stderr);
    assert.ok(show.stdout.includes("raise the clamp"), show.stdout);
    assert.ok(show.stdout.includes("billing.py"), show.stdout);

    const span = run(repo, "range", "--old", "HEAD~1", "--new", "HEAD", "billing.py");
    assert.equal(span.status, 0, span.stderr);
    assert.ok(span.stdout.includes("raise the clamp"), span.stdout);
    assert.ok(!span.stdout.includes("clamp at 50"), span.stdout);

    const badBlame = run(repo, "blame", "--start", "3", "--end", "1", "billing.py");
    assert.equal(badBlame.status, 1);
    assert.ok(badBlame.stderr.includes("blame range must be a positive start..end"), badBlame.stderr);
  });

  it("refuses a revision with spaces", () => {
    const result = run(repo, "show", "HEAD; rm -rf /");
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes("refusing revision"), result.stderr);
  });

  it("refuses a non-repo", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "sw-archaeology-empty-"));
    try {
      const result = run(empty, "follow", "billing.py");
      assert.notEqual(result.status, 0);
      assert.ok(result.stderr.includes("is not a git worktree"), result.stderr);
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });
});
