import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { hooks as runtime, opencode_command } from "./run_opencode_verified.ts";
import {
  DEFAULT_WORKER_AGENT_ORDER, legacy_preferences, parse_dispatch_policy, parse_model,
  resolve_worker_agent_order,
} from "../skills/shipwright-setup/resolve_models.ts";

export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_PROCESS = 5;
export const EXIT_TIMEOUT = 6;
export const EXIT_READ_ONLY_MUTATION = 7;
export const EXIT_QUOTA_BLOCKED = 42;
export const EXIT_UNAVAILABLE = 43;

const help = `Usage: node scripts/dispatch_worker.ts --project DIR (--prompt TEXT | --prompt-file PATH)
  [--mode edit|review] [--role implementation|review|planning] [--model ID]
  [--cli-order opencode,codex,claude,native] [--fallback-policy auto|ask-human]
  [--quota-timeout-sec 20] [--timeout-sec 600] [--settings PATH] [--project-settings PATH]
  [--host antigravity] [--task SLUG] [-h|--help]`;

const sensitive = /(?:api[_-]?key|password|credential|secret|token|authorization|bearer\s|\bsk-|\bgh[pousr]_|\bgithub_pat_|-----BEGIN .*PRIVATE KEY)/i;
const secrets = Object.entries(process.env).flatMap(([key, value]) =>
  sensitive.test(key) && value ? [value] : []);

function safe(text: string) {
  return !sensitive.test(text) && !secrets.some(value => text.includes(value));
}

function modelId(value: unknown): value is string {
  return typeof value === "string" && /^[\w][\w./:+-]{0,159}$/.test(value) && safe(value);
}

function canonical(id: string) {
  const [family] = parse_model(id);
  const slug = id.slice(id.lastIndexOf("/") + 1).toLowerCase();
  return family === "gpt" ? slug.replace(/^business-/, "") : slug;
}

function milliseconds(value: string) {
  const ms = Number(value) * 1000;
  if (!(ms >= 1 && ms <= 2_147_483_647)) throw new Error("Invalid timeout");
  return ms;
}

function settings(file: string) {
  return fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
}

function configure(args: string[]) {
  const string = { type: "string" } as const;
  const { values: v } = parseArgs({ args, options: {
    project: string, mode: string, role: string, prompt: string, "prompt-file": string,
    model: string, "cli-order": string, "fallback-policy": string, "quota-timeout-sec": string,
    "timeout-sec": string, settings: string, "project-settings": string, host: string, task: string,
  } });
  const mode = v.mode ?? "edit";
  const role = v.role ?? (mode === "edit" ? "implementation" : "review");
  const task = v.task ?? role;
  if (!v.project || !fs.statSync(v.project).isDirectory() || !["edit", "review"].includes(mode)
    || !["implementation", "review", "planning"].includes(role) || !/^[\w-]{1,100}$/.test(task)
    || !safe(task) || (v.prompt === undefined) === (v["prompt-file"] === undefined)) throw new Error("Invalid options");
  const prompt = v.prompt ?? fs.readFileSync(v["prompt-file"] ?? "", "utf8");
  if (!prompt.trim()) throw new Error("Empty prompt");
  const project = path.resolve(v.project);
  const host = v.host ?? "antigravity";
  const file = ".agents/shipwright-models.md";
  const user = settings(v.settings ?? path.join(os.homedir(), file));
  const local = settings(v["project-settings"] ?? path.join(project, file));
  const policy = { ...parse_dispatch_policy(user, host), ...parse_dispatch_policy(local, host) };
  if (v["cli-order"] !== undefined) policy.worker_agent_order = v["cli-order"].split(",").map(s => s.trim());
  const order = resolve_worker_agent_order(policy);
  const fallback = v["fallback-policy"] ?? policy.fallback_policy ?? "auto";
  const target = v.model ?? legacy_preferences(local, role, host)[0] ?? legacy_preferences(user, role, host)[0];
  if (order.some(cli => !DEFAULT_WORKER_AGENT_ORDER.some(name => name === cli))
    || (fallback !== "auto" && fallback !== "ask-human") || (target !== undefined && !modelId(target))) {
    throw new Error("Invalid dispatch settings");
  }
  return { project, role, task, prompt, review: mode === "review", target, order, fallback,
    quotaMs: milliseconds(v["quota-timeout-sec"] ?? "20"), timeoutMs: milliseconds(v["timeout-sec"] ?? "600") };
}

