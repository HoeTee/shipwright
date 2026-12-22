/** Tests for question mining and injected-bug strength. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  inject_bug,
  is_test_path,
  mine_tasks,
  test_strength,
  write_bank,
} from "./mine_questions.ts";

function git(repo: string, ...args: string[]): string {
  const result = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function commit(repo: string, message: string, files: Record<string, string>): string {
  for (const [name, body] of Object.entries(files)) {
    const filePath = path.join(repo, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, body, "utf8");
    git(repo, "add", name);
  }
  git(repo, "commit", "-m", message);
  return git(repo, "rev-parse", "HEAD").trim();
}

describe("MineTests", () => {
  let repo = "";
  let fix = "";

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "sw-eval-mine-"));
    git(repo, "init");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "config", "user.name", "Test");
    git(repo, "config", "core.autocrlf", "false");
    commit(repo, "feat: add checkout", {
      "app.py": "def price(n):\n    return n\n",
      "tests/test_app.py": "def test_price():\n    assert True\n",
    });
    commit(repo, "refactor: extract price helper", {
      "app.py": "def price(n):\n    return n * 1\n",
    });
    fix = commit(repo, "fix: tax rounds the wrong way", {
      "app.py": "def price(n):\n    return n\n",
      "tests/test_app.py": "def test_price():\n    assert price(1) == 1\n",
    });
    const bad = commit(repo, "feat: add util", {
      "util.py": "def util():\n    return 1\n",
    });
    git(repo, "revert", "--no-edit", bad);
    commit(repo, "feat: add stable helper", {
      "stable.py": "def stable():\n    return 1\n",
    });
  });

  afterEach(() => {
    if (repo) {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("classifies mined task kinds", () => {
    const tasks = mine_tasks(repo, 20);
    const kinds = new Set(tasks.map((task) => `${task.kind}|${task.raw_subject}`));
    assert.ok(kinds.has("feature|feat: add checkout"));
    assert.ok(kinds.has("refactor|refactor: extract price helper"));
    assert.ok(kinds.has("bugfix|fix: tax rounds the wrong way"));
    assert.ok(kinds.has("review-bad|feat: add util"));
    const clean = tasks.filter(
      (task) =>
        task.kind === "review-clean" &&
        task.raw_subject.startsWith("feat: add stable"),
    );
    assert.ok(clean.length > 0);
    assert.equal(clean[0].ci, "unknown");
  });

  it("produces expected bugfix shape", () => {
    const bug = mine_tasks(repo).find((task) => task.kind === "bugfix");
    assert.ok(bug);
    assert.equal(bug.reference, fix);
    assert.equal(bug.start_from, `${fix}^`);
    assert.ok(bug.hidden_tests.includes("tests/test_app.py"));
  });

  it("flags sensitive commits and writes markdown", () => {
    commit(repo, "fix: rotate api_key handling", {
      "tests/test_keys.py": "def test_k():\n    assert True\n",
      "keys.py": "x = 1\n",
    });
    const dest = path.join(repo, "out");
    const payload = write_bank(repo, dest, 20);
    assert.ok(payload.tasks.some((task) => task.possible_sensitive));
    assert.ok(
      fs
        .readFileSync(path.join(dest, "candidates.md"), "utf8")
        .includes("Question bank candidates"),
    );
  });

  it("applies path heuristic", () => {
    assert.equal(is_test_path("tests/test_app.py"), true);
    assert.equal(is_test_path("app.py"), false);
  });
});

describe("InjectTests", () => {
  it("each mutation changes source and can miss", () => {
    const source =
      "def clamp(n):\n    if n < 0:\n        return 0\n    if n > 10:\n        return 10\n    return n\n";
    for (const kind of ["reversed-comparison", "dropped-if", "off-by-one"]) {
      const mutated = inject_bug(source, kind);
      assert.notEqual(mutated, null);
      assert.notEqual(mutated, source);
    }
    assert.equal(inject_bug("def f():\n    return 1\n", "reversed-comparison"), null);

    const never = (_src: string): boolean => false;
    const report = test_strength(source, never);
    assert.equal(report.caught_rate, 0);
    assert.equal(test_strength("def f():\n    return 1\n", never).caught_rate, null);
  });
});
