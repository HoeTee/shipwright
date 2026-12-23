#!/usr/bin/env node
/**
 * Export one revision into a fresh directory with no .git history.
 *
 * Hidden tests and plans/ are removed so a candidate cannot read the answer
 * or the commit messages that would leak it.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export class FileExistsError extends Error {
  code = "EEXIST";

  constructor(target: string) {
    super(`File exists: ${target}`);
    this.name = "FileExistsError";
  }
}

export function export_workspace(
  repo: string,
  rev: string,
  dest: string,
  drop: readonly string[] = [],
): string {
  if (fs.existsSync(dest)) {
    throw new FileExistsError(dest);
  }
  fs.mkdirSync(path.dirname(path.resolve(dest)), { recursive: true });

  const archive = spawnSync("git", ["-C", repo, "archive", rev], {
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
  if (archive.error) {
    throw archive.error;
  }
  if (archive.status !== 0) {
    const stderr = archive.stderr ? archive.stderr.toString("utf8") : "";
    throw new Error(`git archive failed (exit ${archive.status}): ${stderr}`);
  }

  fs.mkdirSync(dest);
  const extract = spawnSync("tar", ["-x", "-C", dest], {
    input: archive.stdout,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (extract.error) {
    throw extract.error;
  }
  if (extract.status !== 0) {
    const stderr = extract.stderr ? extract.stderr.toString("utf8") : "";
    throw new Error(`tar extract failed (exit ${extract.status}): ${stderr}`);
  }

  for (const rel of drop) {
    const target = path.join(dest, rel);
    if (!fs.existsSync(target)) {
      continue;
    }
    const stat = fs.lstatSync(target);
    if (stat.isDirectory()) {
      fs.rmSync(target, { recursive: true, force: true });
    } else if (stat.isFile() || stat.isSymbolicLink()) {
      fs.unlinkSync(target);
    }
  }

  const plans = path.join(dest, "plans");
  if (fs.existsSync(plans)) {
    fs.rmSync(plans, { recursive: true, force: true });
  }
  if (fs.existsSync(path.join(dest, ".git"))) {
    throw new Error("export leaked .git");
  }
  return dest;
}

interface ParsedArgs {
  repo: string;
  rev: string;
  dest: string;
  drop: string[];
  help: boolean;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const drop: string[] = [];
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--drop") {
      if (i + 1 >= argv.length) {
        throw new Error("--drop requires a path");
      }
      drop.push(argv[++i]);
    } else if (arg.startsWith("--drop=")) {
      drop.push(arg.slice("--drop=".length));
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized argument: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  if (help) {
    return { repo: "", rev: "", dest: "", drop, help: true };
  }
  if (positionals.length !== 3) {
    throw new Error("expected 3 positional arguments: <repo> <rev> <dest>");
  }
  return {
    repo: positionals[0],
    rev: positionals[1],
    dest: positionals[2],
    drop,
    help: false,
  };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(
      "Usage: node skills/shipwright-eval/scripts/export_workspace.ts <repo> <rev> <dest> [--drop <path>]...\n\n" +
        "Export a git revision without .git.\n",
    );
    return 0;
  }
  export_workspace(args.repo, args.rev, args.dest, args.drop);
  return 0;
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
  try {
    process.exitCode = main();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
