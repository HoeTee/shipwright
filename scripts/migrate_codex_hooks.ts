#!/usr/bin/env node
/**
 * Remove the seven retired Shipwright Codex hook states from an explicit TOML file.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

export const EVENTS = [
  "session_start:0:0",
  "session_start:0:1",
  "user_prompt_submit:0:0",
  "pre_tool_use:0:0",
  "pre_tool_use:1:0",
  "post_tool_use:0:0",
  "stop:0:0",
] as const;

const SECTION = /^[ \t]*\[hooks\.state\.(['"])([^\r\n]+?)\1\][ \t]*(?:#[^\r\n]*)?\r?$/gm;
const HEADER = /^[ \t]*\[/gm;
const SETTING = /^[ \t]*(?:enabled|trusted_hash|trusted_content_hash)[ \t]*=/;

type TomlValue =
  | string
  | number
  | boolean
  | { readonly __tomlDateTime: string }
  | TomlValue[]
  | TomlTable;

interface TomlTable {
  [key: string]: TomlValue;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Minimal zero-dependency TOML 1.0 parser sufficient for Codex config.toml
 * structural round-trip verification.
 */
class TomlParser {
  private readonly src: string;
  private pos = 0;

  constructor(src: string) {
    this.src = src;
  }

  private eof(): boolean {
    return this.pos >= this.src.length;
  }

  private peek(offset = 0): string {
    return this.src[this.pos + offset] ?? "";
  }

  private skipWs(): void {
    while (!this.eof()) {
      const ch = this.peek();
      if (ch === " " || ch === "\t") {
        this.pos++;
      } else {
        break;
      }
    }
  }

  private skipComment(): void {
    if (this.peek() === "#") {
      while (!this.eof() && this.peek() !== "\n" && this.peek() !== "\r") {
        this.pos++;
      }
    }
  }

