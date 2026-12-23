#!/usr/bin/env node
/** Render a coordinator-owned Orders acceptance assignment outside the checkout. */

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function realpathOrResolve(target: string): string {
  const resolved = path.resolve(target);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

const SELF = realpathOrResolve(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(path.dirname(SELF), "..", "..");
export const ORDERS = "tests/orca-dispatch/orders";
export const PLAYBOOK = "skills/shipwright-flow/playbooks/feature.md";

export const MODES: Record<string, [string, string, string]> = {
  filter: [
    "filter.js",
    "Implement the Status select filter using each row's hidden property.",
    "Paid shows 101 and 103, Pending shows 102, and All restores every order.",
  ],
  export: [
    "export.js",
    "Implement the Export CSV button; export only visible Orders rows and " +
      "use each row's data-status for the CSV status column.",
    "The browser downloads orders.csv with the visible IDs in table order.",
  ],
  combined: [
    "",
    "Verify the integration commit from the real Orders UI and save browser evidence.",
    "Paid and Pending show exactly the downloaded CSV IDs and All restores every order.",
  ],
};

interface ParsedArgs {
  help: boolean;
  mode?: string;
  project?: string;
  repo?: string;
  base?: string;
  modelRequest?: string;
  settings?: string;
  output?: string;
  evidence?: string;
  dep: string[];
  contains: string[];
}

const HELP_TEXT = `usage: prepare_orders.ts [-h] --project PROJECT --repo REPO --base BASE
                         --model-request MODEL_REQUEST --settings SETTINGS
                         --output OUTPUT --evidence EVIDENCE
                         [--dep DEP] [--contains CONTAINS]
                         {filter,export,combined}

Render a coordinator-owned Orders acceptance assignment outside the checkout.

positional arguments:
  {filter,export,combined}

options:
  -h, --help            show this help message and exit
  --project PROJECT
  --repo REPO
  --base BASE
  --model-request MODEL_REQUEST
  --settings SETTINGS
  --output OUTPUT
  --evidence EVIDENCE
  --dep DEP
  --contains CONTAINS`;

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const out: ParsedArgs = { help: false, dep: [], contains: [] };
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      out.help = true;
      return out;
    }
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const flag = eq === -1 ? arg : arg.slice(0, eq);
      const takeValue = (): string => {
        if (eq !== -1) return arg.slice(eq + 1);
        if (i + 1 >= argv.length) throw new Error(`argument ${flag}: expected one argument`);
        i += 1;
        return argv[i];
      };
      if (flag === "--project") out.project = takeValue();
      else if (flag === "--repo") out.repo = takeValue();
      else if (flag === "--base") out.base = takeValue();
      else if (flag === "--model-request") out.modelRequest = takeValue();
      else if (flag === "--settings") out.settings = takeValue();
      else if (flag === "--output") out.output = takeValue();
      else if (flag === "--evidence") out.evidence = takeValue();
      else if (flag === "--dep") out.dep.push(takeValue());
      else if (flag === "--contains") out.contains.push(takeValue());
      else throw new Error(`unrecognized arguments: ${arg}`);
    } else if (arg.startsWith("-") && arg.length > 1) {
      throw new Error(`unrecognized arguments: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }
  if (positionals.length === 0) {
    throw new Error("the following arguments are required: mode");
  }
  if (positionals.length > 1) {
    throw new Error(`unrecognized arguments: ${positionals.slice(1).join(" ")}`);
  }
  const mode = positionals[0];
  if (!Object.prototype.hasOwnProperty.call(MODES, mode)) {
    throw new Error(`argument mode: invalid choice: '${mode}' (choose from 'filter', 'export', 'combined')`);
  }
  out.mode = mode;

  const missing: string[] = [];
  if (!out.project) missing.push("--project");
  if (!out.repo) missing.push("--repo");
  if (!out.base) missing.push("--base");
  if (!out.modelRequest) missing.push("--model-request");
  if (!out.settings) missing.push("--settings");
  if (!out.output) missing.push("--output");
  if (!out.evidence) missing.push("--evidence");
  if (missing.length > 0) {
    throw new Error(`the following arguments are required: ${missing.join(", ")}`);
  }
  return out;
}

function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

export function main(
  argv: readonly string[] = process.argv.slice(2),
  io: { writeStdout?: (s: string) => void; writeStderr?: (s: string) => void } = {},
): number {
  const writeStdout = io.writeStdout ?? ((s: string) => process.stdout.write(s));
  const writeStderr = io.writeStderr ?? ((s: string) => process.stderr.write(s));
  const fail = (message: string): number => {
    writeStderr(`prepare_orders.ts: error: ${message}\n`);
    return 2;
  };

  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  if (args.help) {
    writeStdout(`${HELP_TEXT}\n`);
    return 0;
  }

  const mode = args.mode!;
  if (mode === "combined" && (new Set(args.dep).size !== 2 || new Set(args.contains).size !== 2)) {
    return fail("Combined verification requires both distinct Tasks and both feature commits");
  }

  const project = realpathOrResolve(args.project!);
  const headRes = spawnSync("git", ["-C", project, "rev-parse", "HEAD"], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (headRes.error || headRes.status !== 0) {
    return fail(`git rev-parse HEAD failed: ${headRes.error ? headRes.error.message : headRes.stderr}`);
  }
  const head = (headRes.stdout || "").trim();
  if (head !== args.base) {
    return fail(`Expected exact base ${args.base}, observed HEAD ${head}`);
  }
  for (const commit of args.contains) {
    const ancestorRes = spawnSync("git", ["-C", project, "merge-base", "--is-ancestor", commit, head], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (ancestorRes.error || ancestorRes.status !== 0) {
      return fail(`Commit ${commit} is not an ancestor of ${head}`);
    }
  }

  const [file, instruction, condition] = MODES[mode];
  const check = `node ${ORDERS}/verify.cjs ${mode}`;
  const paths = [
    "skills/shipwright-flow/SKILL.md",
    "references/flow-handoff.md",
    PLAYBOOK,
    "references/project-work.md",
    "references/setup/models.md",
    "skills/shipwright-setup/resolve_models.ts",
    "skills/shipwright-swarm/SKILL.md",
    "adapters/dispatch.md",
    "adapters/orca/dispatch.ts",
    "adapters/orca/skills/shipwright-orca/SKILL.md",
  ];
  const pins: Record<string, string> = {};
  for (const name of paths) {
    pins[name] = crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, name))).digest("hex");
  }
  const model = JSON.parse(stripBom(fs.readFileSync(args.modelRequest!, "utf8"))) as Record<string, unknown>;
  if (!file && Array.isArray(model.capabilities)) {
    model.capabilities = model.capabilities.filter((value) => value !== "worktree-write");
  }
  const assignment = {
    feature: `orders-${mode}`,
    agent: model.host,
    role: model.role,
    placement: { mode: "new-top-level", repo: args.repo, reason: "the user named it" },
    model_request: model,
    model_settings: realpathOrResolve(args.settings!),
    instructions:
      `${instruction} Run ${check}. Save the pre-edit starting HEAD check and exact ` +
      "browser output to the evidence directory. Report the result and candidate SHA. " +
      "Use locally installed Playwright and browser settings as documented in the fixture.",
    deps: args.dep,
    evidence_dir: realpathOrResolve(args.evidence!),
    brief: {
      version: 1,
      goal: instruction,
      latest_instruction: condition,
      authorization: {
        read_only: !file,
        scope: file ? [`${ORDERS}/${file}`] : [],
        operations: file ? ["edit", "verify", "commit"] : ["verify"],
        constraints: ["Local candidate only", "Keep settings and evidence outside the project"],
      },
      project: { id: args.repo, worktree: project, baseline: head, candidate: head },
      bundle: { root: ROOT, files: pins },
      route: { playbook: PLAYBOOK, step: file ? "implement" : "verify" },
      acceptance: { conditions: [condition], checks: [check], evidence: [], gaps: [] },
    },
  };
  fs.writeFileSync(args.output!, `${JSON.stringify(assignment, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  return 0;
}

function isMain(metaUrl: string): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  const selfPath = fileURLToPath(metaUrl);
  const norm = (p: string): string => {
    const resolved = realpathOrResolve(p);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return norm(argv1) === norm(selfPath);
}

if (isMain(import.meta.url)) {
  process.exitCode = main();
}
