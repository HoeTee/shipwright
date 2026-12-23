#!/usr/bin/env node
/**
 * Run one watch check with a repository lock and the selected host.
 */

import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HOST_ARGS: Readonly<Record<string, readonly string[]>> = {
  claude: ["-p"],
  codex: ["exec"],
  opencode: ["run"],
  "cursor-agent": ["-p"],
};

export const PROMPT =
  "Use shipwright-watch. Run one check. The runner already holds the repository lock; do not acquire a second lock.";

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function sleepMs(ms: number): void {
  Atomics.wait(SLEEP_ARRAY, 0, 0, ms);
}

function realpathOrResolve(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch {
    try {
      return fs.realpathSync(target);
    } catch {
      return path.resolve(target);
    }
  }
}

function normCase(filePath: string): string {
  if (process.platform === "win32") {
    return filePath.replace(/\//g, "\\").toLowerCase();
  }
  return filePath;
}

export function repoIdentity(repo: string): [string, string] {
  const done = spawnSync(
    "git",
    ["-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir"],
    { encoding: "utf8" },
  );
  if (done.error) {
    throw done.error;
  }
  if (done.status !== 0) {
    const detail = (done.stderr || done.stdout || "").trim();
    throw new Error(
      detail || `git rev-parse failed with exit code ${done.status}`,
    );
  }
  const common = normCase(realpathOrResolve(done.stdout.trim()));
  const key = createHash("sha256")
    .update(Buffer.from(common, "utf8"))
    .digest("hex")
    .slice(0, 20);
  return [realpathOrResolve(repo), key];
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EPERM") {
      return true;
    }
    return false;
  }
  if (process.platform === "linux") {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const closeParen = stat.lastIndexOf(")");
      if (closeParen !== -1) {
        const state = stat.slice(closeParen + 1).trimStart()[0];
        if (state === "Z") {
          return false;
        }
      }
    } catch {
      // /proc may be unavailable or the process exited; ignore.
    }
  }
  return true;
}

interface LockRecord {
  pid: number | null;
  token?: string;
  released?: boolean;
}

function readLockRecord(filePath: string): LockRecord | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    const pid =
      typeof obj.pid === "number" && Number.isInteger(obj.pid) ? obj.pid : null;
    const token = typeof obj.token === "string" ? obj.token : undefined;
    const released = obj.released === true;
    return { pid, token, released };
  } catch {
    return null;
  }
}

function tryAtomicCreate(targetPath: string, content: string): boolean {
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  try {
    fs.linkSync(tmpPath, targetPath);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      return false;
    }
    if (
      code === "EPERM" ||
      code === "EXDEV" ||
      code === "ENOTSUP" ||
      code === "ENOSYS"
    ) {
      try {
        const fd = fs.openSync(targetPath, "wx", 0o600);
        try {
          fs.writeFileSync(fd, content, "utf8");
        } finally {
          fs.closeSync(fd);
        }
        return true;
      } catch (openErr) {
        if ((openErr as NodeJS.ErrnoException).code === "EEXIST") {
          return false;
        }
        throw openErr;
      }
    }
    throw err;
  } finally {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup errors.
    }
  }
}

function replaceFileSafely(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      fs.renameSync(tmpPath, targetPath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (
        (code === "EPERM" || code === "EACCES" || code === "EBUSY") &&
        attempt < 9
      ) {
        sleepMs(5);
        continue;
      }
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup errors.
      }
      // Fallback to in-place write while holding the claim guard.
      fs.writeFileSync(targetPath, content, "utf8");
      return;
    }
  }
}

function withClaimGuard<T>(
  claimPath: string,
  fn: () => T,
  onTimeout: () => T,
): T {
  const claimPayload = `${JSON.stringify({ pid: process.pid })}\n`;
  let acquired = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (tryAtomicCreate(claimPath, claimPayload)) {
      acquired = true;
      break;
    }
    const existing = readLockRecord(claimPath);
    if (existing && (existing.pid === null || !isPidAlive(existing.pid))) {
      try {
        fs.unlinkSync(claimPath);
      } catch {
        // Another reclaimer may have unlinked it first.
      }
      continue;
    }
    sleepMs(10);
  }
  if (!acquired) {
    return onTimeout();
  }
  try {
    return fn();
  } finally {
    try {
      fs.unlinkSync(claimPath);
    } catch {
      // Ignore cleanup errors.
    }
  }
}

export interface RepositoryLock {
  acquired: boolean;
  release: () => void;
}