type Config = ReturnType<typeof configure>;

function catalogIds(data: unknown): unknown[] {
  if (Array.isArray(data)) return data.flatMap(catalogIds);
  if (typeof data === "string") return [data];
  if (!data || typeof data !== "object") return [];
  if ("models" in data) return catalogIds(data.models);
  if ("data" in data) return catalogIds(data.data);
  if ("slug" in data) return [data.slug];
  if ("id" in data) return [data.id];
  return [];
}

function catalog(cli: string, binary: string, cwd: string, timeout: number): string[] {
  const [command, ...args] = opencode_command(binary, cli === "codex" ? ["debug", "models"] : ["models"]);
  const text = execFileSync(command, args, { cwd, timeout: Math.min(timeout, 10000), killSignal: "SIGKILL",
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  if (/^[\[{]/.test(text)) return catalogIds(JSON.parse(text)).filter(modelId);
  return text.split(/\r?\n/).map(line => line.trim()).filter(modelId);
}

export const hooks = {
  which: (cli: string) => runtime.which(cli) ?? (process.platform === "win32" ? runtime.which(`${cli}.ps1`) : null),
  catalog,
};

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 });
}

function snapshot(root: string) {
  // Porcelain v2 includes HEAD and index object IDs; hash dirty worktree bytes separately.
  const status = git(root, "status", "--porcelain=v2", "--branch", "-z", "-uall", "--no-renames");
  const hash = createHash("sha256").update(status);
  for (const row of status.split("\0")) {
    if (!row || row.startsWith("#")) continue;
    const fields = row.startsWith("? ") ? 1 : row.startsWith("u ") ? 10 : 8;
    const file = path.join(root, row.split(" ").slice(fields).join(" "));
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat?.isFile()) hash.update(createHash("sha256").update(fs.readFileSync(file)).digest());
    else if (stat?.isSymbolicLink()) hash.update(fs.readlinkSync(file));
  }
  return hash.digest("hex");
}

const quota = /quota verification is waiting|429\b.*too many requests|too many requests|rate[ -]?limit|retry window|quota exceeded/i;
type Outcome = "ok" | "quota_blocked" | "timeout" | "error";

async function run(config: Config, binary: string, cli: string, model: string, log: string): Promise<Outcome> {
  const args = cli === "opencode" ? ["run", "--model", model, "--format", "json"]
    : cli === "codex" ? ["exec", "-m", model] : ["-p", "--model", model];
  const [command, ...argv] = opencode_command(binary, [...args, config.prompt]);
  const fd = fs.openSync(log, "wx", 0o600);
  try {
    return await new Promise<Outcome>((resolve) => {
      const child = spawn(command, argv, { cwd: config.project, stdio: ["ignore", "pipe", "pipe"],
        detached: process.platform !== "win32", windowsHide: true });
      let blocked: NodeJS.Timeout | undefined;
      let force: NodeJS.Timeout | undefined;
      let stopped: Outcome | undefined;
      function terminate(signal: "SIGTERM" | "SIGKILL") {
        if (!child.pid) return;
        try {
          if (process.platform !== "win32") process.kill(-child.pid, signal);
          else if (command === process.execPath) child.kill(signal);
          else execFileSync("taskkill", ["/PID", String(child.pid), "/T", ...(signal === "SIGKILL" ? ["/F"] : [])], { stdio: "ignore" });
        } catch { child.kill(signal); }
      }
      function stop(reason: Outcome) {
        if (stopped) return;
        stopped = reason;
        terminate("SIGTERM");
        force = setTimeout(() => terminate("SIGKILL"), 500);
      }
      const deadline = setTimeout(() => stop(blocked ? "quota_blocked" : "timeout"), config.timeoutMs);
      function write(line: string) {
        try { fs.writeSync(fd, (safe(line) ? line : "[redacted]") + "\n"); }
        catch { stop("error"); }
      }
      for (const stream of [child.stdout, child.stderr]) {
        let pending = "";
        stream.setEncoding("utf8");
        stream.on("data", (chunk: string) => {
          pending += chunk;
          if (!blocked && quota.test(pending)) blocked = setTimeout(() => stop("quota_blocked"), config.quotaMs);
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) {
            write(line);
            if (cli === "opencode" && /^\s*\{/.test(line)) {
              try {
                const event = JSON.parse(line);
                if (event?.type === "error") stop(blocked ? "quota_blocked" : "error");
                if (event?.type === "step_finish" && event.part?.reason === "stop") {
                  clearTimeout(blocked);
                  blocked = undefined;
                }
              } catch { /* Non-event diagnostic. */ }
            }
          }
        });
        stream.on("end", () => { if (pending) write(pending); });
      }
      child.on("error", () => { stopped ??= "error"; });
      child.on("close", code => {
        clearTimeout(deadline);
        clearTimeout(blocked);
        clearTimeout(force);
        resolve(stopped ?? (code === 0 ? "ok" : blocked ? "quota_blocked" : "error"));
      });
    });
  } finally { fs.closeSync(fd); }
}

