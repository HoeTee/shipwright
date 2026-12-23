/** trace_to_sqlite.ts loads a trace and a profile into queryable tables. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "trace_to_sqlite.ts");

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-trace-sqlite-"));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("loads gzipped Chrome trace and cpuprofile into sqlite", () => {
  withTempDir((root) => {
    const trace = path.join(root, "trace.json.gz");
    const tracePayload = JSON.stringify({
      traceEvents: [
        { name: "layout", ph: "X", ts: 1, dur: 30, pid: 1, tid: 1 },
        { name: "paint", ph: "X", ts: 2, dur: 5, pid: 1, tid: 1 },
      ],
    });
    fs.writeFileSync(trace, zlib.gzipSync(Buffer.from(tracePayload, "utf8")));

    const profile = path.join(root, "app.cpuprofile");
    fs.writeFileSync(
      profile,
      JSON.stringify({
        nodes: [
          {
            id: 1,
            callFrame: { functionName: "hot", url: "app.js", lineNumber: 10 },
            hitCount: 4,
          },
          {
            id: 2,
            callFrame: { functionName: "cold", url: "app.js", lineNumber: 20 },
            hitCount: 1,
          },
        ],
        samples: [1, 1, 1, 2],
      }),
      "utf8",
    );

    const traceOut = spawnSync(process.execPath, [SCRIPT, trace], { encoding: "utf8" });
    // Tolerate Node 22 ExperimentalWarning on stderr; assert pure stdout and exit 0.
    assert.equal(traceOut.status, 0, traceOut.stderr);
    assert.ok(traceOut.stdout.includes("event\t30\tlayout"));
    assert.ok(traceOut.stdout.includes(`sqlite=${path.join(root, "trace.sqlite")}`));
    assert.ok(!traceOut.stdout.includes("ExperimentalWarning"));

    const db = new DatabaseSync(path.join(root, "trace.sqlite"));
    try {
      const row = db.prepare("SELECT COUNT(*) AS count FROM events").get() as {
        count: number | bigint;
      };
      assert.equal(Number(row.count), 2);
    } finally {
      db.close();
    }

    const profileDbPath = path.join(root, "profile.sqlite");
    const profileOut = spawnSync(
      process.execPath,
      [SCRIPT, profile, "--out", profileDbPath],
      { encoding: "utf8" },
    );
    assert.equal(profileOut.status, 0, profileOut.stderr);
    assert.ok(profileOut.stdout.includes("sample\t3\thot"));
    assert.ok(profileOut.stdout.includes(`sqlite=${profileDbPath}`));
    assert.ok(!profileOut.stdout.includes("ExperimentalWarning"));
  });
});

test("rejects unknown json format", () => {
  withTempDir((root) => {
    const filePath = path.join(root, "notes.json");
    fs.writeFileSync(filePath, '{"hello": 1}', "utf8");
    const result = spawnSync(process.execPath, [SCRIPT, filePath], { encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes("neither"));
  });
});