  private skipWsAndNewlines(): void {
    while (!this.eof()) {
      const ch = this.peek();
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        this.pos++;
      } else if (ch === "#") {
        this.skipComment();
      } else {
        break;
      }
    }
  }

  private expectLineEnd(): void {
    this.skipWs();
    this.skipComment();
    if (this.eof()) return;
    if (this.peek() === "\r") {
      this.pos++;
      if (this.peek() === "\n") this.pos++;
      return;
    }
    if (this.peek() === "\n") {
      this.pos++;
      return;
    }
    throw new Error(`TOML syntax error: unexpected character '${this.peek()}' at offset ${this.pos}`);
  }

  private parseEscape(): string {
    const ch = this.src[this.pos++];
    switch (ch) {
      case "b":
        return "\b";
      case "t":
        return "\t";
      case "n":
        return "\n";
      case "f":
        return "\f";
      case "r":
        return "\r";
      case '"':
        return '"';
      case "\\":
        return "\\";
      case "u": {
        const hex = this.src.slice(this.pos, this.pos + 4);
        if (!/^[0-9A-Fa-f]{4}$/.test(hex)) {
          throw new Error(`Invalid \\u escape at offset ${this.pos}`);
        }
        this.pos += 4;
        return String.fromCodePoint(parseInt(hex, 16));
      }
      case "U": {
        const hex = this.src.slice(this.pos, this.pos + 8);
        if (!/^[0-9A-Fa-f]{8}$/.test(hex)) {
          throw new Error(`Invalid \\U escape at offset ${this.pos}`);
        }
        this.pos += 8;
        const cp = parseInt(hex, 16);
        if (cp > 0x10ffff) {
          throw new Error(`Invalid Unicode code point at offset ${this.pos}`);
        }
        return String.fromCodePoint(cp);
      }
      default:
        throw new Error(`Invalid escape sequence \\${ch ?? ""} at offset ${this.pos}`);
    }
  }

  private parseBasicString(allowMultiline: boolean): string {
    if (allowMultiline && this.src.startsWith('"""', this.pos)) {
      this.pos += 3;
      if (this.peek() === "\r" && this.peek(1) === "\n") this.pos += 2;
      else if (this.peek() === "\n") this.pos += 1;
      let out = "";
      while (!this.eof()) {
        if (this.src.startsWith('"""', this.pos)) {
          let quoteCount = 0;
          while (this.peek(quoteCount) === '"') quoteCount++;
          if (quoteCount >= 3 && quoteCount <= 5) {
            out += '"'.repeat(quoteCount - 3);
            this.pos += quoteCount;
            return out;
          }
          throw new Error(`Too many quotes in multiline string at offset ${this.pos}`);
        }
        const ch = this.src[this.pos++];
        if (ch === "\\") {
          if (
            this.peek() === " " ||
            this.peek() === "\t" ||
            this.peek() === "\r" ||
            this.peek() === "\n"
          ) {
            let sawNewline = false;
            while (!this.eof()) {
              const c = this.peek();
              if (c === " " || c === "\t") {
                this.pos++;
              } else if (c === "\r" || c === "\n") {
                sawNewline = true;
                this.pos++;
              } else {
                break;
              }
            }
            if (!sawNewline) {
              throw new Error(`Invalid line-ending backslash at offset ${this.pos}`);
            }
          } else {
            out += this.parseEscape();
          }
        } else {
          out += ch;
        }
      }
      throw new Error("Unterminated multiline basic string");
    }

    this.pos++; // consume opening '"'
    let out = "";
    while (!this.eof()) {
      const ch = this.src[this.pos++];
      if (ch === '"') return out;
      if (ch === "\n" || ch === "\r") {
        throw new Error(`Newline in basic string at offset ${this.pos}`);
      }
      if (ch === "\\") {
        out += this.parseEscape();
      } else {
        out += ch;
      }
    }
    throw new Error("Unterminated basic string");
  }

  private parseLiteralString(allowMultiline: boolean): string {
    if (allowMultiline && this.src.startsWith("'''", this.pos)) {
      this.pos += 3;
      if (this.peek() === "\r" && this.peek(1) === "\n") this.pos += 2;
      else if (this.peek() === "\n") this.pos += 1;
      let out = "";
      while (!this.eof()) {
        if (this.src.startsWith("'''", this.pos)) {
          let quoteCount = 0;
          while (this.peek(quoteCount) === "'") quoteCount++;
          if (quoteCount >= 3 && quoteCount <= 5) {
            out += "'".repeat(quoteCount - 3);
            this.pos += quoteCount;
            return out;
          }
          throw new Error(`Too many quotes in multiline literal string at offset ${this.pos}`);
        }
        out += this.src[this.pos++];
      }
      throw new Error("Unterminated multiline literal string");
    }

    this.pos++; // consume opening "'"
    let out = "";
    while (!this.eof()) {
      const ch = this.src[this.pos++];
      if (ch === "'") return out;
      if (ch === "\n" || ch === "\r") {
        throw new Error(`Newline in literal string at offset ${this.pos}`);
      }
      out += ch;
    }
    throw new Error("Unterminated literal string");
  }

  private parseKeyPart(): string {
    this.skipWs();
    const ch = this.peek();
    if (ch === '"') return this.parseBasicString(false);
    if (ch === "'") return this.parseLiteralString(false);
    const start = this.pos;
    while (!this.eof() && /[A-Za-z0-9_-]/.test(this.peek())) {
      this.pos++;
    }
    if (this.pos === start) {
      throw new Error(`Expected key at offset ${this.pos}`);
    }
    return this.src.slice(start, this.pos);
  }

  private parseDottedKey(): string[] {
    const parts = [this.parseKeyPart()];
    while (true) {
      this.skipWs();
      if (this.peek() === ".") {
        this.pos++;
        parts.push(this.parseKeyPart());
      } else {
        break;
      }
    }
    return parts;
  }

  private parseArray(): TomlValue[] {
    this.pos++; // '['
    const arr: TomlValue[] = [];
    while (true) {
      this.skipWsAndNewlines();
      if (this.peek() === "]") {
        this.pos++;
        return arr;
      }
      arr.push(this.parseValue());
      this.skipWsAndNewlines();
      if (this.peek() === ",") {
        this.pos++;
        continue;
      }
      if (this.peek() === "]") {
        this.pos++;
        return arr;
      }
      throw new Error(`Expected ',' or ']' in array at offset ${this.pos}`);
    }
  }

  private parseInlineTable(): TomlTable {
    this.pos++; // '{'
    const table: TomlTable = Object.create(null) as TomlTable;
    this.skipWs();
    if (this.peek() === "}") {
      this.pos++;
      return table;
    }
    while (true) {
      this.skipWs();
      const keys = this.parseDottedKey();
      this.skipWs();
      if (this.peek() !== "=") {
        throw new Error(`Expected '=' in inline table at offset ${this.pos}`);
      }
      this.pos++;
      const value = this.parseValue();
      setPath(table, keys, value);
      this.skipWs();
      if (this.peek() === ",") {
        this.pos++;
        continue;
      }
      if (this.peek() === "}") {
        this.pos++;
        return table;
      }
      throw new Error(`Expected ',' or '}' in inline table at offset ${this.pos}`);
    }
  }

  private parseValue(): TomlValue {
    this.skipWs();
    const ch = this.peek();
    if (ch === '"') return this.parseBasicString(true);
    if (ch === "'") return this.parseLiteralString(true);
    if (ch === "[") return this.parseArray();
    if (ch === "{") return this.parseInlineTable();

    // Scan scalar token (boolean, number, or datetime)
    const start = this.pos;
    // Allow space between date and time in RFC 3339 datetimes (YYYY-MM-DD HH:MM:SS)
    while (!this.eof()) {
      const c = this.peek();
      if (
        c === "\r" ||
        c === "\n" ||
        c === "#" ||
        c === "," ||
        c === "]" ||
        c === "}"
      ) {
        break;
      }
      if (c === " " || c === "\t") {
        const soFar = this.src.slice(start, this.pos);
        if (
          /^\d{4}-\d{2}-\d{2}$/.test(soFar) &&
          /^\d{2}:\d{2}/.test(this.src.slice(this.pos + 1, this.pos + 6))
        ) {
          this.pos++;
          continue;
        }
        break;
      }
      this.pos++;
    }
    const raw = this.src.slice(start, this.pos);
    if (!raw) {
      throw new Error(`Expected value at offset ${start}`);
    }
    if (raw === "true") return true;
    if (raw === "false") return false;
    if (raw === "inf" || raw === "+inf") return Number.POSITIVE_INFINITY;
    if (raw === "-inf") return Number.NEGATIVE_INFINITY;
    if (raw === "nan" || raw === "+nan" || raw === "-nan") return Number.NaN;

    // Date / Time / DateTime
    if (
      /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/.test(
        raw,
      ) ||
      /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
    ) {
      return { __tomlDateTime: raw };
    }

    // Hex / Octal / Binary integers
    if (/^0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*$/.test(raw)) {
      return parseInt(raw.slice(2).replace(/_/g, ""), 16);
    }
    if (/^0o[0-7](?:_?[0-7])*$/.test(raw)) {
      return parseInt(raw.slice(2).replace(/_/g, ""), 8);
    }
    if (/^0b[01](?:_?[01])*$/.test(raw)) {
      return parseInt(raw.slice(2).replace(/_/g, ""), 2);
    }

    // Decimal integer
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)$/.test(raw)) {
      return Number(raw.replace(/_/g, ""));
    }

    // Float
    if (
      /^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)?|[eE][+-]?\d(?:_?\d)*)$/.test(
        raw,
      )
    ) {
      return Number(raw.replace(/_/g, ""));
    }

    throw new Error(`Invalid TOML value '${raw}' at offset ${start}`);
  }

  parse(): TomlTable {
    const root: TomlTable = Object.create(null) as TomlTable;
    let current: TomlTable = root;

    while (true) {
      this.skipWsAndNewlines();
      if (this.eof()) break;

      if (this.peek() === "[") {
        if (this.peek(1) === "[") {
          this.pos += 2;
          const keys = this.parseDottedKey();
          this.skipWs();
          if (this.peek() !== "]" || this.peek(1) !== "]") {
            throw new Error(`Expected ']]' at offset ${this.pos}`);
          }
          this.pos += 2;
          this.expectLineEnd();
          current = ensureArrayTable(root, keys);
        } else {
          this.pos++;
          const keys = this.parseDottedKey();
          this.skipWs();
          if (this.peek() !== "]") {
            throw new Error(`Expected ']' at offset ${this.pos}`);
          }
          this.pos++;
          this.expectLineEnd();
          current = ensureTable(root, keys);
        }
      } else {
        const keys = this.parseDottedKey();
        this.skipWs();
        if (this.peek() !== "=") {
          throw new Error(`Expected '=' after key at offset ${this.pos}`);
        }
        this.pos++;
        const value = this.parseValue();
        this.expectLineEnd();
        setPath(current, keys, value);
      }
    }

    return root;
  }
}

