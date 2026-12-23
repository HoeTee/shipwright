/**
 * Lock and argv tests without calling an agent or a scheduler.
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  HOST_ARGS,
  PROMPT,
  repoIdentity,
  withRepositoryLock,
} from "./run_watch.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "run_watch.ts");
const MODULE_URL = pathToFileURL(SCRIPT).href;

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function withTempDirAsync<T>(
  prefix: string,
  fn: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function realpathOrResolve(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
}

describe("run_watch", () => {
  it("gives distinct keys to repositories with the same basename at different paths", () => {
    withTempDir("watch-keys-", (tmp) => {
      const keys: string[] = [];
      for (const folder of ["one", "two"]) {
        const repo = path.join(tmp, folder, "same name");
        fs.mkdirSync(repo, { recursive: true });
        const init = spawnSync("git", ["init", "-q", repo], {
          encoding: "utf8",
        });
        assert.equal(init.status, 0, init.stderr);
        keys.push(repoIdentity(repo)[1]);
      }
      assert.notEqual(keys[0], keys[1]);
    });
  });

  it("does not reclaim a live lock by file age and releases cleanly on exit", () => {
    withTempDir("watch-live-", (tmp) => {
      withRepositoryLock(tmp, "repo", (acquired) => {
        assert.equal(acquired, true);
        const lockFile = path.join(tmp, "repo.lock");
        fs.utimesSync(lockFile, 1, 1);
        const program = `import { withRepositoryLock } from ${JSON.stringify(MODULE_URL)};
withRepositoryLock(${JSON.stringify(tmp)}, "repo", (held) => { console.log(String(held)); });`;
        const child = spawnSync(
          process.execPath,
          ["--input-type=module", "-e", program],
          { encoding: "utf8" },
        );
        assert.equal(child.error, undefined);
        assert.equal(child.status, 0, child.stderr);
        assert.equal(child.stdout.trim(), "false");
      });
      withRepositoryLock(tmp, "repo", (acquired) => {
        assert.equal(acquired, true);
      });
    });
  });

  it("does not leave a stale lock when the owner crashes abruptly", () => {
    withTempDir("watch-crash-", (tmp) => {
      const program = `import { acquireRepositoryLock } from ${JSON.stringify(MODULE_URL)};
const lock = acquireRepositoryLock(${JSON.stringify(tmp)}, "repo");
process.exit(lock.acquired ? 0 : 1);`;
      const child = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", program],
        { encoding: "utf8" },
      );
      assert.equal(child.error, undefined);
      assert.equal(child.status, 0, child.stderr);
      withRepositoryLock(tmp, "repo", (acquired) => {
        assert.equal(acquired, true);
      });
    });
  });

  it("allows only one concurrent child process to acquire the same lock", async () => {
    await withTempDirAsync("watch-race-", async (tmp) => {
      const program = `import fs from "node:fs";
import { withRepositoryLock } from ${JSON.stringify(MODULE_URL)};
withRepositoryLock(${JSON.stringify(tmp)}, "repo", (held) => {
  process.stdout.write(String(held) + "\\n");
  if (held) {
    // Hold the lock until the parent closes stdin after all siblings report.
    fs.readFileSync(0);
  }
});`;
      const procs = Array.from({ length: 4 }, () =>
        spawn(process.execPath, ["--input-type=module", "-e", program], {
          stdio: ["pipe", "pipe", "pipe"],
        }),
      );
      const firstLines = procs.map(
        (proc) =>
          new Promise<{
            proc: typeof proc;
            line: string;
            stderr: string;
          }>((resolve, reject) => {
            let stdout = "";
            let stderr = "";
            let resolved = false;
            proc.stdout.on("data", (chunk) => {
              stdout += String(chunk);
              const nl = stdout.indexOf("\n");
              if (nl !== -1 && !resolved) {
                resolved = true;
                resolve({ proc, line: stdout.slice(0, nl).trim(), stderr });
              }
            });
            proc.stderr.on("data", (chunk) => {
              stderr += String(chunk);
            });
            proc.on("error", reject);
            proc.on("close", (code) => {
              if (!resolved) {
                reject(
                  new Error(
                    `child exited early with code ${code}: ${stderr || stdout}`,
                  ),
                );
              }
            });
          }),
      );

      const reported = await Promise.all(firstLines);
      const exits = procs.map(
        (proc) =>
          new Promise<number | null>((resolve, reject) => {
            if (proc.exitCode !== null) {
              resolve(proc.exitCode);
              return;
            }
            proc.on("error", reject);
            proc.on("close", (code) => resolve(code));
          }),
      );
      for (const proc of procs) {
        proc.stdin.end();
      }
      const codes = await Promise.all(exits);
      for (const code of codes) {
        assert.equal(code, 0);
      }
      const winners = reported.filter((res) => res.line === "true");
      const skipped = reported.filter((res) => res.line === "false");
      assert.equal(winners.length, 1);
      assert.equal(skipped.length, 3);
    });
  });

  it("preserves paths with spaces and selected host in --dry-run", () => {
    withTempDir("watch space ", (tmp) => {
      const init = spawnSync("git", ["init", "-q", tmp], { encoding: "utf8" });
      assert.equal(init.status, 0, init.stderr);
      for (const host of Object.keys(HOST_ARGS)) {
        const done = spawnSync(
          process.execPath,
          [SCRIPT, "--repo", tmp, "--host", host, "--dry-run"],
          { encoding: "utf8" },
        );
        assert.equal(done.error, undefined);
        assert.equal(done.status, 0, done.stderr);
        const value = JSON.parse(done.stdout) as {
          repo: string;
          key: string;
          argv: string[];
        };
        assert.equal(value.repo, realpathOrResolve(tmp));
        assert.equal(value.argv[0], host);
        assert.equal(value.argv[value.argv.length - 1], PROMPT);
      }
    });
  });
});
