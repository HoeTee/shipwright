#!/usr/bin/env node
/**
 * Print or create the labels named by .github/repo-ops.yml.
 *
 * Default mode prints `gh label create --force` lines. `--apply` runs them.
 * A second run updates the same labels because every command passes `--force`.
 *
 * The loader accepts the block dialect these intake files use. It does not
 * execute file contents.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const THIS_FILE = fileURLToPath(import.meta.url);
export const ROOT = path.resolve(path.dirname(THIS_FILE), "..");
export const CONFIG_PATH = path.join(ROOT, ".github", "repo-ops.yml");

export type LabelSpec = readonly [name: string, color: string, description: string];

export const FIXED_LABELS: readonly LabelSpec[] = [
  ["triage", "fbca04", "Issue form is waiting for intake"],
  ["needs-info", "d93f0b", "A required form field is empty or the module is not allowed"],
  ["agent:ready", "0e8a16", "Intake passed and a worker may start"],
  ["agent:running", "1d76db", "A worker is running on this issue"],
  ["blocked", "b60205", "A worker stopped and needs a person"],
  ["touches:shared", "5319e7", "The change touches a shared boundary"],
  ["eval", "c5def5", "Run the eval lane"],
];

export class YamlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YamlError";
  }
}

interface ParsedLine {
  indent: number;
  text: string;
  lineno: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function splitKey(text: string): [string, string, boolean] {
  if (text.startsWith("'") || text.startsWith('"')) {
    return ["", "", false];
  }
  if (text.endsWith(":") && !text.includes(": ")) {
    return [text.slice(0, -1), "", true];
  }
  const idx = text.indexOf(": ");
  if (idx !== -1) {
    const key = text.slice(0, idx);
    const rest = text.slice(idx + 2);
    if (key === "") {
      return ["", "", false];
    }
    return [key, rest, true];
  }
  return ["", "", false];
}

function parseScalar(text: string, lineno: number): unknown {
  if (
    text.length >= 2 &&
    text[0] === text[text.length - 1] &&
    (text[0] === '"' || text[0] === "'")
  ) {
    let inner = text.slice(1, -1);
    if (text[0] === "'") {
      inner = inner.replace(/''/g, "'");
    } else if (inner.includes("\\")) {
      throw new YamlError(`line ${lineno}: quoted escapes are not used in repo-ops files`);
    }
    return inner;
  }
  if (text === "true") {
    return true;
  }
  if (text === "false") {
    return false;
  }
  if (text === "null" || text === "~") {
    return null;
  }
  if (/^-?\d+$/.test(text)) {
    return Number.parseInt(text, 10);
  }
  return text;
}

/** Indent-based YAML maps and lists, without flow collections or block scalars. */
export class BlockYaml {
  lines: ParsedLine[];
  index: number;

  constructor(text: string) {
    this.lines = [];
    const rawLines = text.split(/\r\n|\n|\r/);
    for (let i = 0; i < rawLines.length; i += 1) {
      const lineno = i + 1;
      const raw = rawLines[i];
      const stripped = raw.trim();
      if (stripped === "" || stripped.startsWith("#")) {
        continue;
      }
      const leadingMatch = raw.match(/^[ \t]*/);
      const leading = leadingMatch ? leadingMatch[0] : "";
      if (leading.includes("\t")) {
        throw new YamlError(`line ${lineno}: tabs are not allowed`);
      }
      const indent = leading.length;
      this.lines.push({ indent, text: stripped, lineno });
    }
    this.index = 0;
  }

  parse(): unknown {
    if (this.lines.length === 0) {
      return null;
    }
    const value = this.parseBlock(this.lines[0].indent);
    if (this.index !== this.lines.length) {
      const line = this.lines[this.index];
      throw new YamlError(`line ${line.lineno}: unparsed ${JSON.stringify(line.text)}`);
    }
    return value;
  }

  private peek(): ParsedLine | null {
    if (this.index >= this.lines.length) {
      return null;
    }
    return this.lines[this.index];
  }

  private parseBlock(indent: number): unknown {
    const peeked = this.peek();
    if (peeked === null || peeked.indent < indent) {
      return null;
    }
    if (peeked.text.startsWith("- ")) {
      return this.parseList(indent);
    }
    return this.parseMap(indent);
  }

  private parseList(indent: number): unknown[] {
    const items: unknown[] = [];
    while (true) {
      const peeked = this.peek();
      if (peeked === null || peeked.indent !== indent || !peeked.text.startsWith("- ")) {
        break;
      }
      this.index += 1;
      const itemText = peeked.text.slice(2);
      const [key, rest, isKey] = splitKey(itemText);
      if (isKey) {
        const node: Record<string, unknown> = {};
        node[key] = this.parseValue(rest, indent + 2, peeked.lineno);
        this.fillMap(node, indent + 2);
        items.push(node);
      } else {
        items.push(parseScalar(itemText, peeked.lineno));
      }
    }
    return items;
  }

  private parseMap(indent: number): Record<string, unknown> {
    const node: Record<string, unknown> = {};
    this.fillMap(node, indent);
    return node;
  }

  private fillMap(node: Record<string, unknown>, indent: number): void {
    while (true) {
      const peeked = this.peek();
      if (peeked === null || peeked.indent !== indent || peeked.text.startsWith("- ")) {
        return;
      }
      this.index += 1;
      const [key, rest, isKey] = splitKey(peeked.text);
      if (!isKey) {
        throw new YamlError(
          `line ${peeked.lineno}: expected a key, got ${JSON.stringify(peeked.text)}`,
        );
      }
      if (Object.prototype.hasOwnProperty.call(node, key)) {
        throw new YamlError(`line ${peeked.lineno}: duplicate key ${JSON.stringify(key)}`);
      }
      node[key] = this.parseValue(rest, indent + 2, peeked.lineno);
    }
  }

