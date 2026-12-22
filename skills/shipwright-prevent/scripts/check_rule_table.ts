#!/usr/bin/env node
/**
 * Fail when a rule table is enforced only by prose.
 *
 * The prevent skill keeps a markdown table with English headings
 * `Rule` and `Enforcement`. Docs, comments, and reminders do not count.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROSE =
  /^(docs?|prose|instruction|instructions|comment|comments|reminder|reminders|text|documentation|agent rules?|note|notes|none|n\/a|—|-|\(none\))$/i;

export function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) {
    text = text.slice(1);
  }
  if (text.endsWith("|")) {
    text = text.slice(0, -1);
  }
  return text.split("|").map((cell) => cell.trim());
}

export function isSeparator(cells: readonly string[]): boolean {
  return (
    cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell))
  );
}

export function findWeakRows(markdown: string): string[] {
  const lines = markdown.split(/\r\n|\r|\n/);
  const weak: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const cells = lines[index].trim().startsWith("|")
      ? splitRow(lines[index])
      : [];
    if (
      cells.length > 0 &&
      cells.includes("Rule") &&
      cells.includes("Enforcement") &&
      index + 1 < lines.length
    ) {
      const separator = splitRow(lines[index + 1]);
      if (isSeparator(separator)) {
        const ruleAt = cells.indexOf("Rule");
        const enforceAt = cells.indexOf("Enforcement");
        index += 2;
        while (index < lines.length && lines[index].trim().startsWith("|")) {
          const row = splitRow(lines[index]);
          if (row.length > Math.max(ruleAt, enforceAt)) {
            const rule = row[ruleAt];
            const enforcement = row[enforceAt];
            if (rule && (!enforcement || PROSE.test(enforcement))) {
              weak.push(`${rule} \u2192 ${enforcement || "(empty)"}`);
            }
          }
          index += 1;
        }
        continue;
      }
    }
    index += 1;
  }
  return weak;
}

export function selfTest(): number {
  const sample = `
# Rules

| Rule | Enforcement |
| --- | --- |
| One owner for order status | import of order.internal fails the build |
| Remember to check auth | docs |

| Other | Columns |
| --- | --- |
| skip | docs |
`;
  const weak = findWeakRows(sample);
  assert.deepEqual(weak, ["Remember to check auth \u2192 docs"]);
  assert.deepEqual(
    findWeakRows(
      "| Rule | Enforcement |\n| --- | --- |\n| Typed ids | UserId is not OrderId |\n",
    ),
    [],
  );
  process.stdout.write("check_rule_table self-test ok\n");
  return 0;
}

interface ParsedArgs {
  help: boolean;
  selfTest: boolean;
  filePath?: string;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = { help: false, selfTest: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--self-test") {
      parsed.selfTest = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized argument: ${arg}`);
    } else if (parsed.filePath === undefined) {
      parsed.filePath = arg;
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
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
      "Usage: node check_rule_table.ts [--self-test] [path]\n\n" +
        "Flag rule-table rows enforced only by prose.\n",
    );
    return 0;
  }
  if (args.selfTest) {
    return selfTest();
  }
  const markdown = args.filePath
    ? fs.readFileSync(args.filePath, "utf8")
    : fs.readFileSync(0, "utf8");
  const weak = findWeakRows(markdown);
  if (weak.length === 0) {
    process.stdout.write(
      "Rule table: every listed rule names a structural enforcement.\n",
    );
    return 0;
  }
  process.stdout.write("Prose-only rules:\n");
  for (const item of weak) {
    process.stdout.write(`- ${item}\n`);
  }
  process.stdout.write(
    "Encode these at a higher level, or drop them from the table.\n",
  );
  return 1;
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
