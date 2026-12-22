#!/usr/bin/env node
/**
 * List functions and classes already in a tree so a change can reuse them.
 *
 * Python files use an indentation-aware parser. Other source files use a small
 * set of declaration patterns. This is a map, not a call graph.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKIP = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build"]);
const TEXT_EXT = new Set([
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".go",
  ".rs",
  ".rb",
  ".java",
  ".c",
  ".h",
  ".cc",
  ".cpp",
]);

const DECL =
  /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)|^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)|^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][A-Za-z0-9_]*)|^\s*(?:public|private|protected)?\s*(?:static\s+)?[\w<>\[\]]+\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/;

const PY_DEF = /^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/;
const PY_CLASS = /^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/;

export type SymbolEntry = [number, string, string];

function advanceTripleQuote(line: string, currentQuote: string | null): string | null {
  let quote = currentQuote;
  let i = 0;
  while (i < line.length) {
    if (quote !== null) {
      if (line[i] === "\\") {
        i += 2;
        continue;
      }
      if (line.startsWith(quote, i)) {
        quote = null;
        i += 3;
        continue;
      }
      i += 1;
      continue;
    }
    const ch = line[i];
    if (ch === "#") {
      break;
    }
    if (line.startsWith('"""', i) || line.startsWith("'''", i)) {
      quote = line.slice(i, i + 3);
      i += 3;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const delim = ch;
      i += 1;
      while (i < line.length) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === delim) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return quote;
}

function measureIndent(line: string): number {
  let width = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === " ") {
      width += 1;
    } else if (line[i] === "\t") {
      width += 8 - (width % 8);
    } else {
      break;
    }
  }
  return width;
}

export function pySymbols(filePath: string): SymbolEntry[] {
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return [];
  }
  const lines = text.split(/\r?\n/);
  const found: SymbolEntry[] = [];
  let inTriple: string | null = null;
  let currentClass: string | null = null;
  let classBodyIndent: number | null = null;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const lineNo = idx + 1;
    if (inTriple !== null) {
      inTriple = advanceTripleQuote(line, inTriple);
      continue;
    }
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    const indent = measureIndent(line);
    if (indent === 0) {
      currentClass = null;
      classBodyIndent = null;
      const defMatch = PY_DEF.exec(trimmed);
      if (defMatch) {
        found.push([lineNo, "function", defMatch[1]]);
      } else {
        const classMatch = PY_CLASS.exec(trimmed);
        if (classMatch) {
          found.push([lineNo, "class", classMatch[1]]);
          currentClass = classMatch[1];
          classBodyIndent = null;
        }
      }
    } else if (currentClass !== null) {
      if (classBodyIndent === null) {
        classBodyIndent = indent;
      }
      if (indent === classBodyIndent) {
        const defMatch = PY_DEF.exec(trimmed);
        if (defMatch) {
          found.push([lineNo, "method", `${currentClass}.${defMatch[1]}`]);
        }
      }
    }
    inTriple = advanceTripleQuote(line, null);
  }
  return found;
}

export function textSymbols(filePath: string): SymbolEntry[] {
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return [];
  }
  const found: SymbolEntry[] = [];
  const lines = text.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const match = DECL.exec(lines[idx]);
    if (!match) continue;
    const name = match.slice(1).find((group) => Boolean(group));
    if (name) {
      found.push([idx + 1, "function", name]);
    }
  }
  return found;
}

function collectFiles(root: string): string[] {
  let rootStat: fs.Stats;
  try {
    rootStat = fs.statSync(root);
  } catch {
    return [];
  }
  if (!rootStat.isDirectory()) {
    return [];
  }
  const files: string[] = [];
  function walk(dir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (SKIP.has(entry.name)) {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        files.push(full);
      }
    }
  }
  walk(root);
  files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return files;
}

export function scan(root: string): string[] {
  const rows: string[] = [];
  for (const filePath of collectFiles(root)) {
    const ext = path.extname(filePath);
    let symbols: SymbolEntry[];
    if (ext === ".py") {
      symbols = pySymbols(filePath);
    } else if (TEXT_EXT.has(ext)) {
      symbols = textSymbols(filePath);
    } else {
      continue;
    }
    for (const [line, kind, name] of symbols) {
      rows.push(`${filePath}:${line}: ${kind} ${name}`);
    }
  }
  return rows;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let root = ".";
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      process.stdout.write(
        "Usage: node code_map.ts [root]\n\n" +
          "List functions and classes already in a tree so a change can reuse them.\n",
      );
      return 0;
    }
    if (arg.startsWith("-")) {
      process.stderr.write(`unrecognized argument: ${arg}\n`);
      return 2;
    }
    positional.push(arg);
  }
  if (positional.length > 1) {
    process.stderr.write(`unrecognized arguments: ${positional.slice(1).join(" ")}\n`);
    return 2;
  }
  if (positional.length === 1) {
    root = positional[0];
  }
  const rows = scan(root);
  process.stdout.write(rows.join("\n") + (rows.length > 0 ? "\n" : ""));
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
  process.exitCode = main();
}
