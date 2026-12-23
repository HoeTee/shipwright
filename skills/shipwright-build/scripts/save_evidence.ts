#!/usr/bin/env node
/**
 * Store one evidence file under /tmp/shipwright-<plan>/<sha7>/.
 *
 * The directory is outside the git repo. This script copies a file into the
 * naming scheme and appends a row to index.md. It does not upload a PR
 * attachment and it does not commit anything.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const KINDS = new Set([
  "before",
  "after",
  "variant-a",
  "variant-b",
  "baseline",
  "diff",
  "review",
]);
const LANE = /^lane(0[1-9]|10)$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function evidenceDir(plan: string, sha: string, root: string): string {
  const folder = path.join(root, `shipwright-${plan}`, sha.slice(0, 7));
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

export function checkKind(kind: string): string {
  if (KINDS.has(kind) || LANE.test(kind)) {
    return kind;
  }
  throw new Error(`unknown kind '${kind}'`);
}

export function checkSlug(slug: string): string {
  if (SLUG.test(slug)) {
    return slug;
  }
  throw new Error(`slug must be lowercase english words and hyphens, got '${slug}'`);
}

function formatCstNow(nowMs: number = Date.now()): string {
  const shifted = new Date(nowMs + 8 * 60 * 60 * 1000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  const hours = String(shifted.getUTCHours()).padStart(2, "0");
  const minutes = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes} UTC+8`;
}

export function record(
  plan: string,
  sha: string,
  kind: string,
  slug: string,
  source: string,
  proves: string,
  action: string,
  root: string,
  aria?: string | null,
): string {
  const checkedKind = checkKind(kind);
  const checkedSlug = checkSlug(slug);
  let isFile = false;
  try {
    isFile = fs.statSync(source).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) {
    throw new Error(`source is not a file: ${source}`);
  }
  const folder = evidenceDir(plan, sha, root);
  const ext = path.extname(source).toLowerCase();
  const dest = path.join(folder, `${checkedKind}-${checkedSlug}${ext}`);
  fs.copyFileSync(source, dest);
  if (aria !== undefined && aria !== null) {
    fs.writeFileSync(path.join(folder, `${checkedKind}-${checkedSlug}.aria.txt`), aria, "utf8");
  }
  const when = formatCstNow();
  const index = path.join(folder, "index.md");
  if (!fs.existsSync(index)) {
    fs.writeFileSync(
      index,
      "# Evidence index\n\n| File | Proves | Action | Time |\n| --- | --- | --- | --- |\n",
      "utf8",
    );
  }
  const row = `| \`${path.basename(dest)}\` | ${proves.replaceAll("|", "/")} | ${action.replaceAll("|", "/")} | ${when} |\n`;
  fs.appendFileSync(index, row, "utf8");
  return dest;
}

interface ParsedArgs {
  help: boolean;
  plan?: string;
  sha?: string;
  kind?: string;
  slug?: string;
  source?: string;
  proves?: string;
  action?: string;
  ariaFile?: string;
  root: string;
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = { help: false, root: "/tmp" };
  const valueFlags: Record<string, keyof Omit<ParsedArgs, "help">> = {
    "--plan": "plan",
    "--sha": "sha",
    "--kind": "kind",
    "--slug": "slug",
    "--source": "source",
    "--proves": "proves",
    "--action": "action",
    "--aria-file": "ariaFile",
    "--root": "root",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
      continue;
    }
    const eqIndex = arg.indexOf("=");
    if (eqIndex !== -1) {
      const flag = arg.slice(0, eqIndex);
      const value = arg.slice(eqIndex + 1);
      const key = valueFlags[flag];
      if (!key) {
        throw new Error(`unrecognized argument: ${arg}`);
      }
      parsed[key] = value;
      continue;
    }
    const key = valueFlags[arg];
    if (!key) {
      throw new Error(`unrecognized argument: ${arg}`);
    }
    if (i + 1 >= argv.length) {
      throw new Error(`${arg} requires a value`);
    }
    parsed[key] = argv[++i];
  }
  return parsed;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(
      "Usage: node save_evidence.ts --plan PLAN --sha SHA --kind KIND --slug SLUG --source PATH --proves TEXT --action TEXT [--aria-file PATH] [--root PATH]\n",
    );
    return 0;
  }
  const required: Array<[string, string | undefined]> = [
    ["--plan", args.plan],
    ["--sha", args.sha],
    ["--kind", args.kind],
    ["--slug", args.slug],
    ["--source", args.source],
    ["--proves", args.proves],
    ["--action", args.action],
  ];
  const missing = required.filter(([, value]) => value === undefined).map(([flag]) => flag);
  if (missing.length > 0) {
    process.stderr.write(`missing required arguments: ${missing.join(", ")}\n`);
    return 2;
  }
  try {
    const aria = args.ariaFile ? fs.readFileSync(args.ariaFile, "utf8") : null;
    const dest = record(
      args.plan!,
      args.sha!,
      args.kind!,
      args.slug!,
      args.source!,
      args.proves!,
      args.action!,
      args.root,
      aria,
    );
    process.stdout.write(`${dest}\n`);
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