function isPlainTable(val: TomlValue | undefined): val is TomlTable {
  return (
    typeof val === "object" &&
    val !== null &&
    !Array.isArray(val) &&
    !hasOwn(val, "__tomlDateTime")
  );
}

function ensureTable(root: TomlTable, keys: readonly string[]): TomlTable {
  let cursor: TomlTable = root;
  for (const key of keys) {
    if (!hasOwn(cursor, key)) {
      const next: TomlTable = Object.create(null) as TomlTable;
      cursor[key] = next;
      cursor = next;
    } else {
      const existing = cursor[key];
      if (Array.isArray(existing) && existing.length > 0) {
        const last = existing[existing.length - 1];
        if (!isPlainTable(last)) {
          throw new Error(`Cannot define table under non-table array element '${key}'`);
        }
        cursor = last;
      } else if (isPlainTable(existing)) {
        cursor = existing;
      } else {
        throw new Error(`Key '${key}' is not a table`);
      }
    }
  }
  return cursor;
}

function ensureArrayTable(root: TomlTable, keys: readonly string[]): TomlTable {
  let cursor: TomlTable = root;
  for (let i = 0; i < keys.length - 1; i++) {
    cursor = ensureTable(cursor, [keys[i]]);
  }
  const lastKey = keys[keys.length - 1];
  const entry: TomlTable = Object.create(null) as TomlTable;
  if (!hasOwn(cursor, lastKey)) {
    cursor[lastKey] = [entry];
  } else {
    const existing = cursor[lastKey];
    if (!Array.isArray(existing)) {
      throw new Error(`Key '${lastKey}' is not an array of tables`);
    }
    existing.push(entry);
  }
  return entry;
}

