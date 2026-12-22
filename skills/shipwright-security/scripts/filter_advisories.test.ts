/**
 * Unit tests for filter_advisories.ts.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseFeed, render, select } from "./filter_advisories.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "filter_advisories.ts");

describe("filter_advisories", () => {
  it("passes its built-in --self-test", () => {
    const res = spawnSync(process.execPath, [SCRIPT, "--self-test"], {
      encoding: "utf8",
    });
    assert.equal(res.error, undefined);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout.trim(), "filter_advisories self-test ok");
  });

  it("filters npm, pip, and cargo feeds while keeping unknown severity", () => {
    const npmData = {
      vulnerabilities: {
        pkgA: {
          name: "pkgA",
          severity: "critical",
          via: [{ title: "Line 1\n  Line 2", source: 42 }],
        },
        pkgB: { name: "pkgB", severity: "moderate", via: ["noise"] },
        pkgC: { name: "pkgC", severity: "", via: ["transitive"] },
      },
    };
    const [npmKept, npmDropped] = select(parseFeed(npmData, "auto"));
    assert.deepEqual(
      npmKept.map((row) => [row.package, row.severity, row.id, row.title]),
      [
        ["pkgA", "critical", "42", "Line 1 Line 2"],
        ["pkgC", "unknown", "unknown", "transitive"],
      ],
    );
    assert.equal(npmDropped.length, 1);

    const pipData = {
      dependencies: [
        {
          name: "urllib3",
          vulns: [
            { id: "PYSEC-10", severity: "HIGH", description: "header issue" },
            { id: "PYSEC-11", severity: "low", description: "minor" },
          ],
        },
      ],
    };
    const [pipKept, pipDropped] = select(parseFeed(pipData, "auto"));
    assert.equal(pipKept.length, 1);
    assert.equal(pipKept[0].id, "PYSEC-10");
    assert.equal(pipDropped.length, 1);

    const cargoData = {
      advisories: [
        { id: "RUSTSEC-9", package: "openssl", severity: "high", title: "bug" },
        { id: "RUSTSEC-10", package: "log", severity: "info", title: "note" },
      ],
    };
    const [cargoKept, cargoDropped] = select(parseFeed(cargoData, "auto"));
    assert.equal(cargoKept.length, 1);
    assert.equal(cargoKept[0].package, "openssl");
    assert.equal(cargoDropped.length, 1);
  });

  it("reads JSON from stdin and from a file path via CLI", () => {
    const payload = JSON.stringify({
      vulnerabilities: {
        ok: { name: "ok", severity: "low", via: [{ title: "skip" }] },
      },
    });
    const stdinRes = spawnSync(
      process.execPath,
      [SCRIPT, "--ecosystem", "npm"],
      { input: payload, encoding: "utf8" },
    );
    assert.equal(stdinRes.status, 0, stdinRes.stderr);
    assert.match(
      stdinRes.stdout,
      /No critical, high, or unknown-severity advisories\./,
    );
    assert.match(stdinRes.stdout, /Kept 0\. Dropped 1 moderate-or-lower\./);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "advisories-"));
    try {
      const file = path.join(tmpDir, "audit.json");
      fs.writeFileSync(
        file,
        JSON.stringify({
          vulnerabilities: {
            list: [
              {
                package: { name: "ring" },
                advisory: {
                  id: "RUSTSEC-2",
                  severity: "critical",
                  title: "verify",
                },
              },
            ],
          },
        }),
        "utf8",
      );
      const fileRes = spawnSync(
        process.execPath,
        [SCRIPT, "--ecosystem=cargo", file],
        { encoding: "utf8" },
      );
      assert.equal(fileRes.status, 0, fileRes.stderr);
      assert.match(fileRes.stdout, /\| critical \| ring \| RUSTSEC-2 \| verify \|/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects non-object JSON and invalid CLI choices", () => {
    const arrRes = spawnSync(process.execPath, [SCRIPT], {
      input: "[]",
      encoding: "utf8",
    });
    assert.equal(arrRes.status, 1);
    assert.match(arrRes.stderr, /audit JSON must be an object/);

    const badEco = spawnSync(
      process.execPath,
      [SCRIPT, "--ecosystem", "bogus"],
      { encoding: "utf8" },
    );
    assert.equal(badEco.status, 2);

    const rendered = render([], []);
    assert.match(rendered, /No critical, high, or unknown-severity advisories\./);
  });
});
