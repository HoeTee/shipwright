#!/usr/bin/env node
/**
 * Install the watch-pr runtime dependency with npm.
 *
 * The old installer was a Bun script. It hashed bun.lock and refused to run
 * without that file. This repository does not ship a Bun lockfile. commander
 * is the only runtime dependency, declared in package.json.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE = path.join(ROOT, "package.json");
const COMMANDER = path.join(ROOT, "node_modules", "commander", "package.json");
const INSTALL_KEY = path.join(ROOT, "node_modules", ".shipwright-watch-pr-install-key");

function isFile(target: string): boolean {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

export function installKey(packageJson: Buffer): string {
  return createHash("sha256").update(packageJson).digest("hex");
}

export function alreadyInstalled(packageJson: Buffer): boolean {
  const expected = installKey(packageJson);
  return (
    isFile(COMMANDER) &&
    isFile(INSTALL_KEY) &&
    fs.readFileSync(INSTALL_KEY, "utf8").trim() === expected
  );
}

function findNpm(): string | null {
  const pathEnv = process.env.PATH ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const candidates =
    process.platform === "win32"
      ? ["npm.cmd", "npm.exe", "npm.bat", "npm"]
      : ["npm"];
  for (const dir of dirs) {
    for (const candidate of candidates) {
      const full = path.join(dir, candidate);
      if (isFile(full)) {
        return full;
      }
    }
  }
  return null;
}

export function main(): number {
  if (!isFile(PACKAGE)) {
    process.stderr.write(`missing ${PACKAGE}\n`);
    return 1;
  }
  const packageJson = fs.readFileSync(PACKAGE);
  if (alreadyInstalled(packageJson)) {
    return 0;
  }
  const npm = findNpm();
  if (npm === null) {
    process.stderr.write(
      "npm was not found. Install Node.js, then run: node bootstrap.ts\n",
    );
    return 1;
  }
  const installArgs = [
    "install",
    "--omit=dev",
    "--ignore-scripts",
    "--no-fund",
    "--no-audit",
  ];
  const result =
    process.platform === "win32" && /\.(?:cmd|bat)$/i.test(npm)
      ? spawnSync(
          process.env.ComSpec || "cmd.exe",
          ["/d", "/s", "/c", npm, ...installArgs],
          { cwd: ROOT, stdio: "inherit" },
        )
      : spawnSync(npm, installArgs, { cwd: ROOT, stdio: "inherit" });
  if (result.error) {
    process.stderr.write(`npm install failed: ${result.error.message}\n`);
    return 1;
  }
  if (result.status !== 0) {
    process.stderr.write("npm install failed.\n");
    return result.status ?? 1;
  }
  if (!isFile(COMMANDER)) {
    process.stderr.write(
      "npm install finished without installing commander.\n",
    );
    return 1;
  }
  fs.mkdirSync(path.dirname(INSTALL_KEY), { recursive: true });
  fs.writeFileSync(INSTALL_KEY, `${installKey(packageJson)}\n`, "utf8");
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
    return (
      path.resolve(process.argv[1]) ===
      path.resolve(fileURLToPath(import.meta.url))
    );
  }
}

if (isMainModule()) {
  process.exitCode = main();
}