function setPath(target: TomlTable, keys: readonly string[], value: TomlValue): void {
  let cursor: TomlTable = target;
  for (let i = 0; i < keys.length - 1; i++) {
    const key = keys[i];
    if (!hasOwn(cursor, key)) {
      const next: TomlTable = Object.create(null) as TomlTable;
      cursor[key] = next;
      cursor = next;
    } else {
      const existing = cursor[key];
      if (!isPlainTable(existing)) {
        throw new Error(`Cannot assign dotted key under non-table '${key}'`);
      }
      cursor = existing;
    }
  }
  const leaf = keys[keys.length - 1];
  if (hasOwn(cursor, leaf)) {
    throw new Error(`Duplicate TOML key '${leaf}'`);
  }
  cursor[leaf] = value;
}

export function parseToml(text: string): TomlTable {
  return new TomlParser(text).parse();
}

function splitLinesKeepEnds(chunk: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let i = 0; i < chunk.length; i++) {
    const ch = chunk[i];
    if (ch === "\r") {
      if (chunk[i + 1] === "\n") {
        i++;
      }
      lines.push(chunk.slice(start, i + 1));
      start = i + 1;
    } else if (ch === "\n") {
      lines.push(chunk.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < chunk.length) {
    lines.push(chunk.slice(start));
  }
  return lines;
}

function decodeUtf8Strict(source: Buffer): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(source);
}

