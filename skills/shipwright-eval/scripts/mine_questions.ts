#!/usr/bin/env node
/**
 * Mine an eval question bank from a git repository.
 *
 * The list is shown to a person once. This script does not rewrite subjects
 * into a user's voice and does not drop commits on its own.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MUTATIONS = [
  "reversed-comparison",
  "dropped-if",
  "off-by-one",
] as const;

export type MutationKind = (typeof MUTATIONS)[number];

const SENSITIVE = /password|secret|token|api[_-]?key/i;
const REVERT = /reverts commit ([0-9a-f]{7,40})/i;
const NON_SOURCE_SUFFIXES = [".md", ".txt", ".rst", ".png", ".svg", ".lock"];

export interface EvalTask {
  start_from: string;
  reference: string;
  hidden_tests: string[];
  raw_subject: string;
  possible_sensitive: boolean;
  kind: "bugfix" | "feature" | "refactor" | "review-bad" | "review-clean";
  confidence: "high" | "prune";
  reason?: string;
  ci?: string;
}

export interface TestStrengthReport {
  "reversed-comparison": "caught" | "missed" | "no-site";
  "dropped-if": "caught" | "missed" | "no-site";
  "off-by-one": "caught" | "missed" | "no-site";
  caught_rate: number | null;
}

export function git(repo: string, ...args: string[]): string {
  const result = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed (exit ${result.status}): ${result.stderr}`);
  }
  return result.stdout;
}

export function is_test_path(filePath: string): boolean {
  const name = filePath.replace(/\\/g, "/").toLowerCase();
  const slashIdx = name.lastIndexOf("/");
  const base = slashIdx === -1 ? name : name.slice(slashIdx + 1);
  return (
    `/${name}`.includes("/tests/") ||
    `/${name}`.includes("/test/") ||
    name.startsWith("tests/") ||
    name.startsWith("test/") ||
    base.startsWith("test_") ||
    base.endsWith("_test.py") ||
    base.includes(".test.") ||
    base.includes(".spec.")
  );
}

export function is_source_path(filePath: string): boolean {
  if (is_test_path(filePath)) {
    return false;
  }
  const name = filePath.replace(/\\/g, "/").toLowerCase();
  for (const suffix of NON_SOURCE_SUFFIXES) {
    if (name.endsWith(suffix)) {
      return false;
    }
  }
  return true;
}

function subjectKind(subject: string): "bugfix" | "refactor" | "feature" | null {
  const text = subject.trim().toLowerCase();
  if (text.startsWith("fix") || text.startsWith("bug")) {
    return "bugfix";
  }
  if (
    text.includes("refactor") ||
    text.includes("rename") ||
    text.includes("extract") ||
    text.includes("restructure")
  ) {
    return "refactor";
  }
  if (text.startsWith("feat") || text.startsWith("feature") || text.startsWith("add ")) {
    return "feature";
  }
  return null;
}

function changedFiles(repo: string, sha: string): string[] {
  const out = git(repo, "show", "--name-only", "--pretty=format:", sha);
  return out.split(/\r?\n/).filter((line) => line.trim().length > 0);
}

interface CommitInfo {
  sha: string;
  subject: string;
  body: string;
}

function getCommits(repo: string, limit: number): CommitInfo[] {
  const raw = git(repo, "log", "--no-merges", `-${limit}`, "--pretty=%H%x1f%s%x1f%b%x1e").replace(
    /\r\n/g,
    "\n",
  );
  const commits: CommitInfo[] = [];
  for (const rawRecord of raw.split("\x1e")) {
    const record = rawRecord.replace(/^\n+|\n+$/g, "");
    if (!record.trim()) {
      continue;
    }
    const first = record.indexOf("\x1f");
    const second = first === -1 ? -1 : record.indexOf("\x1f", first + 1);
    const sha = first === -1 ? record : record.slice(0, first);
    const subject =
      first === -1 ? "" : second === -1 ? record.slice(first + 1) : record.slice(first + 1, second);
    const body = second === -1 ? "" : record.slice(second + 1);
    commits.push({ sha: sha.trim(), subject: subject.trim(), body });
  }
  return commits;
}

export function* mine_bugfix_tasks(repo: string, limit = 300): Generator<EvalTask> {
  for (const task of mine_tasks(repo, limit)) {
    if (task.kind === "bugfix") {
      yield task;
    }
  }
}

export function mine_tasks(repo: string, limit = 300): EvalTask[] {
  const commits = getCommits(repo, limit);
  // git log is newest first. "Later" means a smaller index.
  const filesOf = commits.map((commit) => changedFiles(repo, commit.sha));
  const laterPaths = new Set<string>();
  const tasks: EvalTask[] = [];
  const reverted: Record<string, string> = {};

  for (const commit of commits) {
    const match = REVERT.exec(commit.body);
    if (match) {
      reverted[match[1]] = commit.sha;
    }
  }

  const revertedPrefixes = Object.keys(reverted);

  for (let index = 0; index < commits.length; index++) {
    const commit = commits[index];
    const files = filesOf[index];
    // Paths touched by newer commits (already recorded) make this one stale.
    const untouched = !files.some((filePath) => laterPaths.has(filePath));
    for (const filePath of files) {
      laterPaths.add(filePath);
    }
    const tests = files.filter((filePath) => is_test_path(filePath));
    const sources = files.filter((filePath) => is_source_path(filePath));
    const label = subjectKind(commit.subject);
    const sensitive = SENSITIVE.test(commit.subject) || SENSITIVE.test(commit.body);
    const base = {
      start_from: `${commit.sha}^`,
      reference: commit.sha,
      hidden_tests: tests,
      raw_subject: commit.subject,
      possible_sensitive: sensitive,
    };

    const full = commit.sha;
    const subjectLower = commit.subject.toLowerCase();
    const isRevertCommit = subjectLower.startsWith("revert") || REVERT.test(commit.body);
    const isReverted = revertedPrefixes.some(
      (prefix) => full.startsWith(prefix) || prefix.startsWith(full),
    );

    if (isReverted) {
      tasks.push({
        ...base,
        kind: "review-bad",
        reason: "reverted",
        confidence: "high",
      });
    }
    if (isRevertCommit) {
      continue;
    }

    if (label === "bugfix" && tests.length > 0) {
      tasks.push({ ...base, kind: "bugfix", confidence: "high" });
    } else if (label === "feature" && tests.length > 0 && sources.length > 0) {
      tasks.push({ ...base, kind: "feature", confidence: "high" });
    } else if (tests.length > 0 && sources.length > 0 && label === null) {
      tasks.push({ ...base, kind: "feature", confidence: "prune" });
    } else if (
      sources.length > 0 &&
      tests.length === 0 &&
      (label === "refactor" || label === null)
    ) {
      tasks.push({
        ...base,
        kind: "refactor",
        confidence: label === "refactor" ? "high" : "prune",
      });
    }

    if (
      untouched &&
      files.length > 0 &&
      !(label === "bugfix" && tests.length > 0) &&
      !isReverted
    ) {
      tasks.push({
        ...base,
        kind: "review-clean",
        ci: "unknown",
        confidence: "prune",
      });
    }
  }

  return tasks;
}

export function inject_bug(source: string, kind: string): string | null {
  if (kind === "reversed-comparison") {
    const pairs: Array<[string, string]> = [
      [" == ", " != "],
      [" < ", " > "],
      [" > ", " < "],
    ];
    for (const [oldStr, newStr] of pairs) {
      if (source.includes(oldStr)) {
        return source.replace(oldStr, () => newStr);
      }
    }
    return null;
  }
  if (kind === "dropped-if") {
    const pyMatch = /^([ \t]*)if .+:[ \t]*(\r?)$/m.exec(source);
    if (pyMatch) {
      const replacement = `${pyMatch[1]}if True:${pyMatch[2]}`;
      return source.replace(pyMatch[0], () => replacement);
    }
    const jsMatch = /^([ \t]*)if\s*\(.+\)\s*\{[ \t]*(\r?)$/m.exec(source);
    if (jsMatch) {
      const replacement = `${jsMatch[1]}if (true) {${jsMatch[2]}`;
      return source.replace(jsMatch[0], () => replacement);
    }
    return null;
  }
  if (kind === "off-by-one") {
    const pairs: Array<[string, string]> = [
      [" - 1", " - 2"],
      [" + 1", " + 2"],
      [" > ", " >= "],
      [" < ", " <= "],
    ];
    for (const [oldStr, newStr] of pairs) {
      if (source.includes(oldStr)) {
        return source.replace(oldStr, () => newStr);
      }
    }
    return null;
  }
  throw new RangeError(kind);
}

export function test_strength(
  source: string,
  caught: (mutatedSource: string) => boolean,
): TestStrengthReport {
  const results: Record<string, "caught" | "missed" | "no-site"> = {};
  for (const kind of MUTATIONS) {
    const mutated = inject_bug(source, kind);
    if (mutated === null) {
      results[kind] = "no-site";
    } else {
      results[kind] = caught(mutated) ? "caught" : "missed";
    }
  }
  const scored = Object.values(results).filter((item) => item !== "no-site");
  const caughtCount = scored.filter((item) => item === "caught").length;
  return {
    "reversed-comparison": results["reversed-comparison"],
    "dropped-if": results["dropped-if"],
    "off-by-one": results["off-by-one"],
    caught_rate: scored.length > 0 ? caughtCount / scored.length : null,
  };
}

export function render_bank_markdown(tasks: readonly EvalTask[]): string {
  const lines: string[] = [
    "# Question bank candidates",
    "",
    "Read each one once. Drop sensitive, stale, or too-easy questions, then freeze the rest into bank.json. Do not use review-clean until CI is confirmed.",
    "",
  ];
  tasks.forEach((task, idx) => {
    const confidence = task.confidence ?? "high";
    lines.push(
      `${idx + 1}. \`${task.kind}\` ${task.raw_subject} (\`${task.reference.slice(0, 7)}\`, ${confidence})`,
    );
    if (task.possible_sensitive) {
      lines.push("   - possible_sensitive: leave this out unless you explicitly keep it");
    }
    if (task.ci === "unknown") {
      lines.push("   - ci: unknown until a green run is confirmed");
    }
  });
  lines.push("");
  return lines.join("\n");
}

export function write_bank(
  repo: string,
  dest: string,
  limit = 300,
): { tasks: EvalTask[] } {
  const tasks = mine_tasks(repo, limit);
  fs.mkdirSync(dest, { recursive: true });
  const payload = { tasks };
  fs.writeFileSync(
    path.join(dest, "candidates.json"),
    `${JSON.stringify(payload, null, 2)}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(dest, "candidates.md"),
    render_bank_markdown(tasks),
    "utf8",
  );
  return payload;
}

interface ParsedArgs {
  repo: string;
  limit: number;
  dest: string;
  help: boolean;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  let repo: string | null = null;
  let limit = 300;
  let dest: string | null = null;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--limit") {
      if (i + 1 >= argv.length) throw new Error("--limit requires an integer");
      limit = Number.parseInt(argv[++i], 10);
      if (!Number.isFinite(limit) || limit <= 0) {
        throw new Error("--limit must be a positive integer");
      }
    } else if (arg.startsWith("--limit=")) {
      limit = Number.parseInt(arg.slice("--limit=".length), 10);
      if (!Number.isFinite(limit) || limit <= 0) {
        throw new Error("--limit must be a positive integer");
      }
    } else if (arg === "--dest") {
      if (i + 1 >= argv.length) throw new Error("--dest requires a path");
      dest = argv[++i];
    } else if (arg.startsWith("--dest=")) {
      dest = arg.slice("--dest=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized argument: ${arg}`);
    } else if (repo === null) {
      repo = arg;
    } else {
      throw new Error(`unexpected positional argument: ${arg}`);
    }
  }

  if (help) {
    return { repo: "", limit, dest: "", help: true };
  }
  if (!repo) {
    throw new Error("missing required positional argument: <repo>");
  }
  if (!dest) {
    throw new Error("missing required argument: --dest");
  }
  return { repo, limit, dest, help: false };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(
      "Usage: node skills/shipwright-eval/scripts/mine_questions.ts <repo> --dest <dir> [--limit <n>]\n\n" +
        "Mine eval tasks from git history.\n",
    );
    return 0;
  }
  write_bank(args.repo, args.dest, args.limit);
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
    process.exitCode = 2;
  }
}
