#!/usr/bin/env node
/** Verify the playbook migration against the pinned archive and pilot checkout. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const THIS_FILE = fileURLToPath(import.meta.url);
export const ROOT = path.resolve(path.dirname(THIS_FILE), "..", "..");
export const PILOT = "b15c34066b6fbf80ce136ce57b5f610471467c6f";
export const UPSTREAM = "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb";
export const ARCHIVE_SHA = "9b976ca8802495a748c311e643ffe32dbf573815de5027dfe49aae5130ccd0d9";
export const FLOW = "skills/shipwright-flow/SKILL.md";
export const HANDOFF = "references/flow-handoff.md";

const ROUTE_RE = /^\| (.+?) \| `\.\/playbooks\/([a-z-]+\.md)` \| `([a-z-]+)` \|$/gm;
const STEP_RE = /^([1-9]\d*)\. \*\*`([a-z-]+)`\*\*\./gm;
const STEP_LINE_RE = /^[1-9]\d*\. /gm;
const SKILL_RE = /^skills\/[^/]+\/SKILL\.md$/;

const PROJECT_ENTRIES = new Set([
  "skills/shipwright-architect/SKILL.md",
  "skills/shipwright-prove-create/SKILL.md",
  "skills/shipwright-prove-maintain/SKILL.md",
  "skills/shipwright-reflect/SKILL.md",
  "skills/shipwright-rules/SKILL.md",
  "skills/shipwright-trail/SKILL.md",
  "skills/shipwright-verify-create/SKILL.md",
  "skills/shipwright-verify-maintain/SKILL.md",
]);
const STATECHART = "skills/shipwright-statechart/SKILL.md";
const SETUP = "skills/shipwright-setup/SKILL.md";
const DELIVERY_ENTRIES = new Set(
  ["fix", "land", "recap", "review", "ship", "signoff", "test", "watch"].map(
    (name) => `skills/shipwright-${name}/SKILL.md`,
  ),
);

function read(filePath: string): string {
  return fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
}

function git(...args: string[]): string {
  const res = spawnSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed (${res.status}): ${res.stderr}`);
  }
  return (res.stdout ?? "").replace(/\r\n/g, "\n");
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
}

interface ParsedZip {
  comment: Buffer;
  entries: Map<string, ZipEntry>;
  readEntry(name: string): Buffer;
}

function openZip(buf: Buffer): ParsedZip {
  let eocd = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocd = i;
        break;
      }
    }
  }
  if (eocd === -1) {
    throw new Error("Invalid ZIP archive: EOCD not found");
  }
  const totalEntries = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const commentLen = buf.readUInt16LE(eocd + 20);
  const comment = buf.subarray(eocd + 22, eocd + 22 + commentLen);

  const entries = new Map<string, ZipEntry>();
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("Invalid ZIP archive: bad central directory header");
    }
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const entryCommentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    entries.set(name, { name, method, compressedSize, localHeaderOffset });
    pos += 46 + nameLen + extraLen + entryCommentLen;
  }

  return {
    comment,
    entries,
    readEntry(name: string): Buffer {
      const entry = entries.get(name);
      if (!entry) {
        throw new Error(`ZIP entry not found: ${name}`);
      }
      if (buf.readUInt32LE(entry.localHeaderOffset) !== 0x04034b50) {
        throw new Error(`Invalid ZIP local header for ${name}`);
      }
      const localNameLen = buf.readUInt16LE(entry.localHeaderOffset + 26);
      const localExtraLen = buf.readUInt16LE(entry.localHeaderOffset + 28);
      const dataStart = entry.localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + entry.compressedSize);
      if (entry.method === 0) {
        return compressed;
      }
      if (entry.method === 8) {
        return zlib.inflateRawSync(compressed);
      }
      throw new Error(`Unsupported ZIP compression method ${entry.method} for ${name}`);
    },
  };
}

function parseTsv(rawText: string): Array<Record<string, string>> {
  const text = rawText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === "\t") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  if (rows.length === 0) {
    return [];
  }
  const headers = rows[0];
  const records: Array<Record<string, string>> = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r];
    if (cells.length === 1 && cells[0] === "") {
      continue;
    }
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      obj[headers[c]] = cells[c] ?? "";
    }
    records.push(obj);
  }
  return records;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchAllTuples(text: string, regex: RegExp): string[][] {
  const copy = new RegExp(regex.source, regex.flags);
  const results: string[][] = [];
  let match: RegExpExecArray | null;
  while ((match = copy.exec(text)) !== null) {
    results.push(match.slice(1));
  }
  return results;
}

function setsEqual<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export function upstreamPlaybooks(
  archivePath: string,
  dispositionPath: string,
): [Set<string>, string] {
  const bytes = fs.readFileSync(archivePath);
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  assert.equal(digest, ARCHIVE_SHA, "Archive SHA-256");

  const pinned = openZip(bytes);
  assert.equal(pinned.comment.toString("ascii"), UPSTREAM, "Archive revision");
  const prefix = `plugins-${UPSTREAM}/pstack/`;
  const playbookPrefix = `${prefix}skills/poteto-mode/playbooks/`;
  const source = new Set<string>();
  for (const name of pinned.entries.keys()) {
    if (name.startsWith(playbookPrefix) && name.endsWith(".md")) {
      source.add(name.slice(playbookPrefix.length));
    }
  }
  const licenseText = pinned.readEntry(`${prefix}LICENSE`).toString("utf8");

  const rows = parseTsv(fs.readFileSync(dispositionPath, "utf8"));
  const planned = rows
    .filter((row) => row.kind === "playbook" && row.decision === "adapt")
    .map((row) => row.upstream_id);
  assert.ok(
    planned.length === 22 && source.size === 22 && setsEqual(new Set(planned), source),
    `Playbook mismatch: planned=${JSON.stringify(planned)} source=${JSON.stringify([...source])}`,
  );
  return [source, licenseText];
}

export function checkRoutes(
  root: string,
  upstream: Set<string>,
  licenseText: string,
): void {
  const flow = path.join(root, FLOW);
  const bank = path.join(path.dirname(flow), "playbooks");
  const notice = read(path.join(bank, "attribution.md"));
  assert.ok(
    notice.includes(UPSTREAM) && notice.includes(ARCHIVE_SHA),
    "Missing upstream pin in attribution",
  );
  const marker = "\nMIT License\n";
  const markerIdx = notice.indexOf(marker);
  assert.ok(markerIdx !== -1, "MIT notice");
  const noticeLicenseWords = notice.slice(markerIdx).trim().split(/\s+/);
  const upstreamLicenseWords = licenseText.trim().split(/\s+/);
  assert.deepEqual(noticeLicenseWords, upstreamLicenseWords, "MIT notice");

  const routes = matchAllTuples(read(flow), ROUTE_RE);
  const bankNames = new Set(
    fs
      .readdirSync(bank)
      .filter((name) => name.endsWith(".md") && name !== "attribution.md"),
  );
  const routeNames = new Set(routes.map(([, name]) => name));
  assert.ok(
    routes.length === upstream.size &&
      setsEqual(routeNames, bankNames) &&
      setsEqual(bankNames, upstream),
    `Route set mismatch: routes=${JSON.stringify([...routeNames])} bank=${JSON.stringify([...bankNames])}`,
  );

  const pilotRoutes = new Map<string, string>();
  for (const [, name, step] of matchAllTuples(git("show", `${PILOT}:${FLOW}`), ROUTE_RE)) {
    pilotRoutes.set(name, step);
  }

  for (const [outcome, name, entry] of routes) {
    const methodPath = path.join(bank, name);
    const method = read(methodPath);
    const steps = matchAllTuples(method, STEP_RE);
    const numbers = steps.map(([num]) => Number.parseInt(num, 10));
    const ids = steps.map(([, step]) => step);
    const lineCount = matchAllTuples(method, STEP_LINE_RE).length;
    assert.equal(lineCount, ids.length, `${name}: every numbered step needs an ID`);
    assert.deepEqual(
      numbers,
      Array.from({ length: ids.length }, (_, idx) => idx + 1),
      `${name}: non-sequential step numbers`,
    );
    assert.equal(ids.length, new Set(ids).size, `${name}: duplicate step IDs`);
    assert.ok(ids.length > 0 && ids[0] === entry, `${name}: entry ${entry} != ${ids[0]}`);

    if (pilotRoutes.has(name)) {
      const relPosix = path.relative(root, methodPath).split(path.sep).join("/");
      const pilotIds = matchAllTuples(git("show", `${PILOT}:${relPosix}`), STEP_RE).map(
        ([, step]) => step,
      );
      assert.deepEqual(pilotIds, ids, `${name}: pilot step IDs must survive the migration`);
    }
    process.stdout.write(`${name} [${ids.join(", ")}] ${outcome}\n`);
  }
}

export function checkPublicEntries(
  root: string,
  projectVerification: boolean,
  setupModels: boolean,
  orcaDispatch = false,
  delivery = false,
): number {
  const baseline = new Set(
    git("ls-tree", "-r", "--name-only", PILOT, "skills")
      .split("\n")
      .filter((name) => SKILL_RE.test(name)),
  );
  const skillsDir = path.join(root, "skills");
  const installed = new Set<string>();
  for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillPath = path.join(skillsDir, entry.name, "SKILL.md");
    if (fs.existsSync(skillPath) && fs.statSync(skillPath).isFile()) {
      installed.add(`skills/${entry.name}/SKILL.md`);
    }
  }
  const expectedNames = new Set(baseline);
  if (projectVerification) {
    expectedNames.add(STATECHART);
  }
  assert.equal(baseline.size, 51, `Expected 51 baseline skills, got ${baseline.size}`);
  assert.ok(
    setsEqual(installed, expectedNames),
    `Installed skills mismatch: extra=${JSON.stringify([...installed].filter((x) => !expectedNames.has(x)))} missing=${JSON.stringify([...expectedNames].filter((x) => !installed.has(x)))}`,
  );

  const updatedEntries = new Set<string>([FLOW]);
  if (delivery) {
    for (const entry of DELIVERY_ENTRIES) {
      updatedEntries.add(entry);
    }
    assert.ok(
      read(path.join(root, FLOW)).includes("../../references/delivery.md"),
      "Missing explicit delivery procedure",
    );
  }
  if (projectVerification) {
    for (const entry of PROJECT_ENTRIES) {
      updatedEntries.add(entry);
    }
    updatedEntries.add(STATECHART);
  }
  if (setupModels) {
    updatedEntries.add(SETUP);
    const resolver = path.join(path.dirname(path.join(root, SETUP)), "resolve_models.ts");
    assert.ok(fs.existsSync(resolver) && fs.statSync(resolver).isFile(), "Missing setup model resolver");
  }
  if (orcaDispatch) {
    for (const caller of ["build", "swarm", "arena"]) {
      const entry = `skills/shipwright-${caller}/SKILL.md`;
      updatedEntries.add(entry);
      assert.ok(
        read(path.join(root, entry)).includes("../../adapters/dispatch.md"),
        `${entry}: Missing shared dispatch`,
      );
    }
    const privateAdapter = path.join(root, "adapters/orca/skills/shipwright-orca/SKILL.md");
    assert.ok(
      fs.existsSync(privateAdapter) && fs.statSync(privateAdapter).isFile(),
      "Missing private adapter",
    );
  }

  for (const name of [...expectedNames].sort()) {
    const expected = path.basename(path.dirname(name));
    const body = read(path.join(root, name));
    assert.match(body, new RegExp(`^---\\nname: ${escapeRegExp(expected)}\\n`), `${name}: bad frontmatter`);
    if (!updatedEntries.has(name)) {
      assert.equal(body, git("show", `${PILOT}:${name}`), `${name}: direct skill changed`);
    }
  }

  const original = git("show", `${PILOT}:${HANDOFF}`);
  const handoff = read(path.join(root, HANDOFF));
  if (projectVerification) {
    assert.ok(handoff.startsWith(`${original}\n`), "Version 1 handoff changed");
    assert.ok(handoff.includes("./project-work.md"), "Flow must load project reads");
    const projectWork = path.join(root, "references/project-work.md");
    assert.ok(fs.existsSync(projectWork) && fs.statSync(projectWork).isFile());
  } else {
    assert.equal(handoff, original, "Version 1 handoff changed");
  }
  return installed.size;
}

interface ParsedArgs {
  help: boolean;
  archive?: string;
  disposition?: string;
  root: string;
  projectVerification: boolean;
  setupModels: boolean;
  orcaDispatch: boolean;
  delivery: boolean;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    help: false,
    root: ROOT,
    projectVerification: false,
    setupModels: false,
    orcaDispatch: false,
    delivery: false,
  };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      parsed.help = true;
    } else if (arg === "--root") {
      if (i + 1 >= argv.length) {
        throw new Error("argument --root: expected one argument");
      }
      parsed.root = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--root=")) {
      parsed.root = arg.slice("--root=".length);
    } else if (arg === "--project-verification") {
      parsed.projectVerification = true;
    } else if (arg === "--setup-models") {
      parsed.setupModels = true;
    } else if (arg === "--orca-dispatch") {
      parsed.orcaDispatch = true;
    } else if (arg === "--delivery") {
      parsed.delivery = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized argument: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  if (!parsed.help) {
    if (positional.length !== 2) {
      throw new Error("the following arguments are required: archive, disposition");
    }
    parsed.archive = positional[0];
    parsed.disposition = positional[1];
  }
  return parsed;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let args: ParsedArgs;
  try {
    args = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(
      "Usage: node tests/flow-routing/check_migration.ts <archive> <disposition> [options]\n\n" +
        "Verify the playbook migration against the pinned archive and pilot checkout.\n\n" +
        "Options:\n" +
        `  --root <path>            repository root (default: ${ROOT})\n` +
        "  --project-verification   include project verification entries\n" +
        "  --setup-models           include setup model resolver checks\n" +
        "  --orca-dispatch          include Orca dispatch adapter checks\n" +
        "  --delivery               include delivery skill entries\n" +
        "  -h, --help               show this help message and exit\n",
    );
    return 0;
  }

  const root = path.resolve(args.root);
  const [names, licenseText] = upstreamPlaybooks(args.archive!, args.disposition!);
  checkRoutes(root, names, licenseText);
  const count = checkPublicEntries(
    root,
    args.projectVerification,
    args.setupModels,
    args.orcaDispatch,
    args.delivery,
  );
  process.stdout.write(
    `PASS: 22 pinned routes with ordered step IDs, ${count} public entries, intact handoff v1 and MIT notice.\n`,
  );
  return 0;
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(THIS_FILE);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(THIS_FILE);
  }
}

if (isMainModule()) {
  process.exitCode = main();
}
