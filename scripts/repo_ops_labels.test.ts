import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  FIXED_LABELS,
  YamlError,
  ghCommand,
  labelSpecs,
  main,
  parseYaml,
  shellJoin,
} from "./repo_ops_labels.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "repo_ops_labels.ts");

describe("BlockYaml parser", () => {
  it("parses nested maps, lists of scalars, lists of maps, quotes, and scalar types", () => {
    const sample = [
      "# comment",
      "repo: owner/demo",
      "enabled: true",
      "disabled: false",
      "empty_val: null",
      "tilde_val: ~",
      "limit: 42",
      "negative: -5",
      "quoted_single: 'it''s ok'",
      'quoted_double: "hello world"',
      "modules:",
      "  api:",
      "    owner: team-a",
      "  web:",
      "workers:",
      "  - codex",
      "  - claude",
      "entries:",
      "  - name: first",
      "    count: 1",
      "  - name: second",
      "    count: 2",
      "",
    ].join("\r\n");

    assert.deepEqual(parseYaml(sample), {
      repo: "owner/demo",
      enabled: true,
      disabled: false,
      empty_val: null,
      tilde_val: null,
      limit: 42,
      negative: -5,
      quoted_single: "it's ok",
      quoted_double: "hello world",
      modules: {
        api: { owner: "team-a" },
        web: null,
      },
      workers: ["codex", "claude"],
      entries: [
        { name: "first", count: 1 },
        { name: "second", count: 2 },
      ],
    });
    assert.equal(parseYaml("# only comments\n\n"), null);
  });

  it("rejects tabs, duplicate keys, flow collections, block scalars, and double-quoted escapes", () => {
    assert.throws(() => parseYaml("\trepo: a/b\n"), YamlError);
    assert.throws(() => parseYaml("a: 1\na: 2\n"), /duplicate key/);
    assert.throws(() => parseYaml("workers: [a, b]\n"), /block form/);
    assert.throws(() => parseYaml("modules: {a: 1}\n"), /block form/);
    assert.throws(() => parseYaml("note: |\n  hi\n"), /block scalars/);
    assert.throws(() => parseYaml('note: "a\\nb"\n'), /quoted escapes/);
    assert.throws(() => parseYaml("not-a-key\n"), /expected a key/);
  });
});

describe("labelSpecs, ghCommand, and shellJoin", () => {
  it("builds fixed, module, and worker labels and validates config invariants", () => {
    const config = {
      repo: "acme/ship",
      modules: { core: null, cli: null },
      workers: ["codex", "opencode"],
      cost: { eval_label: "eval" },
    };
    const specs = labelSpecs(config);
    assert.equal(specs.length, FIXED_LABELS.length + 2 + 2);
    assert.deepEqual(specs.slice(-4), [
      ["module:core", "bfd4f2", "Work is in the core module"],
      ["module:cli", "bfd4f2", "Work is in the cli module"],
      ["bot:codex", "c2e0c6", "Assigned to codex"],
      ["bot:opencode", "c2e0c6", "Assigned to opencode"],
    ]);

    assert.throws(
      () => labelSpecs({ ...config, modules: {} }),
      /modules must be a non-empty map/,
    );
    assert.throws(
      () => labelSpecs({ ...config, workers: [] }),
      /workers must be a non-empty list/,
    );
    assert.throws(
      () => labelSpecs({ ...config, cost: { eval_label: "missing" } }),
      /missing from the label list/,
    );
    assert.throws(
      () => labelSpecs({ ...config, workers: ["codex", "codex"] }),
      /duplicate label name/,
    );
  });

  it("formats gh label create commands with safe POSIX shell quoting", () => {
    const cmd = ghCommand("acme/ship", "agent:ready", "0e8a16", "Intake passed and a worker's ready");
    assert.equal(
      shellJoin(cmd),
      "gh label create agent:ready --repo acme/ship --force --color 0e8a16 --description 'Intake passed and a worker'\\''s ready'",
    );
  });
});

describe("repo_ops_labels CLI", () => {
  let tempDir: string;
  let configFile: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sw-repo-ops-"));
    configFile = path.join(tempDir, "repo-ops.yml");
    fs.writeFileSync(
      configFile,
      [
        "repo: acme/widget",
        "modules:",
        "  core:",
        "    path: src/core",
        "workers:",
        "  - codex",
        "cost:",
        "  eval_label: eval",
        "",
      ].join("\n"),
      "utf8",
    );
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("prints help and dry-run commands via CLI", () => {
    const help = spawnSync(process.execPath, [SCRIPT, "--help"], {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage: node repo_ops_labels\.ts/);

    const printed = spawnSync(process.execPath, [SCRIPT, "--config", configFile], {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(printed.status, 0, printed.stderr);
    const lines = printed.stdout.trim().split(/\r?\n/);
    assert.equal(lines.length, FIXED_LABELS.length + 2);
    assert.ok(lines.some((line) => line.includes("module:core --repo acme/widget --force")));
    assert.ok(lines.some((line) => line.includes("bot:codex --repo acme/widget --force")));
  });

  it("executes gh commands when --apply is set and fails on bad repo", () => {
    const ran: string[][] = [];
    let out = "";
    const code = main(["--config", configFile, "--apply"], {
      writeStdout: (s) => {
        out += s;
      },
      runCommand: (cmd) => {
        ran.push(cmd);
      },
    });
    assert.equal(code, 0);
    assert.equal(ran.length, FIXED_LABELS.length + 2);
    assert.ok(out.includes("bot:codex"));

    const badConfig = path.join(tempDir, "bad.yml");
    fs.writeFileSync(badConfig, "repo: invalid-repo\nmodules:\n  a: 1\nworkers:\n  - x\ncost:\n  eval_label: eval\n", "utf8");
    let err = "";
    const badCode = main(["--config", badConfig], {
      writeStdout: () => {},
      writeStderr: (s) => {
        err += s;
      },
    });
    assert.equal(badCode, 1);
    assert.match(err, /owner\/name/);
  });
});
