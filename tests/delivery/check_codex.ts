#!/usr/bin/env node
/** Discover an exact Shipwright Git candidate through an isolated Codex host. */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const THIS_FILE = fileURLToPath(import.meta.url);
export const ROOT = path.resolve(path.dirname(THIS_FILE), "..", "..");
export const EVENTS = [
  "session_start:0:0",
  "session_start:0:1",
  "user_prompt_submit:0:0",
  "pre_tool_use:0:0",
  "pre_tool_use:1:0",
  "post_tool_use:0:0",
  "stop:0:0",
] as const;

const MARKETPLACE = "shipwright-delivery-fixture";
const PLUGIN_ID = `shipwright@${MARKETPLACE}`;

export function writeJson(filePath: string, data: unknown): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
  return filePath;
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
}

function readZipEntries(buf: Buffer): ZipEntry[] {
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
  const entries: ZipEntry[] = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("Invalid ZIP archive: bad central directory header");
    }
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    entries.push({ name, method, compressedSize, localHeaderOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function extractZip(buf: Buffer, destDir: string): void {
  const base = path.resolve(destDir);
  fs.mkdirSync(base, { recursive: true });
  for (const entry of readZipEntries(buf)) {
    if (!entry.name) continue;
    const target = path.resolve(base, entry.name);
    if (target !== base && !target.startsWith(`${base}${path.sep}`)) {
      throw new Error(`Unsafe ZIP entry path: ${entry.name}`);
    }
    if (entry.name.endsWith("/")) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    if (buf.readUInt32LE(entry.localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header for ${entry.name}`);
    }
    const localNameLen = buf.readUInt16LE(entry.localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(entry.localHeaderOffset + 28);
    const dataStart = entry.localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressed = buf.subarray(dataStart, dataStart + entry.compressedSize);
    let data: Buffer;
    if (entry.method === 0) {
      data = compressed;
    } else if (entry.method === 8) {
      data = zlib.inflateRawSync(compressed);
    } else {
      throw new Error(`Unsupported ZIP compression method ${entry.method} for ${entry.name}`);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
}

function isRelativeTo(childPath: string, parentPath: string): boolean {
  const rel = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function listSkillNames(skillsRoot: string): Set<string> {
  const names = new Set<string>();
  for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(skillsRoot, entry.name, "SKILL.md");
    if (fs.existsSync(skillFile) && fs.statSync(skillFile).isFile()) {
      names.add(entry.name);
    }
  }
  return names;
}

export async function check(stage: string, candidate: string): Promise<void> {
  fs.mkdirSync(stage, { recursive: true });
  const market = path.join(stage, "market");
  const plugin = path.join(market, "plugins", "shipwright");
  const catalog = path.join(market, ".agents", "plugins", "marketplace.json");
  fs.mkdirSync(path.dirname(catalog), { recursive: true });

  const archiveRes = spawnSync("git", ["archive", "--format=zip", candidate], {
    cwd: ROOT,
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
  assert.equal(archiveRes.status, 0, `git archive failed: ${archiveRes.stderr?.toString("utf8")}`);
  extractZip(archiveRes.stdout, plugin);

  const handler = () => ({ type: "command", command: "echo delivery-fixture" });
  const fixtureHooks = {
    hooks: {
      SessionStart: [{ matcher: "startup", hooks: [handler()] }],
    },
  };
  const thirdParty = path.join(market, "plugins", "third-party");
  fs.mkdirSync(path.join(thirdParty, ".codex-plugin"), { recursive: true });
  writeJson(path.join(thirdParty, ".codex-plugin", "plugin.json"), {
    name: "third-party",
    version: "0.0.1",
    hooks: "./hooks.json",
  });
  writeJson(path.join(thirdParty, "hooks.json"), fixtureHooks);
  writeJson(catalog, {
    name: MARKETPLACE,
    plugins: ["shipwright", "third-party"].map((name) => ({
      name,
      source: { source: "local", path: `./plugins/${name}` },
      policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
      category: "Developer Tools",
    })),
  });

  const home = path.join(stage, "home");
  fs.mkdirSync(home, { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: home };
  const project = path.join(stage, "workspace");
  fs.mkdirSync(project, { recursive: true });
  const commands: Array<Record<string, unknown>> = [];

  function run(label: string, ...argv: string[]): string {
    const result = spawnSync(argv[0], argv.slice(1), {
      env,
      cwd: project,
      encoding: "utf8",
      timeout: 60_000,
      windowsHide: true,
    });
    commands.push({ argv, exit: result.status, cwd: project });
    fs.writeFileSync(
      path.join(stage, `${label}.txt`),
      `${result.stdout ?? ""}${result.stderr ?? ""}`,
      "utf8",
    );
    assert.equal(result.status, 0, `${JSON.stringify(argv)}: ${result.stderr}`);
    return result.stdout ?? "";
  }

  run("version", "codex", "--version");
  run("market-add", "codex", "plugin", "marketplace", "add", market, "--json");
  run("shipwright-add", "codex", "plugin", "add", PLUGIN_ID, "--json");
  run("third-party-add", "codex", "plugin", "add", `third-party@${MARKETPLACE}`, "--json");
  writeJson(path.join(home, "hooks.json"), fixtureHooks);

  const config = path.join(home, "config.toml");
  const disabledBlocks = EVENTS.map(
    (event) => `\n[hooks.state."${PLUGIN_ID}:hooks/codex-hooks.json:${event}"]\nenabled = false\n`,
  ).join("");
  fs.appendFileSync(config, disabledBlocks, "utf8");

  const cacheBase = path.join(home, "plugins", "cache", MARKETPLACE, "shipwright");
  const installedEntry = fs
    .readdirSync(cacheBase, { withFileTypes: true })
    .find(
      (entry) =>
        entry.isDirectory() && fs.existsSync(path.join(cacheBase, entry.name, "skills")),
    );
  assert.ok(installedEntry, `No installed shipwright plugin found under ${cacheBase}`);
  const installed = path.join(cacheBase, installedEntry.name);

  run(
    "distribution",
    process.execPath,
    path.join(installed, "scripts", "check_distribution.ts"),
    "--root",
    installed,
  );

  async function observe(label: string): Promise<Array<Record<string, any>>> {
    const methods: Array<Record<string, any>> = [
      {
        id: 1,
        method: "initialize",
        params: {
          clientInfo: { name: "shipwright-delivery", version: "1" },
          capabilities: { experimentalApi: true },
        },
      },
      { method: "initialized" },
      { id: 2, method: "skills/list", params: { cwds: [project], forceReload: true } },
      { id: 3, method: "hooks/list", params: { cwds: [project] } },
    ];
    const argv = ["codex", "app-server"];
    const stderrPath = path.join(stage, `${label}.stderr.txt`);
    const stderrFd = fs.openSync(stderrPath, "w");
    const child = spawn(argv[0], argv.slice(1), {
      env,
      cwd: project,
      stdio: ["pipe", "pipe", stderrFd],
      windowsHide: true,
    });

    const responses: Record<string, any> = {};
    const rl = readline.createInterface({ input: child.stdout! });
    const lineQueue: string[] = [];
    const lineWaiters: Array<(line: string | null) => void> = [];
    let closed = false;

    rl.on("line", (line) => {
      const waiter = lineWaiters.shift();
      if (waiter) {
        waiter(line);
      } else {
        lineQueue.push(line);
      }
    });
    rl.on("close", () => {
      closed = true;
      while (lineWaiters.length > 0) {
        lineWaiters.shift()!(null);
      }
    });

    function nextLine(): Promise<string | null> {
      if (lineQueue.length > 0) {
        return Promise.resolve(lineQueue.shift()!);
      }
      if (closed) {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => lineWaiters.push(resolve));
    }

    try {
      for (const request of methods) {
        child.stdin!.write(`${JSON.stringify(request)}\n`);
        if (Object.prototype.hasOwnProperty.call(request, "id")) {
          let matched = false;
          while (true) {
            const line = await nextLine();
            if (line === null) {
              break;
            }
            const event = JSON.parse(line);
            if (event.id === request.id) {
              assert.ok(
                Object.prototype.hasOwnProperty.call(event, "result"),
                JSON.stringify(event),
              );
              responses[String(request.id)] = event.result;
              matched = true;
              break;
            }
          }
          assert.ok(matched, `No reply for ${request.method}`);
        }
      }
    } finally {
      rl.close();
      child.kill();
      await Promise.race([
        new Promise<void>((resolve) => child.once("close", () => resolve())),
        new Promise<void>((resolve) => setTimeout(resolve, 10_000)),
      ]);
      fs.closeSync(stderrFd);
    }

    commands.push({ argv, cwd: project, requests: methods });
    writeJson(path.join(stage, `${label}.json`), responses);

    const skills: Record<string, any> = {};
    for (const entry of responses["2"].data) {
      for (const skill of entry.skills) {
        if (isRelativeTo(skill.path, installed)) {
          const name = path.basename(path.dirname(skill.path));
          skills[name] = skill;
        }
      }
    }
    const expected = listSkillNames(path.join(plugin, "skills"));
    assert.equal(expected.size, 52);
    assert.deepEqual(new Set(Object.keys(skills)), expected);
    for (const [name, skill] of Object.entries(skills)) {
      assert.ok(skill.enabled, `Skill ${name} not enabled`);
      const expectedBytes = fs.readFileSync(path.join(plugin, "skills", name, "SKILL.md"));
      const actualBytes = fs.readFileSync(skill.path);
      assert.equal(Buffer.compare(expectedBytes, actualBytes), 0, `Skill ${name} bytes mismatch`);
    }

    const hooks: Array<Record<string, any>> = [];
    const errors: unknown[] = [];
    for (const entry of responses["3"].data) {
      hooks.push(...entry.hooks);
      errors.push(...entry.errors);
    }
    assert.equal(errors.length, 0, JSON.stringify(errors));
    return hooks;
  }

  const before = await observe("discovery-before");
  const first = JSON.parse(
    run(
      "migrate",
      process.execPath,
      path.join(installed, "scripts", "migrate_codex_hooks.ts"),
      config,
      "--marketplace",
      MARKETPLACE,
      "--apply",
    ),
  );
  const second = JSON.parse(
    run(
      "migrate-repeat",
      process.execPath,
      path.join(installed, "scripts", "migrate_codex_hooks.ts"),
      config,
      "--marketplace",
      MARKETPLACE,
      "--apply",
    ),
  );
  const after = await observe("discovery-after");

  assert.deepEqual(before, after);
  assert.equal(first.count, 7);
  assert.equal(second.count, 0);
  assert.ok(!after.some((hook) => hook.pluginId === PLUGIN_ID), JSON.stringify(after));
  const sources = new Set(after.map((hook) => hook.source));
  assert.ok(sources.has("user") && sources.has("plugin"), JSON.stringify(after));
  assert.ok(
    after.some((hook) => hook.pluginId === `third-party@${MARKETPLACE}`),
    JSON.stringify(after),
  );

  writeJson(path.join(stage, "commands.json"), commands);
  const counts = {
    candidate,
    skills: 52,
    shipwright_hooks: 0,
    user_hooks: after.filter((hook) => hook.source === "user").length,
    third_party_hooks: after.filter((hook) => hook.pluginId === `third-party@${MARKETPLACE}`).length,
  };
  writeJson(path.join(stage, "counts.json"), counts);
  process.stdout.write(`${JSON.stringify(counts)}\n`);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.includes("-h") || argv.includes("--help")) {
    process.stdout.write(
      "Usage: node tests/delivery/check_codex.ts <stage> <candidate>\n\n" +
        "Discover an exact Shipwright Git candidate through an isolated Codex host.\n",
    );
    return 0;
  }
  const positional = argv.filter((arg) => !arg.startsWith("-"));
  if (positional.length !== 2) {
    process.stderr.write("Usage: node tests/delivery/check_codex.ts <stage> <candidate>\n");
    return 2;
  }
  await check(path.resolve(positional[0]), positional[1]);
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
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      process.stderr.write(`${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
      process.exitCode = 1;
    },
  );
}
