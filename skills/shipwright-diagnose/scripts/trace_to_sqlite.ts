#!/usr/bin/env node
/**
 * Load a trace or CPU profile into sqlite so it can be queried.
 *
 * Accepts a Chrome trace JSON (`traceEvents`) or a DevTools `.cpuprofile`
 * (`nodes` plus `samples`). A `.gz` file is decompressed first. The artifact
 * is read only. The sqlite file is the queryable shape from the trace-forensics
 * playbook: one row per event, sample, or node.
 */

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function loadJson(filePath: string): unknown {
  if (path.extname(filePath) === ".gz") {
    const compressed = fs.readFileSync(filePath);
    const text = zlib.gunzipSync(compressed).toString("utf8");
    return JSON.parse(text);
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function create(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE events (
      id INTEGER PRIMARY KEY,
      name TEXT,
      cat TEXT,
      ph TEXT,
      ts REAL,
      dur REAL,
      pid INTEGER,
      tid INTEGER
    );
    CREATE TABLE nodes (
      id INTEGER PRIMARY KEY,
      function_name TEXT,
      url TEXT,
      line INTEGER,
      hit_count INTEGER
    );
    CREATE TABLE samples (
      ord INTEGER PRIMARY KEY,
      node_id INTEGER
    );
  `);
}

export function fillTrace(db: DatabaseSync, events: readonly unknown[]): number {
  const stmt = db.prepare(
    "INSERT INTO events (name, cat, ph, ts, dur, pid, tid) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  let count = 0;
  db.exec("BEGIN");
  try {
    for (const event of events) {
      if (!isRecord(event)) continue;
      stmt.run(
        String(event.name ?? ""),
        String(event.cat ?? ""),
        String(event.ph ?? ""),
        Number(event.ts || 0),
        Number(event.dur || 0),
        Math.trunc(Number(event.pid || 0)),
        Math.trunc(Number(event.tid || 0)),
      );
      count += 1;
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return count;
}

export function fillProfile(
  db: DatabaseSync,
  profile: Record<string, unknown>,
): [number, number] {
  const nodeStmt = db.prepare(
    "INSERT INTO nodes (id, function_name, url, line, hit_count) VALUES (?, ?, ?, ?, ?)",
  );
  const sampleStmt = db.prepare("INSERT INTO samples (ord, node_id) VALUES (?, ?)");
  const rawNodes = Array.isArray(profile.nodes) ? profile.nodes : [];
  const rawSamples = Array.isArray(profile.samples) ? profile.samples : [];
  let nodeCount = 0;
  let sampleCount = 0;

  db.exec("BEGIN");
  try {
    for (const rawNode of rawNodes) {
      if (!isRecord(rawNode)) continue;
      const frame = isRecord(rawNode.callFrame) ? rawNode.callFrame : {};
      nodeStmt.run(
        Math.trunc(Number(rawNode.id || 0)),
        String(frame.functionName ?? ""),
        String(frame.url ?? ""),
        Math.trunc(Number(frame.lineNumber || 0)),
        Math.trunc(Number(rawNode.hitCount || 0)),
      );
      nodeCount += 1;
    }
    for (let index = 0; index < rawSamples.length; index++) {
      sampleStmt.run(index, Math.trunc(Number(rawSamples[index])));
      sampleCount += 1;
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return [nodeCount, sampleCount];
}

export function report(db: DatabaseSync): string[] {
  const lines: string[] = [];
  const eventCountRow = db.prepare("SELECT COUNT(*) AS count FROM events").get() as {
    count: number | bigint;
  };
  const eventCount = Number(eventCountRow.count);
  if (eventCount > 0) {
    lines.push(`events=${eventCount}`);
    const eventRows = db
      .prepare(
        "SELECT name, SUM(dur) AS total FROM events GROUP BY name ORDER BY total DESC LIMIT 10",
      )
      .all() as Array<{ name: string; total: number }>;
    for (const row of eventRows) {
      lines.push(`event\t${Number(row.total).toFixed(0)}\t${row.name}`);
    }
  }
  const nodeCountRow = db.prepare("SELECT COUNT(*) AS count FROM nodes").get() as {
    count: number | bigint;
  };
  const sampleCountRow = db.prepare("SELECT COUNT(*) AS count FROM samples").get() as {
    count: number | bigint;
  };
  const nodeCount = Number(nodeCountRow.count);
  const sampleCount = Number(sampleCountRow.count);
  if (nodeCount > 0) {
    lines.push(`nodes=${nodeCount} samples=${sampleCount}`);
    const sampleRows = db
      .prepare(
        `
        SELECT nodes.function_name AS function_name, COUNT(samples.node_id) AS hits
        FROM samples JOIN nodes ON nodes.id = samples.node_id
        GROUP BY nodes.function_name
        ORDER BY hits DESC
        LIMIT 10
        `,
      )
      .all() as Array<{ function_name: string; hits: number | bigint }>;
    for (const row of sampleRows) {
      lines.push(`sample\t${Number(row.hits)}\t${row.function_name}`);
    }
  }
  return lines;
}

export function convert(source: string, output: string): string[] {
  const data = loadJson(source);
  const isTrace = isRecord(data) && Array.isArray(data.traceEvents);
  const isProfile = isRecord(data) && Array.isArray(data.nodes) && "samples" in data;
  if (!isTrace && !isProfile) {
    throw new Error(`${source} is neither a Chrome trace nor a cpuprofile`);
  }
  if (fs.existsSync(output)) {
    fs.unlinkSync(output);
  }
  const db = new DatabaseSync(output);
  try {
    create(db);
    if (isTrace) {
      fillTrace(db, data.traceEvents as unknown[]);
    } else {
      fillProfile(db, data as Record<string, unknown>);
    }
    return report(db);
  } finally {
    db.close();
  }
}

function withSuffix(filePath: string, suffix: string): string {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const ext = path.extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  const next = `${stem}${suffix}`;
  if (dir === "." && !filePath.startsWith("./") && !filePath.startsWith(".\\")) {
    return next;
  }
  return path.join(dir, next);
}

export function defaultOutputPath(source: string): string {
  return withSuffix(withSuffix(source, ""), ".sqlite");
}

interface ParsedCli {
  help: boolean;
  artifact?: string;
  out?: string;
}

function parseCliArgs(argv: readonly string[]): ParsedCli {
  const parsed: ParsedCli = { help: false };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--out") {
      if (i + 1 >= argv.length) throw new Error("--out requires a value");
      parsed.out = argv[++i];
    } else if (arg.startsWith("--out=")) {
      parsed.out = arg.slice("--out=".length);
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
    parsed.artifact = positional[0];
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
    process.stdout.write("Usage: node trace_to_sqlite.ts ARTIFACT [--out PATH]\n");
    return 0;
  }
  if (!args.artifact) {
    process.stderr.write("the following arguments are required: artifact\n");
    return 2;
  }
  try {
    const output = args.out ?? defaultOutputPath(args.artifact);
    for (const line of convert(args.artifact, output)) {
      process.stdout.write(`${line}\n`);
    }
    process.stdout.write(`sqlite=${output}\n`);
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
