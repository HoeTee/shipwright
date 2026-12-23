#!/usr/bin/env node
/**
 * Write the human-review draft and render it with the repo HTML renderer.
 *
 * The renderer stays at scripts/render_html.mjs. This script does not move or
 * copy it. The generated page is an HTML report: do not screenshot that page.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RENDERER = path.resolve(HERE, "..", "..", "..", "scripts", "render_html.mjs");

export interface DraftFields {
  title: string;
  subtitle: string;
  source: string;
  scope: string;
  decision: string;
  pr: string;
  sha: string;
  baseline: string;
  findings: string;
  evidence: string;
  open_items: string;
}

export function draft(fields: DraftFields): string {
  return (
    `---\n` +
    `title: ${fields.title}\n` +
    `subtitle: ${fields.subtitle}\n` +
    `source: ${fields.source}\n` +
    `scope: ${fields.scope}\n` +
    `lang: zh\n` +
    `template: sheet\n` +
    `theme: blueprint\n` +
    `mode: light\n` +
    `cols: 2\n` +
    `---\n` +
    `\n` +
    `## A Decision {meta="human review"}\n` +
    `\n` +
    `${fields.decision}\n` +
    `\n` +
    `## B Object\n` +
    `\n` +
    `| Field | Value |\n` +
    `| --- | --- |\n` +
    `| PR | ${fields.pr} |\n` +
    `| Candidate | ${fields.sha} |\n` +
    `| Baseline | ${fields.baseline} |\n` +
    `\n` +
    `## C Findings\n` +
    `\n` +
    `${fields.findings}\n` +
    `\n` +
    `## D Evidence\n` +
    `\n` +
    `${fields.evidence}\n` +
    `\n` +
    `## E Open\n` +
    `\n` +
    `${fields.open_items}\n`
  );
}

interface ParsedArgs {
  title: string;
  subtitle: string;
  source: string;
  scope: string;
  decision: string;
  pr: string;
  sha: string;
  baseline: string;
  findings: string;
  evidence: string;
  open_items: string;
  output: string | null;
  draft: string | null;
  draftOnly: boolean;
  help: boolean;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const args: ParsedArgs = {
    title: "Human review",
    subtitle: "Technical checks are ready for a person.",
    source: "The candidate commit and the checks that ran.",
    scope: "",
    decision:
      "State the decision you need, the recommendation, and what changes if it is refused.",
    pr: "",
    sha: "",
    baseline: "",
    findings: "P0: 0 · P1: 0 · P2: 0",
    evidence: "List commands, results, and evidence paths that were actually produced.",
    open_items: "None.",
    output: null,
    draft: null,
    draftOnly: false,
    help: false,
  };

  const valueFlags: Record<string, keyof ParsedArgs> = {
    "--title": "title",
    "--subtitle": "subtitle",
    "--source": "source",
    "--scope": "scope",
    "--decision": "decision",
    "--pr": "pr",
    "--sha": "sha",
    "--baseline": "baseline",
    "--findings": "findings",
    "--evidence": "evidence",
    "--open": "open_items",
    "-o": "output",
    "--output": "output",
    "--draft": "draft",
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      args.help = true;
      continue;
    }
    if (arg === "--draft-only") {
      args.draftOnly = true;
      continue;
    }
    const eqIndex = arg.indexOf("=");
    if (eqIndex !== -1) {
      const flag = arg.slice(0, eqIndex);
      const val = arg.slice(eqIndex + 1);
      const key = valueFlags[flag];
      if (!key) {
        throw new Error(`unrecognized argument: ${arg}`);
      }
      (args as unknown as Record<string, unknown>)[key] = val;
      continue;
    }
    const key = valueFlags[arg];
    if (key) {
      if (i + 1 >= argv.length) {
        throw new Error(`${arg} requires a value`);
      }
      (args as unknown as Record<string, unknown>)[key] = argv[++i];
      continue;
    }
    throw new Error(`unrecognized argument: ${arg}`);
  }

  return args;
}

function isFileSafe(target: string): boolean {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

function withSuffix(filePath: string, suffix: string): string {
  const parsed = path.parse(filePath);
  return path.join(parsed.dir, `${parsed.name}${suffix}`);
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(
      "Usage: node skills/shipwright-signoff/scripts/render_signoff.ts [options]\n\n" +
        "Write the human-review draft and render it with the repo HTML renderer.\n",
    );
    return 0;
  }

  const body = draft({
    title: args.title,
    subtitle: args.subtitle,
    source: args.source,
    scope: args.scope || args.sha,
    decision: args.decision,
    pr: args.pr || "none",
    sha: args.sha || "unknown",
    baseline: args.baseline || "unknown",
    findings: args.findings,
    evidence: args.evidence,
    open_items: args.open_items,
  });

  if (args.draft) {
    fs.mkdirSync(path.dirname(path.resolve(args.draft)), { recursive: true });
    fs.writeFileSync(args.draft, body, "utf8");
    process.stdout.write(`${args.draft}\n`);
  }

  if (args.draftOnly) {
    if (!args.draft) {
      process.stdout.write(body);
    }
    return 0;
  }

  if (!args.output) {
    process.stderr.write("pass -o page.html or --draft-only\n");
    return 1;
  }

  if (!isFileSafe(RENDERER)) {
    process.stderr.write(
      `renderer missing at ${RENDERER}; the chat packet still stands\n`,
    );
    return 1;
  }

  const draftPath = args.draft || withSuffix(args.output, ".md");
  if (!args.draft) {
    fs.mkdirSync(path.dirname(path.resolve(draftPath)), { recursive: true });
    fs.writeFileSync(draftPath, body, "utf8");
  }

  const result = spawnSync(
    process.execPath,
    [RENDERER, "render", draftPath, "-o", args.output, "--no-open"],
    {
      encoding: "utf8",
      windowsHide: true,
    },
  );
  if (result.error) {
    process.stderr.write(`${result.error.message}\n`);
    return 1;
  }
  if (result.status !== 0) {
    if (result.stderr) {
      process.stderr.write(result.stderr);
    }
    return result.status ?? 1;
  }
  process.stdout.write(`${args.output}\n`);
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
    process.exitCode = 2;
  }
}