export async function dispatch(args: string[]) {
  const attempts: { cli: string; model?: string; status: string }[] = [];
  const logs: string[] = [];
  const available_alternatives: { cli: string; model: string }[] = [];
  let head_sha: string | null = null;
  let selected_cli: string | null = null;
  let selected_model: string | null = null;
  let config: Config | undefined;
  function result(code: number, status: string, reason?: string) {
    return { code, receipt: { ok: code === EXIT_OK, status, reason, head_sha, selected_cli, selected_model,
      role: config?.role, target_model: config?.target ?? null, fallback_policy: config?.fallback,
      attempts, logs, available_alternatives } };
  }
  try { config = configure(args); }
  catch { return result(EXIT_USAGE, "usage", help); }
  const { project, review, target, fallback, order, task, timeoutMs } = config;
  try {
    const [head, root] = git(project, "rev-parse", "HEAD", "--show-toplevel").trimEnd().split(/\r?\n/);
    head_sha = head;
    const before = review ? snapshot(root) : null;
    if (!target) return result(EXIT_UNAVAILABLE, "human-decision-required", "model_required");
    const slug = canonical(target);
    const folder = review ? path.join(os.tmpdir(), "shipwright-worker-runs", task)
      : path.join(project, ".shipwright/state/worker-runs", task);
    for (const cli of order) {
      if (cli === "native") {
        if (fallback === "ask-human" && attempts.some(a =>
          a.status === "quota_blocked" || a.status === "error" || a.status === "timeout")) break;
        selected_cli = cli;
        selected_model = target;
        return result(EXIT_OK, "native_dispatch_required");
      }
      let outcome: Outcome | "unavailable" | "unsupported" = "unavailable";
      let model: string | undefined;
      try {
        const binary = hooks.which(cli);
        if (binary) {
          const ids = [...new Set(hooks.catalog(cli, binary, project, timeoutMs).filter(modelId))];
          for (const id of ids) if (canonical(id) !== slug) available_alternatives.push({ cli, model: id });
          model = ids.includes(target) ? target : ids.find(id => canonical(id) === slug);
          outcome = "unsupported";
          if (model) {
            fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
            const log = path.join(folder, `${cli}-${randomUUID()}.log`);
            logs.push(log);
            selected_cli = cli;
            selected_model = model;
            outcome = await run(config, binary, cli, model, log);
          }
        }
      } catch { outcome = "error"; }
      attempts.push({ cli, model, status: outcome });
      if (review && snapshot(root) !== before) return result(EXIT_READ_ONLY_MUTATION, "read_only_mutation");
      if (outcome === "ok") return result(EXIT_OK, "ok");
    }
    const blocked = attempts.some(a => a.status === "quota_blocked");
    const reason = blocked ? "quota_blocked" : "unavailable";
    const code = blocked ? EXIT_QUOTA_BLOCKED : fallback === "ask-human" ? EXIT_UNAVAILABLE
      : attempts.some(a => a.status === "timeout") ? EXIT_TIMEOUT
      : attempts.some(a => a.status === "error") ? EXIT_PROCESS : EXIT_UNAVAILABLE;
    return result(code, fallback === "ask-human" ? "human-decision-required" : reason, reason);
  } catch { return result(EXIT_PROCESS, "process_error"); }
}

function normCase(filePath: string) {
  return process.platform === "win32" ? filePath.toLowerCase() : filePath;
}

if (process.argv[1] && normCase(path.resolve(process.argv[1])) === normCase(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) process.stdout.write(help + "\n");
  else {
    const { code, receipt } = await dispatch(args);
    process.stdout.write(JSON.stringify(receipt) + "\n");
    process.exitCode = code;
  }
}
