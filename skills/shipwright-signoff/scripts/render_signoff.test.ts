/** The signoff draft is HTML input and does not require a screenshot. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "render_signoff.ts");

describe("RenderSignoffTests", () => {
  it("draft contains the packet sections", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-signoff-test-"));
    try {
      const draftPath = path.join(tmp, "packet.md");
      const result = spawnSync(
        process.execPath,
        [
          SCRIPT,
          "--draft-only",
          "--draft",
          draftPath,
          "--sha",
          "e4f5a6b",
          "--findings",
          "P0: 0 · P1: 1 · P2: 0",
        ],
        {
          encoding: "utf8",
          windowsHide: true,
        },
      );
      assert.equal(result.status, 0, result.stderr);
      const text = fs.readFileSync(draftPath, "utf8");
      assert.ok(text.includes("## A Decision"));
      assert.ok(text.includes("e4f5a6b"));
      assert.ok(text.includes("P0: 0 · P1: 1 · P2: 0"));
      assert.ok(text.includes("template: sheet"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
