#!/usr/bin/env node
/**
 * Compare git patch-id for two commits.
 *
 * A verdict covers a patch. A rebase can move the SHA without changing the
 * patch. Exit 0 when the stable patch-ids match, 1 when they differ.
 * `--allow-noise` still exits 1 for a code change, and exits 0 when the only
 * files that differ between the two patches are tests, docs, or lint config.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const NOISE_PARTS = new Set([
  "test",
  "tests",
  "docs",
  "doc",
  "__snapshots__",
]);

export const NOISE_NAMES = new Set([
  ".editorconfig",
  ".prettierrc",
  ".prettierrc.json",
  "ruff.toml",
  "pyproject.toml",
  "eslint.config.js",
  "eslint.config.mjs",
]);

export function git(repo: string, ...args: string[]): string {
  const result = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw new Error(result.error.message);
  }
  if (result.status !== 0) {
    throw new Error((result.stderr ?? "").trim() || `git ${args.join(" ")} failed`);
  }
  return result.stdout ?? "";
}

export function patchId(repo: string, commit: string): string {
  const diff = spawnSync("git", ["-C", repo, "show", "--pretty=", "--binary", commit], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (diff.error) {
    throw new Error(diff.error.message);
  }
  if (diff.status !== 0) {
    const err = diff.stderr ? diff.stderr.toString("utf8").trim() : "";
    throw new Error(err || `git show ${commit} failed`);
  }
  const hashed = spawnSync("git", ["-C", repo, "patch-id", "--stable"], {
    input: diff.stdout,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (hashed.error) {
    throw new Error(hashed.error.message);
  }
  const stdoutText = hashed.stdout ? hashed.stdout.toString("utf8").trim() : "";
  if (hashed.status !== 0 || !stdoutText) {
    const err = hashed.stderr ? hashed.stderr.toString("utf8").trim() : "";
    throw new Error(err || `no patch-id for ${commit}`);
  }
  return stdoutText.split(/\s+/)[0];
}

export function names(repo: string, commit: string): Set<string> {
  const text = git(repo, "diff-tree", "--no-commit-id", "--name-only", "-r", commit);
  return new Set(text.split(/\r?\n/).filter((line) => line.length > 0));
}

export function noiseOnly(paths: Set<string>): boolean {
  if (paths.size === 0) {
    return true;
  }
  for (const filePath of paths) {
    const parts = filePath.split(/[/\\]+/).filter(Boolean);
    const name = parts.length > 0 ? parts[parts.length - 1] : filePath;
    const hasNoisePart = parts.some((part) => NOISE_PARTS.has(part));
    if (
      NOISE_NAMES.has(name) ||
      hasNoisePart ||
      name.startsWith("eslint") ||
      name.endsWith(".md")
    ) {
      continue;
    }
    return false;
  }
  return true;
}

interface ParsedCli {
  help: boolean;
  commitA?: string;
  commitB?: string;
  repo: string;
  allowNoise: boolean;
}

function parseCliArgs(argv: readonly string[]): ParsedCli {
  const parsed: ParsedCli = {
    help: false,
    repo: ".",
    allowNoise: false,
  };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--allow-noise") {
      parsed.allowNoise = true;
    } else if (arg === "--repo") {
      if (i + 1 >= argv.length) throw new Error("--repo requires a value");
      parsed.repo = argv[++i];
    } else if (arg.startsWith("--repo=")) {
      parsed.repo = arg.slice("--repo=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized argument: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length > 2) {
    throw new Error(`unrecognized arguments: ${positional.slice(2).join(" ")}`);
  }
  if (positional.length >= 1) parsed.commitA = positional[0];
  if (positional.length >= 2) parsed.commitB = positional[1];
  return parsed;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedCli;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(
      "Usage: node patch_id.ts COMMIT_A COMMIT_B [--repo PATH] [--allow-noise]\n",
    );
    return 0;
  }
  if (!args.commitA || !args.commitB) {
    process.stderr.write("the following arguments are required: commit_a, commit_b\n");
    return 2;
  }
  try {
    const left = patchId(args.repo, args.commitA);
    const right = patchId(args.repo, args.commitB);
    const same = left === right;
    const namesA = names(args.repo, args.commitA);
    const namesB = names(args.repo, args.commitB);
    const changed = new Set<string>();
    for (const p of namesA) {
      if (!namesB.has(p)) changed.add(p);
    }
    for (const p of namesB) {
      if (!namesA.has(p)) changed.add(p);
    }
    const sortedChanged = [...changed].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    process.stdout.write(`patch-id ${args.commitA} ${left}\n`);
    process.stdout.write(`patch-id ${args.commitB} ${right}\n`);
    if (same) {
      process.stdout.write("SAME\n");
      return 0;
    }
    if (args.allowNoise && noiseOnly(changed)) {
      process.stdout.write("NOISE\n");
      for (const p of sortedChanged) {
        process.stdout.write(`noise-file ${p}\n`);
      }
      return 0;
    }
    process.stdout.write("DIFFERENT\n");
    for (const p of sortedChanged) {
      process.stdout.write(`changed-file ${p}\n`);
    }
    return 1;
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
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
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainModule()) {
  process.exitCode = main();
}
