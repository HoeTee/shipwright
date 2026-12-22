/**
 * Verify packaging/build.ts excludes test assets cleanly from all host packages,
 * produces valid deterministic ZIPs, and verify migrate_codex_hooks.ts behavior.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import {
  HOSTS,
  files,
  isTestAsset,
  publicNames,
  stripTestAssets,
} from "../../packaging/build.ts";
import { EVENTS, migrate, parseToml } from "../../scripts/migrate_codex_hooks.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join("/");
}

function runNode(
  scriptPath: string,
  args: string[],
  cwd: string = ROOT,
): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

interface ParsedZipEntry {
  name: string;
  flags: number;
  method: number;
  dosTime: number;
  dosDate: number;
  crc32: number;
  size: number;
  versionMadeBy: number;
  externalAttr: number;
  data: Buffer;
}

/**
 * Pure-Node stored ZIP reader & CRC-32 verifier.
 */
function readAndVerifyZip(zipPath: string): ParsedZipEntry[] {
  const buf = fs.readFileSync(zipPath);
  assert.ok(buf.length >= 22, `ZIP too short: ${zipPath}`);

  const eocdOffset = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocdOffset), 0x06054b50, "invalid EOCD signature");
  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  assert.equal(cdOffset + cdSize, eocdOffset, "central directory does not abut EOCD");

  const entries: ParsedZipEntry[] = [];
  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    assert.equal(buf.readUInt32LE(cursor), 0x02014b50, `invalid CD signature at entry ${i}`);
    const versionMadeBy = buf.readUInt16LE(cursor + 4);
    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const dosTime = buf.readUInt16LE(cursor + 12);
    const dosDate = buf.readUInt16LE(cursor + 14);
    const crc32 = buf.readUInt32LE(cursor + 16);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const externalAttr = buf.readUInt32LE(cursor + 38);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    assert.equal(method, 0, `${name}: expected stored compression (0)`);
    assert.equal(compSize, uncompSize, `${name}: compressed != uncompressed size`);

    assert.equal(buf.readUInt32LE(localOffset), 0x04034b50, `${name}: invalid local header`);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const localName = buf
      .subarray(localOffset + 30, localOffset + 30 + localNameLen)
      .toString("utf8");
    assert.equal(localName, name, "local and central filenames differ");
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = buf.subarray(dataStart, dataStart + uncompSize);
    assert.equal(zlib.crc32(data) >>> 0, crc32, `${name}: CRC-32 mismatch`);

    entries.push({
      name,
      flags,
      method,
      dosTime,
      dosDate,
      crc32,
      size: uncompSize,
      versionMadeBy,
      externalAttr,
      data,
    });
  }
  assert.equal(cursor, eocdOffset, "trailing bytes in central directory");
  return entries;
}

