#!/usr/bin/env node
/**
 * Write or check skills/index.json, the OpenCode HTTP catalog.
 *
 * OpenCode loads a catalog from <base>/index.json. Each file is fetched from
 * <base>/<skill-name>/<file>. The version is a short hash of those file bytes,
 * so a content change refreshes the cache. See https://opencode.ai/docs/skills/
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..");
export const SKILLS = path.join(ROOT, "skills");
export const INDEX = path.join(SKILLS, "index.json");

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SKIP_DIRS = new Set(["__pycache__", "node_modules", ".pytest_cache"]);

export interface SkillCatalogEntry {
  name: string;
  version: string;
  files: string[];
}

export interface SkillCatalog {
  skills: SkillCatalogEntry[];
}

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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

export function skillDirs(skillsDir: string = SKILLS): string[] {
  const names = fs.readdirSync(skillsDir).sort(compareCodePoints);
  const found: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const full = path.join(skillsDir, name);
    if (!isDirSafe(full) || !isFileSafe(path.join(full, "SKILL.md"))) {
      continue;
    }
    if (!ID.test(name) || name.length < 1 || name.length > 64) {
      throw new Error(`skill id is not kebab-case: ${name}`);
    }
    if (seen.has(name)) {
      throw new Error("skill ids are not unique");
    }
    seen.add(name);
    found.push(full);
  }
  return found;
}

export function skillFiles(skillDir: string): string[] {
  const skillName = path.basename(skillDir);
  const files: string[] = [];

  function walk(currentDir: string): void {
    for (const entry of fs.readdirSync(currentDir)) {
      if (SKIP_DIRS.has(entry)) {
        continue;
      }
      const full = path.join(currentDir, entry);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        walk(full);
        continue;
      }
      if (!stat.isFile()) {
        continue;
      }
      if (entry.endsWith(".pyc")) {
        continue;
      }
      const rel = path.relative(skillDir, full).split(path.sep).join("/");
      if (rel.startsWith("/") || rel.startsWith("../") || `/${rel}/`.includes("/../")) {
        throw new Error(`unsafe catalog path: ${skillName}/${rel}`);
      }
      files.push(rel);
    }
  }

  walk(skillDir);
  if (!files.includes("SKILL.md")) {
    throw new Error(`${skillName} has no SKILL.md`);
  }
  return files.sort(compareCodePoints);
}

export function contentVersion(skillDir: string, files: readonly string[]): string {
  const digest = crypto.createHash("sha256");
  const nul = Buffer.from([0]);
  for (const rel of files) {
    digest.update(Buffer.from(rel, "utf8"));
    digest.update(nul);
    digest.update(fs.readFileSync(path.join(skillDir, rel)));
    digest.update(nul);
  }
  return digest.digest("hex").slice(0, 12);
}

export function catalog(skillsDir: string = SKILLS): SkillCatalog {
  const items: SkillCatalogEntry[] = [];
  for (const skill of skillDirs(skillsDir)) {
    const files = skillFiles(skill);
    items.push({
      name: path.basename(skill),
      version: contentVersion(skill, files),
      files,
    });
  }
  return { skills: items };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const data = catalog();
  const text = `${JSON.stringify(data, null, 2)}\n`;
  if (argv.includes("--check")) {
    const current = isFileSafe(INDEX) ? fs.readFileSync(INDEX, "utf8") : "";
    if (current !== text) {
      process.stderr.write(
        "skills/index.json is out of date. Run: node scripts/build_opencode_index.ts\n",
      );
      return 1;
    }
    return 0;
  }
  fs.writeFileSync(INDEX, text, "utf8");
  return 0;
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
    process.exitCode = 1;
  }
}
