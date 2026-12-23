#!/usr/bin/env node
/** Append one validated row to a hillclimb decision.tsv outside the work tree. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const COLUMNS = [
  "id",
  "hypothesis",
  "change",
  "before",
  "after",
  "delta",
  "tests",
  "verdict",
  "note",
] as const;

export type Column = (typeof COLUMNS)[number];
export const VERDICTS = new Set(["kept", "reverted"]);

export class DecisionLogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecisionLogError";
  }
}

function resolveBestEffort(targetPath: string): string {
  const absPath = path.resolve(targetPath);
  try {
    return fs.realpathSync(absPath);
  } catch {
    const tail: string[] = [];
    let cur = absPath;
    while (true) {
      const parent = path.dirname(cur);
      if (parent === cur) return absPath;
      tail.unshift(path.basename(cur));
      cur = parent;
      try {
        return path.join(fs.realpathSync(cur), ...tail);
      } catch {
        // Keep walking up until an existing ancestor is found.
      }
    }
  }
}

function nearestExistingDir(targetPath: string): string | null {
  let cur = path.resolve(targetPath);
  while (true) {
    try {
      if (fs.statSync(cur).isDirectory()) return cur;
    } catch {
      // Keep walking up.
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function isRelativeTo(targetPath: string, rootPath: string): boolean {
  const norm = (p: string): string => {
    const resolved = resolveBestEffort(p);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const rel = path.relative(norm(rootPath), norm(targetPath));
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

export function insideWorkTree(filePath: string): boolean {
  const dir = nearestExistingDir(path.dirname(filePath));
  if (!dir) return false;
  const result = spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.status !== 0) {
    return false;
  }
  const root = (result.stdout ?? "").trim();
  if (!root) return false;
  return isRelativeTo(filePath, root);
}

function parseTsvLine(line: string): string[] {
  const fields: string[] = [];
  let i = 0;
  while (i <= line.length) {
    if (i === line.length) {
      fields.push("");
      break;
    }
    if (line[i] === '"') {
      i += 1;
      let value = "";
      while (i < line.length) {
        if (line[i] === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') {
            value += '"';
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          value += line[i];
          i += 1;
        }
      }
      fields.push(value);
      if (i < line.length && line[i] === "\t") {
        i += 1;
      } else {
        break;
      }
    } else {
      const tab = line.indexOf("\t", i);
      if (tab < 0) {
        fields.push(line.slice(i));
        break;
      }
      fields.push(line.slice(i, tab));
      i = tab + 1;
    }
  }
  return fields;
}

function formatTsvField(value: string): string {
  if (value.includes('"') || value.includes("\t") || value.includes("\n") || value.includes("\r")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatTsvRow(values: readonly string[]): string {
  return `${values.map(formatTsvField).join("\t")}\n`;
}

export function existingIds(filePath: string): Set<string> {
  if (!fs.existsSync(filePath)) {
    return new Set();
  }
  const text = fs.readFileSync(filePath, "utf8");
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length === 0) return new Set();
  const header = parseTsvLine(lines[0]);
  const idIndex = header.indexOf("id");
  const ids = new Set<string>();
  for (const line of lines.slice(1)) {
    const cells = parseTsvLine(line);
    ids.add(idIndex >= 0 && idIndex < cells.length ? cells[idIndex] : "");
  }
  return ids;
}

export function appendRow(
  filePath: string,
  row: Record<string, string>,
  options: { allowInsideRepo: boolean },
): void {
  if (!options.allowInsideRepo && insideWorkTree(filePath)) {
    throw new DecisionLogError(
      `refusing to write ${filePath} inside a work tree; keep decision.tsv outside git`,
    );
  }
  const missing = COLUMNS.filter((key) => !(key in row) || row[key] === "");
  if (missing.length > 0) {
    throw new DecisionLogError(`missing columns: ${missing.join(", ")}`);
  }
  if (!VERDICTS.has(row.verdict)) {
    throw new DecisionLogError("verdict must be kept or reverted");
  }
  const joined = COLUMNS.map((key) => row[key]).join("");
  if (joined.includes("\t") || joined.includes("\n")) {
    throw new DecisionLogError("fields cannot contain tabs or newlines");
  }
  if (existingIds(filePath).has(row.id)) {
    throw new DecisionLogError(`id already in the log: ${row.id}`);
  }
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  const newFile = !fs.existsSync(filePath);
  let out = "";
  if (newFile) {
    out += formatTsvRow(COLUMNS);
  }
  out += formatTsvRow(COLUMNS.map((key) => row[key]));
  fs.appendFileSync(filePath, out, "utf8");
}

export function selfTest(): number {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sw-decision-log-"));
  try {
    const filePath = path.join(tmp, "decision.tsv");
    const row: Record<string, string> = {
      id: "1",
      hypothesis: "defer boot parse",
      change: "lazy init",
      before: "40",
      after: "30",
      delta: "-10",
      tests: "green",
      verdict: "kept",
      note: "past noise",
    };
    appendRow(filePath, row, { allowInsideRepo: false });
    assert.throws(
      () => appendRow(filePath, row, { allowInsideRepo: false }),
      (err: unknown) => err instanceof Error && err.message.includes("already"),
      "duplicate id was accepted",
    );
    const bad = { ...row, id: "2", verdict: "maybe" };
    assert.throws(
      () => appendRow(filePath, bad, { allowInsideRepo: false }),
      (err: unknown) => err instanceof Error && err.message.includes("verdict"),
      "bad verdict was accepted",
    );
    const text = fs.readFileSync(filePath, "utf8");
    assert.equal(text.split(/\r?\n/)[0], COLUMNS.join("\t"));
    assert.ok(text.includes("defer boot parse"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  process.stdout.write("decision_log self-test ok\n");
  return 0;
}

const HELP_TEXT = [
  "usage: decision_log.ts [-h] [--path PATH] [--allow-inside-repo] [--self-test]",
  "                       [--id ID] [--hypothesis HYPOTHESIS] [--change CHANGE]",
  "                       [--before BEFORE] [--after AFTER] [--delta DELTA]",
  "                       [--tests TESTS] [--verdict VERDICT] [--note NOTE]",
  "",
  "Append a hillclimb decision row outside the work tree.",
  "",
  "options:",
  "  -h, --help            show this help message and exit",
  "  --path PATH           decision.tsv path, outside the repository",
  "  --allow-inside-repo",
  "  --self-test",
  "  --id ID",
  "  --hypothesis HYPOTHESIS",
  "  --change CHANGE",
  "  --before BEFORE",
  "  --after AFTER",
  "  --delta DELTA",
  "  --tests TESTS",
  "  --verdict VERDICT",
  "  --note NOTE",
].join("\n");

interface ParsedArgs {
  help: boolean;
  path?: string;
  allowInsideRepo: boolean;
  selfTest: boolean;
  columns: Record<string, string>;
}

const COLUMN_SET = new Set<string>(COLUMNS);

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const out: ParsedArgs = {
    help: false,
    allowInsideRepo: false,
    selfTest: false,
    columns: Object.fromEntries(COLUMNS.map((c) => [c, ""])),
  };
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      out.help = true;
      return out;
    }
    if (arg === "--allow-inside-repo") {
      out.allowInsideRepo = true;
      i += 1;
      continue;
    }
    if (arg === "--self-test") {
      out.selfTest = true;
      i += 1;
      continue;
    }
    const eq = arg.indexOf("=");
    const flag = eq >= 0 ? arg.slice(0, eq) : arg;
    const takeValue = (): string => {
      if (eq >= 0) {
        i += 1;
        return arg.slice(eq + 1);
      }
      if (i + 1 >= argv.length) {
        throw new Error(`argument ${flag}: expected one argument`);
      }
      const val = argv[i + 1];
      i += 2;
      return val;
    };
    if (flag === "--path") {
      out.path = takeValue();
    } else if (flag.startsWith("--") && COLUMN_SET.has(flag.slice(2))) {
      out.columns[flag.slice(2)] = takeValue();
    } else {
      throw new Error(`unrecognized arguments: ${arg}`);
    }
  }
  return out;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`decision_log.ts: error: ${message}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }
  if (args.selfTest) {
    return selfTest();
  }
  if (!args.path) {
    process.stderr.write("decision_log.ts: error: --path is required\n");
    return 2;
  }
  try {
    appendRow(args.path, args.columns, { allowInsideRepo: args.allowInsideRepo });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    return 1;
  }
  process.stdout.write(`appended ${args.columns.id} (${args.columns.verdict}) to ${args.path}\n`);
  return 0;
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
