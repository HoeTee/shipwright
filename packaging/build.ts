#!/usr/bin/env node
/**
 * Build four local Shipwright ZIPs and file manifests from a pinned commit.
 */

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const THIS_FILE = fileURLToPath(import.meta.url);
export const ROOT = path.resolve(path.dirname(THIS_FILE), "..");
export const HOSTS = ["codex", "claude-code", "cursor", "opencode"] as const;
export type HostName = (typeof HOSTS)[number];

export const BASELINE = "131a211f61cdbf64f14cbecf66841f3643708eeb";
export const PRODUCT = "c86d34b1c25d2061181b98cf43819a3c96ad8a31";
export const PAYLOAD = [
  "adapters",
  "agents",
  "assets",
  "references",
  "rules",
  "scripts",
  "skills",
  "LICENSE",
  "README.md",
] as const;

const SKILL_PATH = /^skills\/([^/]+)\/SKILL\.md$/;
export const TEST_DIRS = new Set(["test", "tests", "__pycache__"]);
export const TEST_SUFFIXES = [
  ".test.ts",
  ".test.js",
  ".test.mjs",
  ".test-helper.ts",
  ".compile.ts",
  ".pyc",
] as const;

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join("/");
}

export function isTestAsset(relPosix: string): boolean {
  const parts = relPosix.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0) {
    return false;
  }
  if (parts.some((part) => TEST_DIRS.has(part))) {
    return true;
  }
  const name = parts[parts.length - 1];
  return (
    (name.startsWith("test_") && name.endsWith(".py")) ||
    TEST_SUFFIXES.some((suffix) => name.endsWith(suffix))
  );
}

export function files(root: string): string[] {
  const found: string[] = [];
  function walk(current: string): void {
    for (const entry of fs.readdirSync(current)) {
      const full = path.join(current, entry);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) {
        walk(full);
      } else if (stat.isFile()) {
        found.push(full);
      }
    }
  }
  walk(root);
  return found.sort((a, b) =>
    Buffer.compare(
      Buffer.from(toPosix(path.relative(root, a)), "utf8"),
      Buffer.from(toPosix(path.relative(root, b)), "utf8"),
    ),
  );
}

export function stripTestAssets(root: string): void {
  for (const filePath of files(root)) {
    if (isTestAsset(toPosix(path.relative(root, filePath)))) {
      fs.unlinkSync(filePath);
    }
  }
  const dirs: string[] = [];
  function walkDirs(current: string): void {
    for (const entry of fs.readdirSync(current)) {
      const full = path.join(current, entry);
      if (fs.statSync(full).isDirectory()) {
        dirs.push(full);
        walkDirs(full);
      }
    }
  }
  walkDirs(root);
  dirs.sort(
    (a, b) =>
      path.relative(root, b).split(path.sep).length -
      path.relative(root, a).split(path.sep).length,
  );
  for (const dir of dirs) {
    if (fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir);
    }
  }
}

export function normalizeLf(filePath: string): void {
  const raw = fs.readFileSync(filePath);
  const text = raw.toString("latin1").replace(/\r\n/g, "\n");
  fs.writeFileSync(filePath, Buffer.from(text, "latin1"));
}

