/** Tests for the build evidence path and code map. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { scan } from "./code_map.ts";
import { record } from "./save_evidence.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE_MAP_SCRIPT = path.join(HERE, "code_map.ts");
const SAVE_EVIDENCE_SCRIPT = path.join(HERE, "save_evidence.ts");

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-build-test-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("save_evidence names files, copies aria, and writes index", () => {
  withTempDir((root) => {
    const source = path.join(root, "shot.png");
    fs.writeFileSync(source, Buffer.from("png"));
    const dest = record(
      "001",
      "e4f5a6b999",
      "after",
      "order-list",
      source,
      "order list after the fix",
      "open the order list",
      path.join(root, "evidence-root"),
      "heading: Orders",
    );
    assert.equal(path.basename(dest), "after-order-list.png");
    assert.equal(fs.statSync(dest).isFile(), true);
    const folder = path.dirname(dest);
    assert.equal(path.basename(folder), "e4f5a6b");
    assert.ok(fs.readdirSync(folder).includes("after-order-list.aria.txt"));
    const index = fs.readFileSync(path.join(folder, "index.md"), "utf8");
    assert.ok(index.includes("after-order-list.png"));
    assert.ok(index.includes("UTC+8"));
  });
});

test("save_evidence rejects bad slug", () => {
  withTempDir((root) => {
    const source = path.join(root, "a.txt");
    fs.writeFileSync(source, "x", "utf8");
    assert.throws(
      () => record("001", "abcdef0", "before", "Bad Name", source, "x", "y", root),
      /slug must be lowercase/,
    );
  });
});

test("save_evidence CLI works end-to-end", () => {
  withTempDir((root) => {
    const source = path.join(root, "shot.PNG");
    fs.writeFileSync(source, Buffer.from("png"));
    const ariaFile = path.join(root, "aria.txt");
    fs.writeFileSync(ariaFile, "button: Save", "utf8");
    const result = spawnSync(
      process.execPath,
      [
        SAVE_EVIDENCE_SCRIPT,
        "--plan",
        "004",
        "--sha",
        "1234567890",
        "--kind",
        "lane01",
        "--slug",
        "checkout-flow",
        "--source",
        source,
        "--proves",
        "a | b",
        "--action",
        "click | submit",
        "--aria-file",
        ariaFile,
        "--root",
        path.join(root, "out"),
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    const dest = result.stdout.trim();
    assert.equal(path.basename(dest), "lane01-checkout-flow.png");
    const index = fs.readFileSync(path.join(path.dirname(dest), "index.md"), "utf8");
    assert.ok(index.includes("a / b"));
    assert.ok(index.includes("click / submit"));
  });
});

test("code_map lists python classes, methods, and functions", () => {
  withTempDir((root) => {
    fs.writeFileSync(
      path.join(root, "billing.py"),
      "class Day:\n    def close(self):\n        return 1\n\ndef unused():\n    return 0\n",
      "utf8",
    );
    const text = scan(root).join("\n");
    assert.ok(text.includes("class Day"));
    assert.ok(text.includes("method Day.close"));
    assert.ok(text.includes("function unused"));
  });
});

test("code_map skips docstrings, nested defs, and ignored dirs, and parses TS/JS", () => {
  withTempDir((root) => {
    fs.writeFileSync(
      path.join(root, "doc.py"),
      [
        "class Service:",
        '    """',
        "    def not_real():",
        "        pass",
        '    """',
        "    async def run(self):",
        "        def inner():",
        "            return 1",
        "        return inner()",
      ].join("\n") + "\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(root, "app.ts"),
      "export async function handleRequest() {\n  return 1;\n}\n",
      "utf8",
    );
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.writeFileSync(
      path.join(root, "node_modules", "ignored.js"),
      "function shouldNotAppear() {}\n",
      "utf8",
    );
    const result = spawnSync(process.execPath, [CODE_MAP_SCRIPT, root], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes("class Service"));
    assert.ok(result.stdout.includes("method Service.run"));
    assert.ok(!result.stdout.includes("not_real"));
    assert.ok(!result.stdout.includes("inner"));
    assert.ok(result.stdout.includes("function handleRequest"));
    assert.ok(!result.stdout.includes("shouldNotAppear"));
  });
});
