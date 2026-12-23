/** Tests for a git-free workspace export and the HTML report. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { FileExistsError, export_workspace } from "./export_workspace.ts";
import { render_html, render_plan } from "./render_report.ts";

function git(repo: string, ...args: string[]): string {
  const result = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

describe("ExportTests", () => {
  it("export has no git and drops hidden tests", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-eval-export-"));
    try {
      const repo = path.join(tmp, "repo");
      fs.mkdirSync(repo);
      git(repo, "init");
      git(repo, "config", "user.email", "test@example.com");
      git(repo, "config", "user.name", "Test");
      git(repo, "config", "core.autocrlf", "false");
      fs.writeFileSync(path.join(repo, "app.py"), "x = 1\n", "utf8");
      fs.mkdirSync(path.join(repo, "plans"));
      fs.writeFileSync(path.join(repo, "plans", "secret.md"), "answer\n", "utf8");
      fs.mkdirSync(path.join(repo, "tests"));
      fs.writeFileSync(
        path.join(repo, "tests", "test_app.py"),
        "assert False\n",
        "utf8",
      );
      git(repo, "add", ".");
      git(repo, "commit", "-m", "feat: seed");
      const sha = git(repo, "rev-parse", "HEAD").trim();
      const dest = path.join(tmp, "order-service");
      export_workspace(repo, sha, dest, ["tests/test_app.py"]);
      assert.equal(fs.existsSync(path.join(dest, ".git")), false);
      assert.equal(fs.existsSync(path.join(dest, "plans")), false);
      assert.equal(fs.existsSync(path.join(dest, "tests", "test_app.py")), false);
      assert.equal(
        fs.readFileSync(path.join(dest, "app.py"), "utf8").replace(/\r\n/g, "\n"),
        "x = 1\n",
      );
      assert.throws(() => export_workspace(repo, sha, dest), FileExistsError);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("ReportTests", () => {
  it("html escapes and plan stores the verdict", () => {
    const report = {
      title: "review <skill>",
      claim: "tokens & quality",
      verdict: "improved",
      plan: "012",
      mode: "with-without",
      control: "no skill",
      n: 5,
      questions: [{ question: "Did it even happen?", answer: "yes <log>" }],
      tasks: [],
      both_perfect: [],
      limitations: [],
      quality: { ratio: 1 },
      hard: { ratio: 0.8 },
    };
    const page = render_html(report);
    assert.ok(page.includes("review &lt;skill&gt;"));
    assert.ok(!page.includes("<skill>"));
    assert.ok(page.includes("<h2>Verdict</h2>"));
    const plan = render_plan(report);
    assert.ok(plan.includes("**Category**: eval"));
    assert.ok(plan.includes("**Verdict**: improved"));
    JSON.stringify(report);
  });
});
