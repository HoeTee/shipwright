/** patch-id survives a rebase that does not change the patch. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "patch_id.ts");

function git(repo: string, ...args: string[]): string {
  const res = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" },
  });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.trim();
}

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-patch-id-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("same patch survives replay and code change is detected", () => {
  withTempDir((repo) => {
    const init = spawnSync("git", ["init", "-q", repo], { encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    git(repo, "config", "user.email", "shipwright@example.com");
    git(repo, "config", "user.name", "shipwright");
    fs.writeFileSync(path.join(repo, "app.py"), "VALUE = 1\n", "utf8");
    git(repo, "add", "app.py");
    git(repo, "commit", "-q", "-m", "base");

    fs.writeFileSync(path.join(repo, "app.py"), "VALUE = 2\n", "utf8");
    git(repo, "commit", "-q", "-am", "change");
    const first = git(repo, "rev-parse", "HEAD");

    git(repo, "checkout", "-q", "-b", "replay", "HEAD~1");
    fs.writeFileSync(path.join(repo, "app.py"), "VALUE = 2\n", "utf8");
    git(repo, "commit", "-q", "-am", "replay");
    const second = git(repo, "rev-parse", "HEAD");

    const same = spawnSync(process.execPath, [SCRIPT, first, second, "--repo", repo], {
      encoding: "utf8",
    });
    assert.equal(same.status, 0, same.stderr);
    assert.ok(same.stdout.includes("SAME"));

    fs.writeFileSync(path.join(repo, "app.py"), "VALUE = 3\n", "utf8");
    git(repo, "commit", "-q", "-am", "other");
    const third = git(repo, "rev-parse", "HEAD");

    const changed = spawnSync(process.execPath, [SCRIPT, first, third, "--repo", repo], {
      encoding: "utf8",
    });
    assert.equal(changed.status, 1);
    assert.ok(changed.stdout.includes("DIFFERENT"));
  });
});

test("--allow-noise permits doc/test/lint-only file differences", () => {
  withTempDir((repo) => {
    const init = spawnSync("git", ["init", "-q", repo], { encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    git(repo, "config", "user.email", "shipwright@example.com");
    git(repo, "config", "user.name", "shipwright");
    fs.writeFileSync(path.join(repo, "app.ts"), "export const x = 1;\n", "utf8");
    git(repo, "add", "app.ts");
    git(repo, "commit", "-q", "-m", "base");

    fs.writeFileSync(path.join(repo, "app.ts"), "export const x = 2;\n", "utf8");
    git(repo, "commit", "-q", "-am", "code");
    const first = git(repo, "rev-parse", "HEAD");

    git(repo, "checkout", "-q", "-b", "with-doc", "HEAD~1");
    fs.writeFileSync(path.join(repo, "app.ts"), "export const x = 2;\n", "utf8");
    fs.writeFileSync(path.join(repo, "README.md"), "# docs\n", "utf8");
    git(repo, "add", "app.ts", "README.md");
    git(repo, "commit", "-q", "-m", "code + doc");
    const second = git(repo, "rev-parse", "HEAD");

    const strict = spawnSync(process.execPath, [SCRIPT, first, second, "--repo", repo], {
      encoding: "utf8",
    });
    assert.equal(strict.status, 1);
    assert.ok(strict.stdout.includes("DIFFERENT"));
    assert.ok(strict.stdout.includes("changed-file README.md"));

    const relaxed = spawnSync(
      process.execPath,
      [SCRIPT, first, second, "--repo", repo, "--allow-noise"],
      { encoding: "utf8" },
    );
    assert.equal(relaxed.status, 0, relaxed.stderr);
    assert.ok(relaxed.stdout.includes("NOISE"));
    assert.ok(relaxed.stdout.includes("noise-file README.md"));
  });
});
