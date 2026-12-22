#!/usr/bin/env node
/**
 * Collect shortcut: and ponytail: comments into a debt ledger.
 *
 * Read-only. Uses git grep --no-index --exclude-standard so .gitignore applies
 * and untracked files are still visible.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_PATTERN = "(#|//|/\\*) ?(shortcut|ponytail):";

export interface ShortcutHit {
  path: string;
  line: number;
  text: string;
  comment: string;
  owner?: string;
}

export function gitGrep(repo: string, pattern: string): string[] {
  const result = spawnSync(
    "git",
    ["-C", repo, "grep", "--no-index", "--exclude-standard", "-nE", pattern],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.error) {
    throw new Error(result.error.message);
  }
  if (result.status !== 0 && result.status !== 1) {
    const message = (result.stderr ?? "").trim() || `git grep failed (${result.status})`;
    throw new Error(message);
  }
  return (result.stdout ?? "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
}

export function parseHit(line: string, pattern: RegExp): ShortcutHit | null {
  const match = /^(.*):(\d+):(.*)$/.exec(line);
  if (!match) {
    return null;
  }
  const filePath = match[1];
  const lineno = Number.parseInt(match[2], 10);
  const text = match[3];
  const found = pattern.exec(text);
  if (!found || found.index === undefined) {
    return null;
  }
  const comment = text
    .slice(found.index + found[0].length)
    .trim()
    .replace(/[*/]+$/, "")
    .trim();
  return {
    path: filePath,
    line: lineno,
    text: text.trim(),
    comment,
  };
}

export function splitCeiling(comment: string): [string, string | null] {
  const idx = comment.indexOf(",");
  if (idx === -1) {
    return [comment.trim(), null];
  }
  const ceiling = comment.slice(0, idx).trim();
  const upgrade = comment.slice(idx + 1).trim();
  return [ceiling, upgrade || null];
}

export function blame(repo: string, filePath: string, line: number): string {
  const result = spawnSync(
    "git",
    ["-C", repo, "blame", "-L", `${line},${line}`, "--porcelain", "--", filePath],
    { encoding: "utf8" },
  );
  if (result.error || result.status !== 0) {
    return "unknown";
  }
  for (const row of (result.stdout ?? "").split(/\r?\n/)) {
    if (row.startsWith("author ")) {
      return row.slice("author ".length);
    }
  }
  return "unknown";
}

export function collect(
  repo: string,
  pattern: string,
  options: { withBlame: boolean },
): ShortcutHit[] {
  const compiled = new RegExp(pattern);
  const rows: ShortcutHit[] = [];
  for (const line of gitGrep(repo, pattern)) {
    const hit = parseHit(line, compiled);
    if (hit === null) continue;
    if (options.withBlame) {
      hit.owner = blame(repo, hit.path, hit.line);
    }
    rows.push(hit);
  }
  return rows;
}

export function render(rows: readonly ShortcutHit[]): string {
  if (rows.length === 0) {
    return "No shortcut debt. Clean ledger.";
  }
  const grouped = new Map<string, ShortcutHit[]>();
  for (const row of rows) {
    const list = grouped.get(row.path);
    if (list) {
      list.push(row);
    } else {
      grouped.set(row.path, [row]);
    }
  }
  const lines: string[] = [];
  let noTrigger = 0;
  const sortedPaths = [...grouped.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const filePath of sortedPaths) {
    for (const row of grouped.get(filePath)!) {
      const [ceiling, upgrade] = splitCeiling(row.comment);
      let upgradeText: string;
      let tag: string;
      if (upgrade === null) {
        noTrigger += 1;
        upgradeText = "(none)";
        tag = " no-trigger";
      } else {
        upgradeText = upgrade;
        tag = "";
      }
      const owner = row.owner ? ` owner: ${row.owner}.` : "";
      lines.push(
        `${filePath}:${row.line}, ${row.text}. ceiling: ${ceiling}. upgrade: ${upgradeText}.${owner}${tag}`,
      );
    }
  }
  lines.push(`${rows.length} markers, ${noTrigger} with no trigger.`);
  return lines.join("\n");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function selfTest(): number {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-shortcuts-self-test-"));
  try {
    const init = spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    fs.writeFileSync(path.join(root, ".gitignore"), "secret.py\n", "utf8");
    fs.writeFileSync(
      path.join(root, "app.py"),
      [
        "def run():",
        "    # shortcut: one process, add a lock when two writers share the file",
        "    pass",
        "    # ponytail: in-memory list",
        "    # this prose mentions shortcut: but is not a marker",
      ].join("\n") + "\n",
      "utf8",
    );
    fs.writeFileSync(path.join(root, "secret.py"), "# shortcut: ignored, never\n", "utf8");
    const add = spawnSync("git", ["add", "app.py", ".gitignore"], {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(add.status, 0, add.stderr);
    const text = render(collect(root, DEFAULT_PATTERN, { withBlame: false }));
    assert.ok(!text.includes("secret.py"), text);
    assert.ok(text.includes("app.py:2") && text.includes("one process"), text);
    assert.ok(text.includes("app.py:4") && text.includes("no-trigger"), text);
    assert.ok(!text.includes("prose mentions"), text);
    assert.ok(text.endsWith("2 markers, 1 with no trigger."), text);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  const [ceiling, upgrade] = splitCeiling("one process, add a lock");
  assert.equal(ceiling, "one process");
  assert.equal(upgrade, "add a lock");
  process.stdout.write("scan_shortcuts self-test ok\n");
  return 0;
}

interface ParsedCli {
  help: boolean;
  repo: string;
  marker?: string;
  prefix: string[];
  blame: boolean;
  selfTest: boolean;
}

function parseCliArgs(argv: readonly string[]): ParsedCli {
  const parsed: ParsedCli = {
    help: false,
    repo: ".",
    prefix: [],
    blame: false,
    selfTest: false,
  };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--blame") {
      parsed.blame = true;
    } else if (arg === "--self-test") {
      parsed.selfTest = true;
    } else if (arg === "--marker") {
      if (i + 1 >= argv.length) throw new Error("--marker requires a value");
      parsed.marker = argv[++i];
    } else if (arg.startsWith("--marker=")) {
      parsed.marker = arg.slice("--marker=".length);
    } else if (arg === "--prefix") {
      if (i + 1 >= argv.length) throw new Error("--prefix requires a value");
      parsed.prefix.push(argv[++i]);
    } else if (arg.startsWith("--prefix=")) {
      parsed.prefix.push(arg.slice("--prefix=".length));
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized argument: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length > 1) {
    throw new Error(`unrecognized arguments: ${positional.slice(1).join(" ")}`);
  }
  if (positional.length === 1) {
    parsed.repo = positional[0];
  }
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
      "Usage: node scan_shortcuts.ts [REPO] [--marker WORD] [--prefix PATTERN] [--blame] [--self-test]\n",
    );
    return 0;
  }
  try {
    if (args.selfTest) {
      return selfTest();
    }
    let pattern = args.marker
      ? `(#|//|/\\*) ?${escapeRegex(args.marker)}:`
      : DEFAULT_PATTERN;
    if (args.prefix.length > 0) {
      pattern = `(${[pattern, ...args.prefix].join("|")})`;
    }
    const repo = path.resolve(args.repo);
    process.stdout.write(`${render(collect(repo, pattern, { withBlame: args.blame }))}\n`);
    return 0;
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
