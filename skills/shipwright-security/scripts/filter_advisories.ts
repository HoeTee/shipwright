#!/usr/bin/env node
/**
 * Keep critical and high rows from an ecosystem audit JSON feed.
 *
 * Read-only filter. It does not run audits, install packages, or emit
 * demonstration inputs. Unknown severity is listed, not dropped, so a feed
 * that omits severity cannot hide an advisory.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const KEEP = new Set(["critical", "high"]);
export const DROP = new Set([
  "moderate",
  "medium",
  "low",
  "info",
  "informational",
  "none",
]);

const ECOSYSTEMS = new Set(["npm", "pip", "cargo", "auto"]);

export interface AdvisoryRow {
  id: string;
  package: string;
  severity: string;
  title: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strOrEmpty(value: unknown): string {
  if (value === null || value === undefined || value === false || value === "") {
    return "";
  }
  return String(value);
}

function severityOf(value: unknown): string {
  const text = strOrEmpty(value).trim().toLowerCase();
  if (KEEP.has(text) || DROP.has(text)) {
    return text;
  }
  return "unknown";
}

function makeRow(
  advisoryId: string,
  pkg: string,
  severity: string,
  title: string,
): AdvisoryRow {
  const normalizedTitle = title
    ? title.trim().split(/\s+/).filter(Boolean).join(" ")
    : "";
  return {
    id: advisoryId || "unknown",
    package: pkg || "unknown",
    severity: severityOf(severity),
    title: normalizedTitle,
  };
}

export function fromNpm(data: Record<string, unknown>): AdvisoryRow[] {
  const vulns = data.vulnerabilities;
  if (!isRecord(vulns)) {
    return [];
  }
  const rows: AdvisoryRow[] = [];
  for (const [name, body] of Object.entries(vulns)) {
    if (!isRecord(body)) {
      continue;
    }
    const via = body.via;
    let title = "";
    let advisoryId = "";
    if (Array.isArray(via)) {
      for (const item of via) {
        if (isRecord(item)) {
          title = strOrEmpty(item.title || item.name || title);
          advisoryId = strOrEmpty(item.source || item.url || advisoryId);
          break;
        }
        if (typeof item === "string" && !title) {
          title = item;
        }
      }
    }
    rows.push(
      makeRow(
        advisoryId,
        strOrEmpty(body.name || name),
        strOrEmpty(body.severity),
        title,
      ),
    );
  }
  return rows;
}

export function fromPip(data: Record<string, unknown>): AdvisoryRow[] {
  const deps = data.dependencies;
  if (!Array.isArray(deps)) {
    return [];
  }
  const rows: AdvisoryRow[] = [];
  for (const dep of deps) {
    if (!isRecord(dep)) {
      continue;
    }
    const pkg = strOrEmpty(dep.name);
    const vulns = Array.isArray(dep.vulns) ? dep.vulns : [];
    for (const vuln of vulns) {
      if (!isRecord(vuln)) {
        continue;
      }
      rows.push(
        makeRow(
          strOrEmpty(vuln.id),
          pkg,
          strOrEmpty(vuln.severity),
          strOrEmpty(vuln.description || vuln.id),
        ),
      );
    }
  }
  return rows;
}

export function fromCargo(data: Record<string, unknown>): AdvisoryRow[] {
  const report = data.vulnerabilities;
  let items: unknown[] = [];
  if (isRecord(report) && Array.isArray(report.list)) {
    items = report.list;
  } else if (Array.isArray(data.advisories)) {
    items = data.advisories;
  }
  const rows: AdvisoryRow[] = [];
  for (const item of items) {
    if (!isRecord(item)) {
      continue;
    }
    const advisory = isRecord(item.advisory) ? item.advisory : item;
    const pkg = item.package;
    let packageName = "";
    if (isRecord(pkg)) {
      packageName = strOrEmpty(pkg.name);
    } else if (typeof pkg === "string") {
      packageName = pkg;
    }
    rows.push(
      makeRow(
        strOrEmpty(advisory.id || item.id),
        packageName,
        strOrEmpty(advisory.severity || item.severity),
        strOrEmpty(advisory.title || item.title),
      ),
    );
  }
  return rows;
}

export function select(rows: AdvisoryRow[]): [AdvisoryRow[], AdvisoryRow[]] {
  const kept = rows.filter(
    (row) => KEEP.has(row.severity) || row.severity === "unknown",
  );
  const dropped = rows.filter((row) => DROP.has(row.severity));
  return [kept, dropped];
}

export function parseFeed(data: unknown, ecosystem: string): AdvisoryRow[] {
  if (!isRecord(data)) {
    throw new Error("audit JSON must be an object");
  }
  if (ecosystem === "npm") {
    return fromNpm(data);
  }
  if (ecosystem === "pip") {
    return fromPip(data);
  }
  if (ecosystem === "cargo") {
    return fromCargo(data);
  }
  if ("vulnerabilities" in data && isRecord(data.vulnerabilities)) {
    return fromNpm(data);
  }
  if ("dependencies" in data) {
    return fromPip(data);
  }
  return fromCargo(data);
}

export function render(kept: AdvisoryRow[], dropped: AdvisoryRow[]): string {
  const lines: string[] = ["# Advisory filter", ""];
  if (kept.length === 0) {
    lines.push("No critical, high, or unknown-severity advisories.");
  } else {
    lines.push("| Severity | Package | Id | Title |");
    lines.push("| --- | --- | --- | --- |");
    for (const row of kept) {
      lines.push(
        `| ${row.severity} | ${row.package} | ${row.id} | ${row.title} |`,
      );
    }
  }
  lines.push("");
  lines.push(`Kept ${kept.length}. Dropped ${dropped.length} moderate-or-lower.`);
  lines.push(
    "Unknown severity is kept so it can be checked. Confirm reachability before reporting.",
  );
  return lines.join("\n");
}

export function selfTest(): number {
  const npm = {
    vulnerabilities: {
      "left-pad": {
        name: "left-pad",
        severity: "low",
        via: [{ title: "noise" }],
      },
      "auth-lib": {
        name: "auth-lib",
        severity: "high",
        via: [{ title: "auth bypass class", source: 1 }],
      },
      mystery: { name: "mystery", severity: "", via: ["nested"] },
    },
  };
  let [kept, dropped] = select(parseFeed(npm, "npm"));
  assert.deepEqual(
    kept.map((row) => row.package),
    ["auth-lib", "mystery"],
  );
  assert.deepEqual(
    dropped.map((row) => row.package),
    ["left-pad"],
  );

  const pip = {
    dependencies: [
      { name: "req", vulns: [{ id: "PYSEC-1", description: "check me" }] },
    ],
  };
  [kept, dropped] = select(parseFeed(pip, "pip"));
  assert.equal(kept[0].severity, "unknown");
  assert.equal(kept[0].id, "PYSEC-1");

  const cargo = {
    vulnerabilities: {
      list: [
        {
          package: { name: "rustls" },
          advisory: { id: "RUSTSEC-1", severity: "critical", title: "parser" },
        },
      ],
    },
  };
  [kept, dropped] = select(parseFeed(cargo, "cargo"));
  assert.equal(kept[0].id, "RUSTSEC-1");
  assert.equal(kept[0].severity, "critical");

  const moderate = {
    advisories: [{ id: "X", package: "p", severity: "moderate", title: "skip" }],
  };
  [kept, dropped] = select(parseFeed(moderate, "cargo"));
  assert.deepEqual(kept, []);
  assert.equal(dropped.length, 1);

  process.stdout.write("filter_advisories self-test ok\n");
  return 0;
}

interface ParsedArgs {
  help: boolean;
  ecosystem: string;
  selfTest: boolean;
  filePath?: string;
}

function takeValue(
  argv: readonly string[],
  index: number,
  flag: string,
): [string, number] {
  const raw = argv[index];
  const eq = raw.indexOf("=");
  if (eq !== -1) {
    return [raw.slice(eq + 1), index];
  }
  if (index + 1 >= argv.length) {
    throw new Error(`argument ${flag}: expected one argument`);
  }
  return [argv[index + 1], index + 1];
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    help: false,
    ecosystem: "auto",
    selfTest: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--self-test") {
      parsed.selfTest = true;
    } else if (arg === "--ecosystem" || arg.startsWith("--ecosystem=")) {
      const [val, next] = takeValue(argv, i, "--ecosystem");
      i = next;
      if (!ECOSYSTEMS.has(val)) {
        throw new Error(
          `argument --ecosystem: invalid choice: '${val}' (choose from 'npm', 'pip', 'cargo', 'auto')`,
        );
      }
      parsed.ecosystem = val;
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
      "Usage: node filter_advisories.ts [--ecosystem npm|pip|cargo|auto] [--self-test] [path]\n\n" +
        "Filter ecosystem audit JSON to critical and high advisories.\n",
    );
    return 0;
  }
  if (args.selfTest) {
    return selfTest();
  }
  try {
    const raw = args.filePath
      ? fs.readFileSync(args.filePath, "utf8")
      : fs.readFileSync(0, "utf8");
    const data = JSON.parse(raw) as unknown;
    const [kept, dropped] = select(parseFeed(data, args.ecosystem));
    process.stdout.write(`${render(kept, dropped)}\n`);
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
    return (
      path.resolve(process.argv[1]) ===
      path.resolve(fileURLToPath(import.meta.url))
    );
  }
}

if (isMainModule()) {
  process.exitCode = main();
}
