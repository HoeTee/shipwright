#!/usr/bin/env node
/**
 * Read-only git archaeology for shipwright-why.
 *
 * Wraps the searches in references/sources/code-archaeology.md. It does not
 * commit, checkout, or change the worktree.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REV = /^[A-Za-z0-9_./^{}~-]+$/;

export interface GitResult {
  returncode: number;
  stdout: string;
  stderr: string;
}

export class ArchaeologyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArchaeologyError";
  }
}

function resolveBestEffort(targetPath: string): string {
  const absPath = path.resolve(targetPath);
  try {
    return fs.realpathSync(absPath);
  } catch {
    return absPath;
  }
}

export function git(repo: string, args: readonly string[]): GitResult {
  const res = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    returncode: res.error ? 1 : (res.status ?? 1),
    stdout: typeof res.stdout === "string" ? res.stdout : "",
    stderr: typeof res.stderr === "string" ? res.stderr : "",
  };
}

export function requireRepo(repoPath: string): string {
  const repo = resolveBestEffort(repoPath);
  const probe = git(repo, ["rev-parse", "--is-inside-work-tree"]);
  if (probe.returncode !== 0 || probe.stdout.trim() !== "true") {
    throw new ArchaeologyError(`${repo} is not a git worktree`);
  }
  return repo;
}

export function rev(value: string): string {
  if (!REV.test(value)) {
    throw new ArchaeologyError(`refusing revision ${JSON.stringify(value)}`);
  }
  return value;
}

function emit(result: GitResult): number {
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  return result.returncode;
}

const HELP_TEXT = [
  "usage: code_archaeology.ts [-h] [--repo REPO]",
  "                           {follow,pickaxe,regex,blame,show,range,hints} ...",
  "",
  "Read-only git archaeology for shipwright-why.",
  "",
  "positional arguments:",
  "  {follow,pickaxe,regex,blame,show,range,hints}",
  "    follow              history through renames",
  "    pickaxe             commits that add or remove this exact text",
  "    regex               commits that touch lines matching a regex",
  "    blame               who wrote a line range",
  "    show                one commit's full diff",
  "    range               commits between two points affecting a path",
  "    hints               ADR names, nearby TODO markers, related tests",
  "",
  "options:",
  "  -h, --help            show this help message and exit",
  "  --repo REPO",
].join("\n");

type ParsedCommand =
  | { help: true }
  | { help: false; repo: string; command: "follow"; path: string }
  | { help: false; repo: string; command: "pickaxe"; text: string; path: string }
  | { help: false; repo: string; command: "regex"; pattern: string; path: string }
  | { help: false; repo: string; command: "blame"; start: number; end: number; path: string }
  | { help: false; repo: string; command: "show"; commit: string }
  | { help: false; repo: string; command: "range"; oldRev: string; newRev: string; path: string }
  | { help: false; repo: string; command: "hints"; symbol: string; path: string };

function parseIntArg(flag: string, raw: string): number {
  if (!/^[+-]?\d+$/.test(raw.trim())) {
    throw new Error(`argument ${flag}: invalid int value: ${JSON.stringify(raw)}`);
  }
  return Number.parseInt(raw, 10);
}

function parseSubcommandFlags(
  argv: readonly string[],
  valueFlags: ReadonlySet<string>,
): { help: boolean; flags: Record<string, string>; positionals: string[] } {
  const flags: Record<string, string> = {};
  const positionals: string[] = [];
  let i = 0;
  let afterDoubleDash = false;
  while (i < argv.length) {
    const arg = argv[i];
    if (!afterDoubleDash && arg === "--") {
      afterDoubleDash = true;
      i += 1;
      continue;
    }
    if (!afterDoubleDash && (arg === "-h" || arg === "--help")) {
      return { help: true, flags, positionals };
    }
    if (!afterDoubleDash && arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const flag = eq >= 0 ? arg.slice(0, eq) : arg;
      if (!valueFlags.has(flag)) {
        throw new Error(`unrecognized arguments: ${arg}`);
      }
      if (eq >= 0) {
        flags[flag] = arg.slice(eq + 1);
        i += 1;
      } else {
        if (i + 1 >= argv.length) {
          throw new Error(`argument ${flag}: expected one argument`);
        }
        flags[flag] = argv[i + 1];
        i += 2;
      }
      continue;
    }
    positionals.push(arg);
    i += 1;
  }
  return { help: false, flags, positionals };
}

function requireOnePositional(positionals: readonly string[], name: string): string {
  if (positionals.length === 0) {
    throw new Error(`the following arguments are required: ${name}`);
  }
  if (positionals.length > 1) {
    throw new Error(`unrecognized arguments: ${positionals.slice(1).join(" ")}`);
  }
  return positionals[0];
}

function parseCliArgs(argv: readonly string[]): ParsedCommand {
  let repo = ".";
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      return { help: true };
    }
    if (arg === "--repo") {
      if (i + 1 >= argv.length) {
        throw new Error("argument --repo: expected one argument");
      }
      repo = argv[i + 1];
      i += 2;
      continue;
    }
    if (arg.startsWith("--repo=")) {
      repo = arg.slice("--repo=".length);
      i += 1;
      continue;
    }
    break;
  }
  if (i >= argv.length) {
    throw new Error("the following arguments are required: command");
  }
  const command = argv[i];
  const rest = argv.slice(i + 1);

  if (command === "follow") {
    const parsed = parseSubcommandFlags(rest, new Set());
    if (parsed.help) return { help: true };
    return { help: false, repo, command, path: requireOnePositional(parsed.positionals, "path") };
  }
  if (command === "pickaxe") {
    const parsed = parseSubcommandFlags(rest, new Set(["--text"]));
    if (parsed.help) return { help: true };
    if (parsed.flags["--text"] === undefined) {
      throw new Error("the following arguments are required: --text");
    }
    return {
      help: false,
      repo,
      command,
      text: parsed.flags["--text"],
      path: requireOnePositional(parsed.positionals, "path"),
    };
  }
  if (command === "regex") {
    const parsed = parseSubcommandFlags(rest, new Set(["--pattern"]));
    if (parsed.help) return { help: true };
    if (parsed.flags["--pattern"] === undefined) {
      throw new Error("the following arguments are required: --pattern");
    }
    return {
      help: false,
      repo,
      command,
      pattern: parsed.flags["--pattern"],
      path: requireOnePositional(parsed.positionals, "path"),
    };
  }
  if (command === "blame") {
    const parsed = parseSubcommandFlags(rest, new Set(["--start", "--end"]));
    if (parsed.help) return { help: true };
    const missing: string[] = [];
    if (parsed.flags["--start"] === undefined) missing.push("--start");
    if (parsed.flags["--end"] === undefined) missing.push("--end");
    if (missing.length > 0) {
      throw new Error(`the following arguments are required: ${missing.join(", ")}`);
    }
    return {
      help: false,
      repo,
      command,
      start: parseIntArg("--start", parsed.flags["--start"]),
      end: parseIntArg("--end", parsed.flags["--end"]),
      path: requireOnePositional(parsed.positionals, "path"),
    };
  }
  if (command === "show") {
    const parsed = parseSubcommandFlags(rest, new Set());
    if (parsed.help) return { help: true };
    return {
      help: false,
      repo,
      command,
      commit: requireOnePositional(parsed.positionals, "commit"),
    };
  }
  if (command === "range") {
    const parsed = parseSubcommandFlags(rest, new Set(["--old", "--new"]));
    if (parsed.help) return { help: true };
    const missing: string[] = [];
    if (parsed.flags["--old"] === undefined) missing.push("--old");
    if (parsed.flags["--new"] === undefined) missing.push("--new");
    if (missing.length > 0) {
      throw new Error(`the following arguments are required: ${missing.join(", ")}`);
    }
    return {
      help: false,
      repo,
      command,
      oldRev: parsed.flags["--old"],
      newRev: parsed.flags["--new"],
      path: requireOnePositional(parsed.positionals, "path"),
    };
  }
  if (command === "hints") {
    const parsed = parseSubcommandFlags(rest, new Set(["--symbol"]));
    if (parsed.help) return { help: true };
    if (parsed.positionals.length > 1) {
      throw new Error(`unrecognized arguments: ${parsed.positionals.slice(1).join(" ")}`);
    }
    return {
      help: false,
      repo,
      command,
      symbol: parsed.flags["--symbol"] ?? "",
      path: parsed.positionals[0] ?? "",
    };
  }
  throw new Error(`unknown command ${command}`);
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedCommand;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`code_archaeology.ts: error: ${message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }

  try {
    const repo = requireRepo(args.repo);
    if (args.command === "follow") {
      return emit(git(repo, ["log", "--follow", "--oneline", "--", args.path]));
    }
    if (args.command === "pickaxe") {
      return emit(git(repo, ["log", "-S", args.text, "--oneline", "--", args.path]));
    }
    if (args.command === "regex") {
      return emit(git(repo, ["log", "-G", args.pattern, "--oneline", "--", args.path]));
    }
    if (args.command === "blame") {
      if (args.start < 1 || args.end < args.start) {
        throw new ArchaeologyError("blame range must be a positive start..end");
      }
      return emit(git(repo, ["blame", "-L", `${args.start},${args.end}`, "--", args.path]));
    }
    if (args.command === "show") {
      return emit(git(repo, ["show", "--stat", "--format=fuller", rev(args.commit)]));
    }
    if (args.command === "range") {
      return emit(
        git(repo, ["log", "--oneline", `${rev(args.oldRev)}..${rev(args.newRev)}`, "--", args.path]),
      );
    }
    if (args.command === "hints") {
      const chunks: GitResult[] = [
        git(repo, ["grep", "-l", "-i", "-e", "architecture.decision", "--", "*.md"]),
      ];
      if (args.path) {
        chunks.push(
          git(repo, ["grep", "-n", "-E", "(TODO|FIXME|HACK|XXX|NOTE)", "--", args.path]),
        );
      }
      if (args.symbol) {
        chunks.push(git(repo, ["grep", "-l", "-e", args.symbol, "--", "*test*"]));
      }
      let code = 0;
      for (const chunk of chunks) {
        process.stdout.write(chunk.stdout);
        if (chunk.returncode !== 0 && chunk.returncode !== 1) {
          process.stderr.write(chunk.stderr);
          code = chunk.returncode;
        }
      }
      return code;
    }
    throw new ArchaeologyError(`unknown command`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    return 1;
  }
}

function isMain(metaUrl: string): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  const normalize = (p: string): string => {
    const resolved = resolveBestEffort(p);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return normalize(argv1) === normalize(selfPath);
}

if (isMain(import.meta.url)) {
  process.exit(main());
}