  private parseValue(rest: string, childIndent: number, lineno: number): unknown {
    if (rest === "") {
      const peeked = this.peek();
      if (peeked !== null && peeked.indent >= childIndent) {
        return this.parseBlock(peeked.indent);
      }
      return null;
    }
    if (rest[0] === ">" || rest[0] === "|") {
      throw new YamlError(`line ${lineno}: block scalars are not used in repo-ops files`);
    }
    if (rest.startsWith("[") || rest.startsWith("{")) {
      throw new YamlError(`line ${lineno}: write lists and maps in block form`);
    }
    return parseScalar(rest, lineno);
  }
}

export function parseYaml(text: string): unknown {
  return new BlockYaml(text).parse();
}

export function loadConfig(configPath: string = CONFIG_PATH): Record<string, unknown> {
  const data = parseYaml(fs.readFileSync(configPath, "utf8"));
  if (!isRecord(data)) {
    throw new YamlError(`${configPath} did not parse as a map`);
  }
  return data;
}

export function labelSpecs(config: Record<string, unknown>): LabelSpec[] {
  const specs: LabelSpec[] = [...FIXED_LABELS];
  const modules = config.modules;
  if (!isRecord(modules) || Object.keys(modules).length === 0) {
    throw new YamlError("modules must be a non-empty map");
  }
  for (const name of Object.keys(modules)) {
    specs.push([`module:${name}`, "bfd4f2", `Work is in the ${name} module`]);
  }
  const workers = config.workers;
  if (!Array.isArray(workers) || workers.length === 0) {
    throw new YamlError("workers must be a non-empty list");
  }
  for (const worker of workers) {
    specs.push([`bot:${String(worker)}`, "c2e0c6", `Assigned to ${String(worker)}`]);
  }
  const cost = config.cost;
  if (!isRecord(cost) || !Object.prototype.hasOwnProperty.call(cost, "eval_label")) {
    throw new YamlError("cost.eval_label is missing");
  }
  const evalLabel = cost.eval_label;
  const names = specs.map((item) => item[0]);
  if (typeof evalLabel !== "string" || !names.includes(evalLabel)) {
    throw new YamlError(
      `cost.eval_label ${JSON.stringify(evalLabel)} is missing from the label list`,
    );
  }
  if (names.length !== new Set(names).size) {
    throw new YamlError("duplicate label name");
  }
  return specs;
}

export function ghCommand(
  repo: string,
  name: string,
  color: string,
  description: string,
): string[] {
  return [
    "gh",
    "label",
    "create",
    name,
    "--repo",
    repo,
    "--force",
    "--color",
    color,
    "--description",
    description,
  ];
}

export function shellJoin(parts: readonly string[]): string {
  const rendered: string[] = [];
  for (const part of parts) {
    if (/^[\p{L}\p{N}:._/@-]*$/u.test(part)) {
      rendered.push(part);
    } else {
      rendered.push(`'${part.replace(/'/g, "'\\''")}'`);
    }
  }
  return rendered.join(" ");
}

export interface MainDeps {
  writeStdout?: (text: string) => void;
  writeStderr?: (text: string) => void;
  runCommand?: (command: string[]) => void;
}

interface ParsedArgs {
  help: boolean;
  apply: boolean;
  config: string;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    help: false,
    apply: false,
    config: CONFIG_PATH,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--apply") {
      parsed.apply = true;
    } else if (arg === "--config") {
      if (i + 1 >= argv.length) {
        throw new Error("argument --config: expected one argument");
      }
      parsed.config = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--config=")) {
      parsed.config = arg.slice("--config=".length);
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }
  return parsed;
}

function defaultRunCommand(command: string[]): void {
  const result = spawnSync(command[0], command.slice(1), {
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `Command '${command.join(" ")}' returned non-zero exit status ${result.status ?? 1}.`,
    );
  }
}

export function main(
  argv: readonly string[] = process.argv.slice(2),
  deps: MainDeps = {},
): number {
  const writeStdout = deps.writeStdout ?? ((s: string) => process.stdout.write(s));
  const writeStderr = deps.writeStderr ?? ((s: string) => process.stderr.write(s));
  const runCommand = deps.runCommand ?? defaultRunCommand;

  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (err) {
    writeStderr(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (args.help) {
    writeStdout(
      "Usage: node repo_ops_labels.ts [--apply] [--config <path>]\n\n" +
        "Print or create repo-ops labels.\n\n" +
        "Options:\n" +
        "  --apply           run gh label create --force\n" +
        `  --config <path>   path to repo-ops.yml (default: ${CONFIG_PATH})\n` +
        "  -h, --help        show this help message and exit\n",
    );
    return 0;
  }

  try {
    const config = loadConfig(args.config);
    const repo = config.repo;
    if (typeof repo !== "string" || !repo.includes("/")) {
      throw new YamlError("repo must look like owner/name");
    }
    for (const [name, color, description] of labelSpecs(config)) {
      const command = ghCommand(repo, name, color, description);
      writeStdout(`${shellJoin(command)}\n`);
      if (args.apply) {
        runCommand(command);
      }
    }
    return 0;
  } catch (err) {
    writeStderr(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      fs.realpathSync(process.argv[1]) ===
      fs.realpathSync(THIS_FILE)
    );
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(THIS_FILE);
  }
}

if (isMainModule()) {
  process.exitCode = main();
}