function git(...args: string[]): Buffer {
  const res = spawnSync("git", args, {
    cwd: ROOT,
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    const stderr = res.stderr ? res.stderr.toString("utf8").trim() : "";
    throw new Error(`git ${args.join(" ")} failed (exit ${res.status}): ${stderr}`);
  }
  return res.stdout ?? Buffer.alloc(0);
}

function sha(data: Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function jsonBytes(data: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function writeJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, jsonBytes(data));
}

export function fileManifest(root: string): Buffer {
  const lines = files(root).map(
    (filePath) => `${sha(fs.readFileSync(filePath))}\t${toPosix(path.relative(root, filePath))}\n`,
  );
  return Buffer.from(lines.join(""), "utf8");
}

function script(root: string, relPath: string, ...args: string[]): void {
  const res = spawnSync(process.execPath, [path.join(root, relPath), ...args], {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    throw new Error(`node ${relPath} ${args.join(" ")} failed (exit ${res.status})`);
  }
}

export function publicNames(paths: Iterable<string>): Set<string> {
  const found = new Set<string>();
  for (const item of paths) {
    const match = SKILL_PATH.exec(item);
    if (match) {
      found.add(match[1]);
    }
  }
  return found;
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function extractTrackedPayload(commit: string, dest: string): void {
  const treeRaw = git("ls-tree", "-r", "-z", commit, "--", ...PAYLOAD);
  const entries: Array<{ mode: string; oid: string; rel: string }> = [];
  let offset = 0;
  while (offset < treeRaw.length) {
    const nul = treeRaw.indexOf(0, offset);
    if (nul < 0) break;
    const record = treeRaw.subarray(offset, nul).toString("utf8");
    offset = nul + 1;
    const tab = record.indexOf("\t");
    if (tab < 0) continue;
    const meta = record.slice(0, tab).split(" ");
    const rel = record.slice(tab + 1);
    const mode = meta[0];
    const type = meta[1];
    const oid = meta[2];
    if (type === "blob") {
      entries.push({ mode, oid, rel });
    }
  }

  if (entries.length === 0) {
    throw new Error(`No tracked payload files found at commit ${commit}`);
  }

  const batchInput = `${entries.map((entry) => entry.oid).join("\n")}\n`;
  const res = spawnSync("git", ["cat-file", "--batch"], {
    cwd: ROOT,
    input: batchInput,
    maxBuffer: 512 * 1024 * 1024,
    windowsHide: true,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    const stderr = res.stderr ? res.stderr.toString("utf8").trim() : "";
    throw new Error(`git cat-file --batch failed (exit ${res.status}): ${stderr}`);
  }

  const out = res.stdout ?? Buffer.alloc(0);
  let cursor = 0;
  for (const entry of entries) {
    const nl = out.indexOf(0x0a, cursor);
    if (nl < 0) {
      throw new Error(`Unexpected end of git cat-file --batch stream for ${entry.rel}`);
    }
    const header = out.subarray(cursor, nl).toString("utf8");
    cursor = nl + 1;
    const parts = header.split(" ");
    if (parts.length !== 3 || parts[1] !== "blob") {
      throw new Error(`Unexpected git cat-file header for ${entry.rel}: ${header}`);
    }
    const size = Number.parseInt(parts[2], 10);
    const content = out.subarray(cursor, cursor + size);
    cursor += size + 1; // trailing LF

    const target = path.join(dest, ...entry.rel.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    if (entry.mode === "100755" && process.platform !== "win32") {
      fs.chmodSync(target, 0o755);
    }
  }
}

/**
 * Write a deterministic stored-entry ZIP archive:
 * - Fixed DOS timestamp: 1980-01-01 00:00:00 (date=0x0021, time=0x0000)
 * - Unix creator (3) + POSIX file mode (0100755 for .sh else 0100644)
 * - Forward-slash POSIX paths sorted by UTF-8 bytes
 * - UTF-8 flag bit 11 set
 */
export function archive(releaseDir: string): string {
  const target = `${releaseDir}.zip`;
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const allFiles = files(releaseDir);

  if (allFiles.length > 0xffff) {
    throw new Error(`ZIP entry count exceeds 16-bit limit: ${allFiles.length}`);
  }

  for (const filePath of allFiles) {
    const relPosix = toPosix(path.relative(releaseDir, filePath));
    const nameBytes = Buffer.from(relPosix, "utf8");
    const data = fs.readFileSync(filePath);
    const crc = zlib.crc32(data) >>> 0;
    const size = data.length;
    const flags = 0x0800; // UTF-8 filename flag (bit 11)
    const dosTime = 0x0000;
    const dosDate = 0x0021; // 1980-01-01
    const unixMode = path.extname(filePath) === ".sh" ? 0o100755 : 0o100644;
    const externalAttr = (unixMode << 16) >>> 0;

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(0, 8); // method: stored
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length
    localParts.push(localHeader, nameBytes, data);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Unix (3) + v2.0
    centralHeader.writeUInt16LE(20, 6); // version needed: 2.0
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(0, 10); // method: stored
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(externalAttr, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBytes);

    offset += localHeader.length + nameBytes.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // cd start disk
  eocd.writeUInt16LE(allFiles.length, 8);
  eocd.writeUInt16LE(allFiles.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  fs.writeFileSync(target, Buffer.concat([...localParts, centralDir, eocd]));
  return target;
}

function buildHost(
  stage: string,
  name: HostName,
  source: string,
  commit: string,
  version: string,
  expected: ReadonlySet<string>,
): [string, string] {
  const release = path.join(stage, `shipwright-${version}-${name}`);
  const payloadDir = name === "codex" ? `plugins/shipwright-${version}` : ".";
  const plugin = path.resolve(release, payloadDir);
  fs.cpSync(source, plugin, { recursive: true });

  const legacy = JSON.parse(
    git("show", `${commit}:.codex-plugin/plugin.json`).toString("utf8"),
  ) as Record<string, unknown>;
  const identity: Record<string, unknown> = {
    version,
    name: legacy["name"],
    description: legacy["description"],
    author: legacy["author"],
    homepage: legacy["homepage"],
    repository: legacy["repository"],
    license: legacy["license"],
    keywords: legacy["keywords"],
  };

  if (name === "codex") {
    const manifest = { ...legacy, version };
    writeJson(path.join(plugin, ".codex-plugin/plugin.json"), manifest);
    fs.writeFileSync(
      path.join(release, "README.md"),
      "# Shipwright for Codex\n\n" +
        "Register this extracted folder as a Codex local marketplace. " +
        `See [installation and verification](${payloadDir}/README.md).\n`,
      "utf8",
    );
    writeJson(path.join(release, ".agents/plugins/marketplace.json"), {
      name: "shipwright-local",
      interface: { displayName: "Shipwright Local" },
      plugins: [
        {
          name: "shipwright",
          source: { source: "local", path: `./${payloadDir}` },
          policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
          category: "Developer Tools",
        },
      ],
    });
  }

  if (name === "claude-code") {
    const claudePlugin: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(identity)) {
      if (k !== "license") claudePlugin[k] = v;
    }
    writeJson(path.join(plugin, ".claude-plugin/plugin.json"), claudePlugin);
    writeJson(path.join(release, ".claude-plugin/marketplace.json"), {
      name: "shipwright-local",
      owner: identity["author"],
      description: identity["description"],
      plugins: [{ name: "shipwright", source: "./", version }],
    });
  }

  if (name === "cursor") {
    writeJson(path.join(plugin, ".cursor-plugin/plugin.json"), {
      ...identity,
      displayName: "Shipwright",
      logo: "assets/shipwright-icon.svg",
      skills: "./skills/",
    });
    writeJson(path.join(release, ".cursor-plugin/marketplace.json"), {
      name: "shipwright-local",
      owner: identity["author"],
      metadata: { description: identity["description"], version },
      plugins: [{ name: "shipwright", source: "./", description: identity["description"] }],
    });
  }

  if (name === "opencode") {
    writeJson(path.join(plugin, "opencode.json"), { skills: ["./skills"] });
    script(plugin, "scripts/build_opencode_index.ts");
    normalizeLf(path.join(plugin, "skills/index.json"));
    script(plugin, "scripts/build_opencode_index.ts", "--check");
    const catalog = JSON.parse(
      fs.readFileSync(path.join(plugin, "skills/index.json"), "utf8"),
    ) as { skills: Array<{ name: string }> };
    const foundNames = new Set(catalog.skills.map((entry) => entry.name));
    if (!setsEqual(foundNames, expected)) {
      throw new Error("OpenCode catalog differs from the public skills");
    }
  }

  script(plugin, "scripts/check_distribution.ts", "--root", plugin);
  writeJson(path.join(plugin, "distribution.json"), {
    name: "shipwright",
    version,
    variant: name,
    published: false,
    source_commit: commit,
    accepted_product_commit: PRODUCT,
    skill_count: expected.size,
    payload_sha256: sha(fileManifest(plugin)),
  });

  return [release, plugin];
}

export function build(commit: string, outputDir: string): void {
  const output = path.resolve(outputDir);
  if (!/^[a-f0-9]{40}$/.test(commit)) {
    throw new Error("--commit requires the full lowercase Git SHA");
  }
  if (git("rev-parse", `${commit}^{commit}`).toString("utf8").trim() !== commit) {
    throw new Error("--commit must identify a commit");
  }

  const pinnedRecipe = git("show", `${commit}:packaging/build.ts`)
    .toString("latin1")
    .replace(/\r\n/g, "\n");
  const currentRecipe = fs
    .readFileSync(THIS_FILE)
    .toString("latin1")
    .replace(/\r\n/g, "\n");
  if (pinnedRecipe !== currentRecipe) {
    throw new Error("Run the build recipe from the pinned commit");
  }

  const distMeta = JSON.parse(
    git("show", `${commit}:distribution.json`).toString("utf8"),
  ) as { version: string };
  const version = distMeta.version;
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("Invalid release version (expected MAJOR.MINOR.PATCH)");
  }

  const catalog = (
    JSON.parse(git("show", `${commit}:skills/index.json`).toString("utf8")) as {
      skills: Array<{ name: string }>;
    }
  ).skills;
  const expected = new Set(catalog.map((entry) => entry.name));
  if (expected.size === 0 || expected.size !== catalog.length) {
    throw new Error("The committed public skill catalog is empty or contains duplicates");
  }

  if (fs.existsSync(output)) {
    throw new Error(`Choose a new output directory: ${output}`);
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });

  const stage = fs.mkdtempSync(path.join(path.dirname(output), "shipwright-build-"));
  try {
    const source = path.join(stage, "source");
    extractTrackedPayload(commit, source);

    const extractedSkills = publicNames(
      files(source).map((filePath) => toPosix(path.relative(source, filePath))),
    );
    if (!setsEqual(extractedSkills, expected)) {
      throw new Error("The public skill set differs from the committed catalog");
    }

    script(source, "scripts/build_opencode_index.ts", "--check");
    stripTestAssets(source);
    script(source, "scripts/build_opencode_index.ts");
    normalizeLf(path.join(source, "skills/index.json"));
    script(source, "scripts/build_opencode_index.ts", "--check");

    const metadata: Record<string, unknown> = {};
    for (const name of HOSTS) {
      const [release, plugin] = buildHost(stage, name, source, commit, version, expected);
      const zipPath = archive(release);
      const manifestPath = `${release}.files.tsv`;
      const manifestBytes = fileManifest(release);
      fs.writeFileSync(manifestPath, manifestBytes);
      const pluginRootRel = toPosix(path.relative(release, plugin)) || ".";
      metadata[name] = {
        tree: path.basename(release),
        plugin_root: pluginRootRel,
        files: files(release).length,
        file_manifest: path.basename(manifestPath),
        tree_sha256: sha(manifestBytes),
        zip: path.basename(zipPath),
        zip_sha256: sha(fs.readFileSync(zipPath)),
      };
    }

    writeJson(path.join(stage, "release.json"), {
      source_commit: commit,
      accepted_product_commit: PRODUCT,
      version,
      public_skills: [...expected].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      variants: metadata,
    });

    fs.mkdirSync(output);
    for (const entry of fs.readdirSync(stage)) {
      const srcPath = path.join(stage, entry);
      if (srcPath !== source) {
        fs.renameSync(srcPath, path.join(output, entry));
      }
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

function parseArgs(argv: readonly string[]): {
  commit: string;
  output: string;
  help: boolean;
} {
  let commit: string | undefined;
  let output: string | undefined;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--commit") {
      if (i + 1 >= argv.length) throw new Error("--commit requires a SHA");
      commit = argv[++i];
    } else if (arg.startsWith("--commit=")) {
      commit = arg.slice("--commit=".length);
    } else if (arg === "--output") {
      if (i + 1 >= argv.length) throw new Error("--output requires a path");
      output = argv[++i];
    } else if (arg.startsWith("--output=")) {
      output = arg.slice("--output=".length);
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }

  if (!help) {
    if (!commit) throw new Error("missing required option: --commit");
    if (!output) throw new Error("missing required option: --output");
  }

  return { commit: commit ?? "", output: output ?? "", help };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(
      "Usage: node packaging/build.ts --commit <40-hex-sha> --output <new-dir>\n\n" +
        "Build four local Shipwright ZIPs and file manifests from a pinned commit.\n",
    );
    return 0;
  }
  build(args.commit, args.output);
  return 0;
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
  try {
    process.exitCode = main();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