export function migrate(source: Buffer, marketplace: string): [Buffer, string[]] {
  const text = decodeUtf8Strict(source);
  const expected = parseToml(text);
  const hooks = isPlainTable(expected["hooks"]) ? expected["hooks"] : undefined;
  const states = hooks && isPlainTable(hooks["state"]) ? hooks["state"] : undefined;

  const keys = EVENTS.map((event) => `shipwright@${marketplace}:hooks/codex-hooks.json:${event}`);
  const removed = states ? keys.filter((key) => hasOwn(states, key)) : [];
  if (removed.length === 0) {
    return [source, []];
  }

  const removedSet = new Set(removed);
  const edits: Array<[number, number]> = [];
  SECTION.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SECTION.exec(text)) !== null) {
    if (!removedSet.has(match[2])) {
      continue;
    }
    const start = match.index;
    const nl = text.indexOf("\n", match.index + match[0].length);
    let end = nl < 0 ? text.length : nl + 1;
    edits.push([start, end]);

    HEADER.lastIndex = end;
    const following = HEADER.exec(text);
    const limit = following ? following.index : text.length;
    for (const line of splitLinesKeepEnds(text.slice(end, limit))) {
      if (SETTING.test(line)) {
        edits.push([end, end + line.length]);
      }
      end += line.length;
    }
  }

  let migratedText = text;
  for (let i = edits.length - 1; i >= 0; i--) {
    const [start, end] = edits[i];
    migratedText = migratedText.slice(0, start) + migratedText.slice(end);
  }

  for (const key of removed) {
    delete states![key];
  }

  let actual: TomlTable;
  try {
    actual = parseToml(migratedText);
  } catch {
    throw new Error("unsupported legacy TOML declaration; config left intact");
  }

  const actualHooks = isPlainTable(actual["hooks"]) ? actual["hooks"] : undefined;
  if (Object.keys(states!).length === 0 && (!actualHooks || !hasOwn(actualHooks, "state"))) {
    delete hooks!["state"];
    if (Object.keys(hooks!).length === 0 && !hasOwn(actual, "hooks")) {
      delete expected["hooks"];
    }
  }

  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error("unsupported legacy TOML declaration; config left intact");
  }

  return [Buffer.from(migratedText, "utf8"), removed];
}

function parseArgs(argv: readonly string[]): {
  config: string;
  marketplace: string;
  apply: boolean;
  help: boolean;
} {
  let config: string | undefined;
  let marketplace = "shipwright-local";
  let apply = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--apply") {
      apply = true;
    } else if (arg === "--marketplace") {
      if (i + 1 >= argv.length) {
        throw new Error("--marketplace requires a value");
      }
      marketplace = argv[++i];
    } else if (arg.startsWith("--marketplace=")) {
      marketplace = arg.slice("--marketplace=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized option: ${arg}`);
    } else if (config === undefined) {
      config = arg;
    } else {
      throw new Error(`unexpected positional argument: ${arg}`);
    }
  }

  if (!help && config === undefined) {
    throw new Error("missing required argument: config");
  }

  return { config: config ?? "", marketplace, apply, help };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    return 2;
  }

  if (args.help) {
    process.stdout.write(
      "Usage: node scripts/migrate_codex_hooks.ts <config> [--marketplace <name>] [--apply]\n\n" +
        "Remove the seven retired Shipwright Codex hook states from an explicit TOML file.\n",
    );
    return 0;
  }

  try {
    const config = fs.realpathSync(args.config);
    const original = fs.readFileSync(config);
    const [migrated, removed] = migrate(original, args.marketplace);

    if (args.apply && removed.length > 0) {
      const pending = path.join(
        path.dirname(config),
        `.migrate-codex-${process.pid}-${crypto.randomBytes(6).toString("hex")}.tmp`,
      );
      try {
        fs.writeFileSync(pending, migrated);
        const mode = fs.statSync(config).mode & 0o777;
        try {
          fs.chmodSync(pending, mode);
        } catch {
          // Best effort on filesystems that ignore POSIX chmod bits.
        }
        if (!fs.readFileSync(config).equals(original)) {
          throw new Error("config changed during migration");
        }
        fs.renameSync(pending, config);
      } finally {
        fs.rmSync(pending, { force: true });
      }
    }

    process.stdout.write(
      `${JSON.stringify({
        config,
        applied: args.apply && removed.length > 0,
        removed,
        count: removed.length,
      })}\n`,
    );
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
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
