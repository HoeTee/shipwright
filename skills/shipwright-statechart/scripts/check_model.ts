#!/usr/bin/env node
/**
 * Run the Shipwright statechart engine and record its model and candidate inputs.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CHUNK_SIZE = 1024 * 1024;

function isFile(target: string): boolean {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

function resolveExisting(target: string): string {
  return fs.realpathSync(target);
}

function resolveMaybeMissing(target: string): string {
  const abs = path.resolve(target);
  const trailing: string[] = [];
  let cursor = abs;
  while (true) {
    try {
      const real = fs.realpathSync(cursor);
      return trailing.length === 0
        ? real
        : path.join(real, ...trailing.reverse());
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return abs;
      }
      trailing.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

function isRelativeTo(target: string, base: string): boolean {
  const rel = path.relative(base, target);
  return (
    rel !== ".." &&
    !rel.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(rel)
  );
}

function withSuffix(filePath: string, suffix: string): string {
  const parsed = path.parse(filePath);
  return path.join(parsed.dir, `${parsed.name}${suffix}`);
}

export function fileHash(filePath: string): string {
  const stat = fs.lstatSync(filePath);
  if (stat.isSymbolicLink()) {
    return createHash("sha256")
      .update(Buffer.from(fs.readlinkSync(filePath), "utf8"))
      .digest("hex");
  }
  const digest = createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  const buffer = Buffer.allocUnsafe(CHUNK_SIZE);
  try {
    while (true) {
      const bytesRead = fs.readSync(fd, buffer, 0, CHUNK_SIZE, null);
      if (bytesRead === 0) break;
      digest.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return digest.digest("hex");
}

export function git(worktree: string, ...args: string[]): Buffer {
  const result = spawnSync("git", ["-C", worktree, ...args], {
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    const stderr = result.stderr ? result.stderr.toString("utf8").trim() : "";
    throw new Error(
      stderr || `git ${args.join(" ")} exited with status ${result.status}`,
    );
  }
  return result.stdout ?? Buffer.alloc(0);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(", ")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const entries = keys.map(
      (key) => `${JSON.stringify(key)}: ${canonicalJson(record[key])}`,
    );
    return `{${entries.join(", ")}}`;
  }
  return JSON.stringify(value);
}

export interface CandidateFingerprint {
  worktree: string;
  head: string;
  changes_sha256: string;
}

export function candidate(worktree: string): CandidateFingerprint {
  const head = git(worktree, "rev-parse", "HEAD").toString("ascii").trim();
  const diff = [
    "diff",
    "--binary",
    "--no-ext-diff",
    "--no-textconv",
    "--ignore-submodules=none",
  ];
  const untracked = git(
    worktree,
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  );
  const fileHashes: Record<string, string> = {};
  let start = 0;
  for (let i = 0; i <= untracked.length; i += 1) {
    if (i === untracked.length || untracked[i] === 0) {
      if (i > start) {
        const name = untracked.subarray(start, i).toString("utf8");
        fileHashes[name] = fileHash(path.join(worktree, name));
      }
      start = i + 1;
    }
  }
  const tracked = {
    index: createHash("sha256")
      .update(git(worktree, ...diff, "--cached", "HEAD", "--"))
      .digest("hex"),
    worktree: createHash("sha256")
      .update(git(worktree, ...diff, "--"))
      .digest("hex"),
  };
  const contents = Buffer.from(canonicalJson([tracked, fileHashes]), "utf8");
  return {
    worktree,
    head,
    changes_sha256: createHash("sha256").update(contents).digest("hex"),
  };
}

export interface CheckModelArgs {
  spec: string;
  worktree: string;
  scope: string;
  out: string;
  config?: string;
  view?: string;
  input: string[];
}

export function run(args: CheckModelArgs): number {
  const topLevel = git(args.worktree, "rev-parse", "--show-toplevel")
    .toString("utf8")
    .replace(/[\r\n]+$/, "");
  const worktree = resolveExisting(topLevel);
  const out = resolveMaybeMissing(args.out);
  if (isRelativeTo(out, worktree) || fs.existsSync(out)) {
    throw new Error(
      "Use a new evidence directory outside the target worktree.",
    );
  }

  const spec = resolveExisting(args.spec);
  const config = resolveExisting(args.config ?? withSuffix(spec, ".cfg"));
  const view = args.view ? resolveExisting(args.view) : null;
  const rawInputs = [spec, config, ...args.input];
  if (view) {
    rawInputs.push(view);
  }
  const uniqueInputs = Array.from(
    new Set(rawInputs.map((item) => resolveExisting(item))),
  ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const source: Record<string, string> = {};
  for (const inputPath of uniqueInputs) {
    source[inputPath] = fileHash(inputPath);
  }
  const before = candidate(worktree);

  const engine = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "shipwright-prove-create",
    "scripts",
    "statechart",
    "statechart.ts",
  );
  const engineArgs = [
    "--disable-warning=ExperimentalWarning",
    engine,
    spec,
    "--config",
    config,
    "--out",
    out,
  ];
  if (view) {
    engineArgs.push("--view", view);
  }
  const command = ["node", ...engineArgs];
  const version = process.version;
  const result = spawnSync(process.execPath, engineArgs, {
    cwd: worktree,
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  const exitCode = result.status;
  if (exitCode !== 0 && exitCode !== 1) {
    return exitCode !== null && exitCode > 0 ? exitCode : 2;
  }

  const after = candidate(worktree);
  const candidateChanged =
    before.worktree !== after.worktree ||
    before.head !== after.head ||
    before.changes_sha256 !== after.changes_sha256;
  const inputChanged = Object.entries(source).some(
    ([inputPath, digest]) => fileHash(inputPath) !== digest,
  );
  if (candidateChanged || inputChanged) {
    throw new Error(
      "Candidate or model input changed. The engine artifacts are unbound; rerun on a stable candidate.",
    );
  }
  if (
    !isFile(path.join(out, "report.md")) ||
    !isFile(path.join(out, "tlc.out"))
  ) {
    throw new Error(
      "The engine did not produce the expected report and TLC log.",
    );
  }

  const artifacts: Record<string, string> = {};
  const entries = fs
    .readdirSync(out)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const entry of entries) {
    const full = path.join(out, entry);
    if (isFile(full)) {
      artifacts[entry] = fileHash(full);
    }
  }

  const receipt = {
    candidate: before,
    scope: args.scope,
    inputs: source,
    model: spec,
    command,
    node: version,
    result: exitCode === 1 ? "counterexample" : "model check completed",
    exit_code: exitCode,
    artifacts,
  };
  const fd = fs.openSync(path.join(out, "candidate.json"), "wx");
  try {
    fs.writeFileSync(fd, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
  } finally {
    fs.closeSync(fd);
  }
  return exitCode;
}

interface ParsedCli {
  help: boolean;
  args?: CheckModelArgs;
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

export function parseArgs(argv: readonly string[]): ParsedCli {
  let help = false;
  let spec: string | undefined;
  let worktree: string | undefined;
  let scope: string | undefined;
  let out: string | undefined;
  let config: string | undefined;
  let view: string | undefined;
  const input: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--worktree" || arg.startsWith("--worktree=")) {
      const [val, next] = takeValue(argv, i, "--worktree");
      i = next;
      worktree = val;
    } else if (arg === "--scope" || arg.startsWith("--scope=")) {
      const [val, next] = takeValue(argv, i, "--scope");
      i = next;
      scope = val;
    } else if (arg === "--out" || arg.startsWith("--out=")) {
      const [val, next] = takeValue(argv, i, "--out");
      i = next;
      out = val;
    } else if (arg === "--config" || arg.startsWith("--config=")) {
      const [val, next] = takeValue(argv, i, "--config");
      i = next;
      config = val;
    } else if (arg === "--view" || arg.startsWith("--view=")) {
      const [val, next] = takeValue(argv, i, "--view");
      i = next;
      view = val;
    } else if (arg === "--input" || arg.startsWith("--input=")) {
      const [val, next] = takeValue(argv, i, "--input");
      i = next;
      input.push(val);
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized argument: ${arg}`);
    } else if (spec === undefined) {
      spec = arg;
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }

  if (help) {
    return { help: true };
  }

  const missing: string[] = [];
  if (spec === undefined) missing.push("spec");
  if (worktree === undefined) missing.push("--worktree");
  if (scope === undefined) missing.push("--scope");
  if (out === undefined) missing.push("--out");
  if (missing.length > 0) {
    throw new Error(
      `the following arguments are required: ${missing.join(", ")}`,
    );
  }

  return {
    help: false,
    args: {
      spec: spec!,
      worktree: worktree!,
      scope: scope!,
      out: out!,
      config,
      view,
      input,
    },
  };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let parsed: ParsedCli;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    return 2;
  }
  if (parsed.help) {
    process.stdout.write(
      "Usage: node check_model.ts --worktree <path> --scope <text> --out <dir> [--config <file>] [--view <file>] [--input <file>]... <spec>\n\n" +
        "Run the Shipwright statechart engine and record its model and candidate inputs.\n",
    );
    return 0;
  }
  try {
    return run(parsed.args!);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`statechart: ${message}\n`);
    return 2;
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
