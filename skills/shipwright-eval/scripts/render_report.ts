#!/usr/bin/env node
/** Write the eval HTML report and the plan verdict section. */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface EvalReport {
  title?: string;
  claim?: string;
  verdict?: string;
  verdict_note?: string;
  plan?: string;
  mode?: string;
  control?: string;
  n?: number | string;
  quality?: Record<string, unknown>;
  hard?: Record<string, unknown>;
  questions?: Array<{ question?: string; answer?: string }>;
  tasks?: Array<{ kind?: string; raw_subject?: string; name?: string }>;
  both_perfect?: string[];
  limitations?: string[];
  [key: string]: unknown;
}

function esc(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

export function render_html(report: EvalReport): string {
  const questions = (report.questions ?? [])
    .map(
      (item) =>
        `<li><strong>${esc(item.question ?? "")}</strong> ${esc(item.answer ?? "")}</li>`,
    )
    .join("\n");
  const tasks = (report.tasks ?? [])
    .map(
      (task) =>
        `<li>${esc(task.kind ?? "")}: ${esc(task.raw_subject ?? task.name ?? "")}</li>`,
    )
    .join("\n");
  const both = (report.both_perfect ?? [])
    .map((name) => `<li>${esc(name)}</li>`)
    .join("\n");
  const limits = (report.limitations ?? [])
    .map((item) => `<li>${esc(item)}</li>`)
    .join("\n");

  const title = report.title ?? "Eval";
  const claim = report.claim ?? "";
  const verdict = report.verdict ?? "";
  const verdictNote = report.verdict_note ?? "";
  const qualityJson = JSON.stringify(report.quality ?? {}, null, 2);
  const hardJson = JSON.stringify(report.hard ?? {}, null, 2);

  return `<!DOCTYPE html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>
body { font: 16px/1.5 sans-serif; margin: 2rem auto; max-width: 46rem; color: #1c1c1c; }
h1, h2 { font-weight: 600; }
code { font-family: ui-monospace, monospace; }
</style>
</head>
<body>
<h1>${esc(title)}</h1>
<h2>Claim</h2>
<p>${esc(claim)}</p>
<h2>Verdict</h2>
<p><code>${esc(verdict)}</code></p>
<p>${esc(verdictNote)}</p>
<h2>Quality</h2>
<pre>${esc(qualityJson)}</pre>
<h2>Hard metrics</h2>
<pre>${esc(hardJson)}</pre>
<h2>Seven questions</h2>
<ol>
${questions}
</ol>
<h2>Tasks</h2>
<ul>
${tasks}
</ul>
<h2>Both perfect</h2>
<ul>
${both}
</ul>
<h2>Limitations</h2>
<ul>
${limits}
</ul>
</body>
</html>
`;
}

export function render_plan(report: EvalReport): string {
  return [
    `# Plan ${report.plan ?? ""}: Eval ${report.title ?? ""}`,
    "",
    "- **Category**: eval",
    `- **Mode**: ${report.mode ?? ""}`,
    `- **Control**: ${report.control ?? ""}`,
    `- **N**: ${report.n ?? ""}`,
    `- **Claim**: ${report.claim ?? ""}`,
    `- **Verdict**: ${report.verdict ?? ""}`,
    "",
    "The verdict holds only for this question bank, this model, and this run. Everyday Run record trend metrics do not cite the savings here.",
    "",
  ].join("\n");
}

export function write_report(
  report: EvalReport,
  htmlPath: string,
  planPath: string | null = null,
): void {
  fs.mkdirSync(path.dirname(path.resolve(htmlPath)), { recursive: true });
  fs.writeFileSync(htmlPath, render_html(report), "utf8");
  if (planPath !== null) {
    fs.mkdirSync(path.dirname(path.resolve(planPath)), { recursive: true });
    fs.writeFileSync(planPath, render_plan(report), "utf8");
  }
}

interface ParsedArgs {
  reportPath: string;
  htmlPath: string;
  planPath: string | null;
  help: boolean;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  let reportPath: string | null = null;
  let htmlPath: string | null = null;
  let planPath: string | null = null;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
    } else if (arg === "--html") {
      if (i + 1 >= argv.length) throw new Error("--html requires a path");
      htmlPath = argv[++i];
    } else if (arg.startsWith("--html=")) {
      htmlPath = arg.slice("--html=".length);
    } else if (arg === "--plan") {
      if (i + 1 >= argv.length) throw new Error("--plan requires a path");
      planPath = argv[++i];
    } else if (arg.startsWith("--plan=")) {
      planPath = arg.slice("--plan=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`unrecognized argument: ${arg}`);
    } else if (reportPath === null) {
      reportPath = arg;
    } else {
      throw new Error(`unexpected positional argument: ${arg}`);
    }
  }

  if (help) {
    return { reportPath: "", htmlPath: "", planPath: null, help: true };
  }
  if (!reportPath) {
    throw new Error("missing required positional argument: <report>");
  }
  if (!htmlPath) {
    throw new Error("missing required argument: --html");
  }
  return { reportPath, htmlPath, planPath, help: false };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(
      "Usage: node skills/shipwright-eval/scripts/render_report.ts <report.json> --html <out.html> [--plan <out.md>]\n\n" +
        "Render an eval HTML report.\n",
    );
    return 0;
  }
  const report = JSON.parse(fs.readFileSync(args.reportPath, "utf8")) as EvalReport;
  write_report(report, args.htmlPath, args.planPath);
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