export function acquireRepositoryLock(
  root: string,
  key: string,
): RepositoryLock {
  fs.mkdirSync(root, { recursive: true });
  // Never unlink the lock file: keep <key>.lock on disk for waiters/diagnostics.
  const lockPath = path.join(root, `${key}.lock`);
  const claimPath = `${lockPath}.claim`;
  const token = randomBytes(16).toString("hex");
  const payload = `${JSON.stringify({
    pid: process.pid,
    token,
    started: new Date().toISOString(),
  })}\n`;

  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    withClaimGuard(
      claimPath,
      () => {
        const current = readLockRecord(lockPath);
        if (current && current.token === token) {
          replaceFileSafely(
            lockPath,
            `${JSON.stringify({ pid: null, released: true })}\n`,
          );
        }
      },
      () => {
        // Best effort if claim guard timed out during teardown.
        const current = readLockRecord(lockPath);
        if (current && current.token === token) {
          try {
            fs.writeFileSync(
              lockPath,
              `${JSON.stringify({ pid: null, released: true })}\n`,
              "utf8",
            );
          } catch {
            // Ignore.
          }
        }
      },
    );
  };

  if (tryAtomicCreate(lockPath, payload)) {
    return { acquired: true, release };
  }

  const existing = readLockRecord(lockPath);
  if (existing && existing.pid !== null && isPidAlive(existing.pid)) {
    return { acquired: false, release: () => {} };
  }

  const reclaimed = withClaimGuard(
    claimPath,
    () => {
      const current = readLockRecord(lockPath);
      if (current && current.pid !== null && isPidAlive(current.pid)) {
        return false;
      }
      replaceFileSafely(lockPath, payload);
      return true;
    },
    () => false,
  );

  if (!reclaimed) {
    return { acquired: false, release: () => {} };
  }
  return { acquired: true, release };
}

export function withRepositoryLock<T>(
  root: string,
  key: string,
  fn: (acquired: boolean) => T,
): T {
  const lock = acquireRepositoryLock(root, key);
  try {
    return fn(lock.acquired);
  } finally {
    if (lock.acquired) {
      lock.release();
    }
  }
}

interface ParsedArgs {
  help: boolean;
  repo?: string;
  host?: string;
  stateDir: string;
  dryRun: boolean;
}

function takeValue(
  argv: readonly string[],
  index: number,
  flag: string,
): [string, number] {
  const raw = argv[index];
  const eq = raw.indexOf("=");
  if (eq !== -1) {
    return [raw.slice(eq + 1), index];
  }
  if (index + 1 >= argv.length) {
    throw new Error(`argument ${flag}: expected one argument`);
  }
  return [argv[index + 1], index + 1];
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    help: false,
    stateDir: path.join(os.homedir(), ".shipwright", "watch"),
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--repo" || arg.startsWith("--repo=")) {
      const [val, next] = takeValue(argv, i, "--repo");
      i = next;
      parsed.repo = val;
    } else if (arg === "--host" || arg.startsWith("--host=")) {
      const [val, next] = takeValue(argv, i, "--host");
      i = next;
      if (!Object.prototype.hasOwnProperty.call(HOST_ARGS, val)) {
        const choices = Object.keys(HOST_ARGS)
          .map((item) => `'${item}'`)
          .join(", ");
        throw new Error(
          `argument --host: invalid choice: '${val}' (choose from ${choices})`,
        );
      }
      parsed.host = val;
    } else if (arg === "--state-dir" || arg.startsWith("--state-dir=")) {
      const [val, next] = takeValue(argv, i, "--state-dir");
      i = next;
      parsed.stateDir = val;
    } else if (arg === "--dry-run") {
      parsed.dryRun = true;
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }
  if (!parsed.help) {
    const missing: string[] = [];
    if (parsed.repo === undefined) missing.push("--repo");
    if (parsed.host === undefined) missing.push("--host");
    if (missing.length > 0) {
      throw new Error(
        `the following arguments are required: ${missing.join(", ")}`,
      );
    }
  }
  return parsed;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(
      "Usage: node run_watch.ts --repo <path> --host <claude|codex|opencode|cursor-agent> [--state-dir <path>] [--dry-run]\n\n" +
        "Run one watch check with a repository lock and the selected host.\n",
    );
    return 0;
  }
  try {
    const [repo, key] = repoIdentity(args.repo!);
    const host = args.host!;
    const command = [host, ...HOST_ARGS[host], PROMPT];
    if (args.dryRun) {
      process.stdout.write(`${JSON.stringify({ repo, key, argv: command })}\n`);
      return 0;
    }
    return withRepositoryLock(args.stateDir, key, (acquired) => {
      if (!acquired) {
        process.stdout.write(
          "watch: another check holds this repository lock; skipped\n",
        );
        return 0;
      }
      const owner = {
        pid: process.pid,
        started: new Date().toISOString(),
        repo,
        key,
        host,
      };
      fs.writeFileSync(
        path.join(args.stateDir, `${key}.owner.json`),
        JSON.stringify(owner),
        "utf8",
      );
      const logPath = path.join(args.stateDir, `${key}.log`);
      const logFd = fs.openSync(logPath, "a");
      try {
        fs.writeSync(logFd, `${JSON.stringify(owner)}\n`);
        const result = spawnSync(command[0], command.slice(1), {
          cwd: repo,
          stdio: ["inherit", logFd, logFd],
        });
        if (result.error) {
          throw result.error;
        }
        const exitCode = result.status ?? 1;
        fs.writeSync(logFd, `watch: exited ${exitCode}\n`);
        return exitCode;
      } finally {
        fs.closeSync(logFd);
      }
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`watch: ${message}\n`);
    return 1;
  }
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      fs.realpathSync(process.argv[1]) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return (
      path.resolve(process.argv[1]) ===
      path.resolve(fileURLToPath(import.meta.url))
    );
  }
}

if (isMainModule()) {
  process.exitCode = main();
}