describe("packaging filter unit tests", () => {
  it("isTestAsset matches required patterns", () => {
    const positives = [
      "scripts/test_check_local_landing.py",
      "test_root.py",
      "skills/shipwright-setup/test_resolve_models.py",
      "skills/shipwright-prove-create/scripts/statechart/test/ConfigOracle.java",
      "skills/shipwright-prove-create/scripts/statechart/test/charts/Braces.mmd",
      "tests/wave1/test_packaging_filter.py",
      "tests/wave1/packaging-filter.test.ts",
      "skills/foo/tests/fixture.json",
      "scripts/__pycache__/delivery_gate.cpython-311.pyc",
      "scripts/orphan.pyc",
      "skills/shipwright-autopilot/scripts/check-plan.test.ts",
      "skills/shipwright-ship/scripts/watch-pr/cli.test.ts",
      "skills/shipwright-ship/scripts/watch-pr/fakes.test-helper.ts",
      "skills/shipwright-ship/scripts/watch-pr/types.compile.ts",
      "scripts/helper.test.js",
      "scripts/helper.test.mjs",
    ];
    for (const rel of positives) {
      assert.equal(isTestAsset(rel), true, `expected test asset: ${rel}`);
    }
  });

  it("isTestAsset preserves runtime and skill files", () => {
    const negatives = [
      "",
      ".",
      "README.md",
      "LICENSE",
      "skills/shipwright-test/SKILL.md",
      "skills/shipwright-test/references/testing.md",
      "scripts/check_distribution.ts",
      "scripts/build_opencode_index.ts",
      "scripts/contest_runner.py",
      "scripts/my_test_helper.py",
      "scripts/test_runner.sh",
      "skills/shipwright-ship/scripts/watch-pr/cli.ts",
      "skills/shipwright-prove-create/scripts/statechart/testing/helper.ts",
      "skills/index.json",
    ];
    for (const rel of negatives) {
      assert.equal(isTestAsset(rel), false, `expected non-test asset: ${rel}`);
    }
  });

  it("stripTestAssets removes files and emptied dirs", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-strip-test-"));
    try {
      const keep = path.join(tmp, "skills", "shipwright-test", "SKILL.md");
      fs.mkdirSync(path.dirname(keep), { recursive: true });
      fs.writeFileSync(keep, "# Keep\n", "utf8");

      const nestedTest = path.join(tmp, "skills", "demo", "test", "fixtures", "sample.txt");
      fs.mkdirSync(path.dirname(nestedTest), { recursive: true });
      fs.writeFileSync(nestedTest, "fixture\n", "utf8");

      const siblingTest = path.join(tmp, "scripts", "test_demo.py");
      const siblingKeep = path.join(tmp, "scripts", "demo.ts");
      fs.mkdirSync(path.dirname(siblingTest), { recursive: true });
      fs.writeFileSync(siblingTest, "pass\n", "utf8");
      fs.writeFileSync(siblingKeep, "export {};\n", "utf8");

      stripTestAssets(tmp);

      assert.equal(fs.existsSync(keep), true);
      assert.equal(fs.existsSync(siblingKeep), true);
      assert.equal(fs.existsSync(siblingTest), false);
      assert.equal(fs.existsSync(path.join(tmp, "skills", "demo")), false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("migrate_codex_hooks unit and CLI tests", () => {
  it("previews, applies idempotently, preserves CRLF/other keys, and rejects unknown declarations", () => {
    assert.equal(EVENTS.length, 7);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-migrate-test-"));
    try {
      const preserved =
        '[hooks.state."plugin-other:standalone"]\nenabled = true\n\n' +
        '[hooks.state."shipwright@shipwright-other:hooks/codex-hooks.json:stop:0:0"]\nenabled = false\n\n' +
        '[hooks.state."personal:stop"]\nenabled = true\n';
      const prefix = EVENTS.map(
        (event) =>
          `[hooks.state."shipwright@shipwright-local:hooks/codex-hooks.json:${event}"]\n` +
          'enabled = false\ntrusted_hash = "fixture"\ntrusted_content_hash = "fixture"\n',
      ).join("");
      const original = Buffer.from((prefix + preserved).replace(/\n/g, "\r\n"), "utf8");
      const configPath = path.join(tmp, "legacy.toml");
      fs.writeFileSync(configPath, original);

      const scriptPath = path.join(ROOT, "scripts", "migrate_codex_hooks.ts");

      // Preview leaves file intact
      const previewRes = runNode(scriptPath, [configPath]);
      assert.equal(previewRes.status, 0, previewRes.stderr);
      const preview = JSON.parse(previewRes.stdout) as {
        applied: boolean;
        count: number;
        removed: string[];
      };
      assert.equal(preview.applied, false);
      assert.equal(preview.count, 7);
      assert.deepEqual(fs.readFileSync(configPath), original);

      // First --apply strips the 7 retired sections and preserves CRLF + 3 other entries
      const firstRes = runNode(scriptPath, [configPath, "--apply"]);
      assert.equal(firstRes.status, 0, firstRes.stderr);
      const first = JSON.parse(firstRes.stdout) as {
        applied: boolean;
        count: number;
        removed: string[];
      };
      assert.equal(first.applied, true);
      assert.equal(first.count, 7);
      assert.deepEqual(
        fs.readFileSync(configPath),
        Buffer.from(preserved.replace(/\n/g, "\r\n"), "utf8"),
      );
      const parsedAfter = parseToml(fs.readFileSync(configPath, "utf8"));
      const remainingHooks = parsedAfter["hooks"] as Record<string, Record<string, unknown>>;
      assert.equal(Object.keys(remainingHooks["state"]).length, 3);

      // Second --apply is a no-op and preserves mtime
      const mtimeBefore = fs.statSync(configPath).mtimeMs;
      const secondRes = runNode(scriptPath, [configPath, "--apply"]);
      assert.equal(secondRes.status, 0, secondRes.stderr);
      const second = JSON.parse(secondRes.stdout) as { applied: boolean; count: number };
      assert.equal(second.applied, false);
      assert.equal(second.count, 0);
      assert.equal(fs.statSync(configPath).mtimeMs, mtimeBefore);

      // Direct unit check
      const [migratedPrefix, removedFromPrefix] = migrate(
        Buffer.from(prefix, "utf8"),
        "shipwright-local",
      );
      assert.deepEqual(removedFromPrefix, first.removed);
      assert.equal(migratedPrefix.toString("utf8"), "");

      // Unknown key inside a targeted section must throw and leave file intact
      const unknownBytes = Buffer.from(
        prefix.replace("enabled = false", "other_field = 1"),
        "utf8",
      );
      assert.throws(() => migrate(unknownBytes, "shipwright-local"), /unsupported legacy TOML/);

      const unknownPath = path.join(tmp, "unknown.toml");
      fs.writeFileSync(unknownPath, unknownBytes);
      const badCli = runNode(scriptPath, [unknownPath, "--apply"]);
      assert.equal(badCli.status, 1);
      assert.match(badCli.stderr, /unsupported legacy TOML/);
      assert.deepEqual(fs.readFileSync(unknownPath), unknownBytes);

      // Inline-table declaration for targeted hook must also be rejected safely
      const inlineBytes = Buffer.from(
        '[hooks.state]\n"shipwright@shipwright-local:hooks/codex-hooks.json:stop:0:0" = { enabled = false }\n',
        "utf8",
      );
      assert.throws(() => migrate(inlineBytes, "shipwright-local"), /unsupported legacy TOML/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

interface VariantInfo {
  tree: string;
  plugin_root: string;
  files: number;
  file_manifest: string;
  tree_sha256: string;
  zip: string;
  zip_sha256: string;
}

interface ReleaseMetadata {
  source_commit: string;
  accepted_product_commit: string;
  version: string;
  public_skills: string[];
  variants: Record<string, VariantInfo>;
}

describe("packaging build integration tests", () => {
  let tmpDir: string;
  let outDir: string;
  let release: ReleaseMetadata;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shipwright-pkg-filter-test-"));
    outDir = path.join(tmpDir, "release");
    const headRes = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(headRes.status, 0, headRes.stderr);
    const head = headRes.stdout.trim();

    const proc = runNode(path.join(ROOT, "packaging", "build.ts"), [
      "--commit",
      head,
      "--output",
      outDir,
    ]);
    assert.equal(
      proc.status,
      0,
      `packaging/build.ts failed (rc=${proc.status}):\nSTDOUT:\n${proc.stdout}\nSTDERR:\n${proc.stderr}`,
    );
    release = JSON.parse(
      fs.readFileSync(path.join(outDir, "release.json"), "utf8"),
    ) as ReleaseMetadata;
  });

  after(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  function pluginRoots(): Array<{
    host: string;
    tree: string;
    pluginRoot: string;
    zipPath: string;
  }> {
    return HOSTS.map((host) => {
      const variant = release.variants[host];
      const tree = path.join(outDir, variant.tree);
      const pluginRoot = path.resolve(tree, variant.plugin_root);
      return { host, tree, pluginRoot, zipPath: path.join(outDir, variant.zip) };
    });
  }

  it("has zero test assets, zero empty dirs, and valid deterministic ZIPs across all hosts", () => {
    for (const { host, tree, zipPath } of pluginRoots()) {
      const treeFiles = files(tree);
      const leakedFiles = treeFiles
        .map((p) => toPosix(path.relative(tree, p)))
        .filter((rel) => isTestAsset(rel));
      assert.deepEqual(leakedFiles, [], `${host} tree contains test assets`);

      const emptyDirs: string[] = [];
      function walkDirs(dir: string): void {
        for (const entry of fs.readdirSync(dir)) {
          const full = path.join(dir, entry);
          if (fs.statSync(full).isDirectory()) {
            if (fs.readdirSync(full).length === 0) {
              emptyDirs.push(toPosix(path.relative(tree, full)));
            } else {
              walkDirs(full);
            }
          }
        }
      }
      walkDirs(tree);
      assert.deepEqual(emptyDirs, [], `${host} tree contains empty dirs`);

      const zipEntries = readAndVerifyZip(zipPath);
      const leakedZip = zipEntries.map((e) => e.name).filter((name) => isTestAsset(name));
      assert.deepEqual(leakedZip, [], `${host} zip contains test assets`);
      assert.equal(
        zipEntries.length,
        treeFiles.length,
        `${host} zip entry count differs from tree`,
      );

      for (const entry of zipEntries) {
        assert.equal(entry.dosDate, 0x0021, `${host}:${entry.name} wrong DOS date`);
        assert.equal(entry.dosTime, 0x0000, `${host}:${entry.name} wrong DOS time`);
        assert.equal(entry.flags & 0x0800, 0x0800, `${host}:${entry.name} missing UTF-8 flag`);
        assert.equal(entry.versionMadeBy >> 8, 3, `${host}:${entry.name} expected Unix creator`);
        const expectedMode = entry.name.endsWith(".sh") ? 0o100755 : 0o100644;
        assert.equal(entry.externalAttr >>> 16, expectedMode, `${host}:${entry.name} wrong mode`);
        assert.equal(entry.name.includes("\\"), false, `${host}:${entry.name} has backslash`);
      }
    }
  });

  it("includes all 55 public skills in all hosts", () => {
    const expectedSkills = new Set(release.public_skills);
    assert.equal(expectedSkills.size, 55);
    for (const { host, pluginRoot } of pluginRoots()) {
      const found = publicNames(
        files(pluginRoot).map((p) => toPosix(path.relative(pluginRoot, p))),
      );
      assert.deepEqual(found, expectedSkills, `${host} public skills mismatch`);
    }
  });

  it("has valid LF skills/index.json with zero dangling refs in all hosts", () => {
    const expectedSkills = new Set(release.public_skills);
    for (const { host, pluginRoot } of pluginRoots()) {
      const indexPath = path.join(pluginRoot, "skills", "index.json");
      const raw = fs.readFileSync(indexPath);
      assert.equal(raw.includes(Buffer.from("\r\n")), false, `${host} skills/index.json has CRLF`);
      const catalog = JSON.parse(raw.toString("utf8")) as {
        skills: Array<{ name: string; files: string[] }>;
      };
      const names = new Set(catalog.skills.map((entry) => entry.name));
      assert.deepEqual(names, expectedSkills, `${host} index names mismatch`);
      for (const entry of catalog.skills) {
        for (const rel of entry.files) {
          const target = path.join(pluginRoot, "skills", entry.name, ...rel.split("/"));
          assert.equal(
            fs.existsSync(target) && fs.statSync(target).isFile(),
            true,
            `${host} skills/index.json references missing file: ${entry.name}/${rel}`,
          );
          assert.equal(
            isTestAsset(`skills/${entry.name}/${rel}`),
            false,
            `${host} skills/index.json references test asset: ${entry.name}/${rel}`,
          );
        }
      }
      const check = runNode(
        path.join(pluginRoot, "scripts", "build_opencode_index.ts"),
        ["--check"],
        pluginRoot,
      );
      assert.equal(check.status, 0, `${host} index check failed: ${check.stderr}`);
    }
  });

  it("reports zero missing resources via check_distribution.ts on all hosts", () => {
    for (const { host, pluginRoot } of pluginRoots()) {
      const proc = runNode(
        path.join(pluginRoot, "scripts", "check_distribution.ts"),
        ["--root", pluginRoot],
        pluginRoot,
      );
      assert.equal(proc.status, 0, `${host} check_distribution failed: ${proc.stderr}`);
      const payload = JSON.parse(proc.stdout) as { missing: unknown[] };
      assert.deepEqual(payload.missing, [], `${host} reported missing entries`);
    }
  });
});
