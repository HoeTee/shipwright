#!/usr/bin/env node
/**
 * Check literal relative resource references in a detached Shipwright package.
 *
 * Checks inline-code paths beginning ./ or ../ outside fenced examples. Dynamic
 * paths, generated artifacts, prose filenames and shell commands are not resolved.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, "..");

const FENCE = /^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm;
const REFERENCE = /`((?:\.\.?\/)[^`\s<>*{}$]+\.(?:md|py|js|mjs|ts|json|sh|css|html))`/g;

export const BASE_REQUIRED = [
  "skills",
  "references",
  "scripts",
  "assets",
  "scripts/verification_state.py",
  "scripts/render_html.mjs",
  "scripts/vendor/answer-me-with-html/am.mjs",
  "references/verification-lifecycle.md",
  "references/flow-handoff.md",
  "references/project-work.md",
  "references/delivery.md",
  "references/local-landing.md",
  "skills/shipwright-flow/SKILL.md",
  "skills/shipwright-flow/playbooks/opening-a-pr.md",
  "skills/shipwright-flow/playbooks/babysit.md",
  "skills/shipwright-flow/playbooks/shipping.md",
  "skills/shipwright-flow/playbooks/session-pickup.md",
  "skills/shipwright-flow/playbooks/pause-safely.md",
  "skills/shipwright-statechart/SKILL.md",
] as const;

export const REQUIRED = BASE_REQUIRED;

export const MANIFESTS = [
  ".codex-plugin/plugin.json",
  ".claude-plugin/plugin.json",
  ".cursor-plugin/plugin.json",
] as const;

export interface MissingEntry {
  source: string;
  target: string;
}

function isFileSafe(target: string): boolean {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

function isDirSafe(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function isRelativeTo(target: string, root: string): boolean {
  const rel = path.relative(root, target);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join("/");
}

function walkFiles(dir: string): string[] {
  if (!isDirSafe(dir)) return [];
  const results: string[] = [];
  function visit(current: string): void {
    const entries = fs.readdirSync(current).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const entry of entries) {
      const full = path.join(current, entry);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        visit(full);
      } else if (stat.isFile()) {
        results.push(full);
      }
    }
  }
  visit(dir);
  return results;
}

function resolveMigratingScript(root: string, stem: string): string {
  const tsPath = `${stem}.ts`;
  const pyPath = `${stem}.py`;
  if (fs.existsSync(path.join(root, tsPath))) return tsPath;
  if (fs.existsSync(path.join(root, pyPath))) return pyPath;
  return tsPath;
}

export function required(root: string): string[] {
  const deliveryGate = resolveMigratingScript(root, "scripts/delivery_gate");
  const localLanding = resolveMigratingScript(root, "scripts/check_local_landing");
  const codex = isFileSafe(path.join(root, MANIFESTS[0]))
    ? ["scripts/migrate_codex_hooks.ts"]
    : [];
  return [
    ...BASE_REQUIRED,
    deliveryGate,
    localLanding,
    "scripts/run_opencode_verified.py",
    ...codex,
  ];
}

export function check(rootDir: string): MissingEntry[] {
  const root = path.resolve(rootDir);
  const missing: MissingEntry[] = [];

  for (const name of required(root)) {
    if (!fs.existsSync(path.join(root, name))) {
      missing.push({ source: "package", target: name });
    }
  }

  if (walkFiles(path.join(root, "hooks")).length > 0) {
    missing.push({ source: "package", target: "retired hooks directory is present" });
  }

  for (const name of MANIFESTS) {
    const manifest = path.join(root, name);
    if (!isFileSafe(manifest)) {
      continue;
    }
    let data: Record<string, unknown>;
    try {
      const parsed = JSON.parse(fs.readFileSync(manifest, "utf8"));
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        missing.push({ source: name, target: "invalid manifest" });
        continue;
      }
      data = parsed as Record<string, unknown>;
    } catch {
      missing.push({ source: name, target: "invalid manifest" });
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(data, "hooks")) {
      missing.push({ source: name, target: "retired hooks declaration is present" });
    }
    for (const key of ["skills", "agents", "commands"] as const) {
      const token = data[key];
      const paths = Array.isArray(token) ? token : [token];
      for (const item of paths) {
        if (typeof item === "string" && item.startsWith("./")) {
          const target = path.resolve(root, item);
          if (!isRelativeTo(target, root) || !fs.existsSync(target)) {
            missing.push({ source: name, target: item });
          }
        }
      }
    }
  }

  for (const folder of ["skills", "references", "adapters"] as const) {
    for (const source of walkFiles(path.join(root, folder))) {
      if (!source.endsWith(".md")) continue;
      const raw = fs.readFileSync(source, "utf8").replace(/\r\n/g, "\n");
      const text = raw.replace(FENCE, "");
      REFERENCE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = REFERENCE.exec(text)) !== null) {
        const token = match[1];
        const target = path.resolve(path.dirname(source), token);
        if (!isRelativeTo(target, root) || !isFileSafe(target)) {
          missing.push({
            source: toPosix(path.relative(root, source)),
            target: token,
          });
        }
      }
    }
  }

  return missing;
}

function parseArgs(argv: readonly string[]): { root: string; help: boolean } {
  let root = DEFAULT_ROOT;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--root") {
      if (i + 1 >= argv.length) {
        throw new Error("--root requires a path");
      }
      root = argv[++i];
    } else if (arg.startsWith("--root=")) {
      root = arg.slice("--root=".length);
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }
  return { root, help };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const { root, help } = parseArgs(argv);
  if (help) {
    process.stdout.write(
      "Usage: node scripts/check_distribution.ts [--root <path>]\n\n" +
        "Check literal relative resource references in a detached Shipwright package.\n",
    );
    return 0;
  }
  const missing = check(root);
  process.stdout.write(
    `${JSON.stringify(
      {
        root,
        missing,
        coverage:
          "required resources, manifest paths, retired hook declarations and literal Markdown resource paths",
      },
      null,
      2,
    )}\n`,
  );
  return missing.length > 0 ? 1 : 0;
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
  try {
    process.exitCode = main();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    process.exitCode = 2;
  }
}
