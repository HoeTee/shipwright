import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { dispatch, hooks, EXIT_QUOTA_BLOCKED, EXIT_READ_ONLY_MUTATION, EXIT_UNAVAILABLE } from "./dispatch_worker.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "sw-dispatch-"));
const project = path.join(root, "project");
const user = path.join(root, "user.md");
const local = path.join(project, ".agents/shipwright-models.md");
const target = "custom/business-gpt-6.3-astra";
const slug = "gpt-6.3-astra";
const common = ["--project", project, "--settings", user, "--timeout-sec", "4"];
const original = { ...hooks };
const task = path.basename(root);
const reviewLogs = path.join(os.tmpdir(), "shipwright-worker-runs", task);
let head: string;

before(() => {
  fs.mkdirSync(path.dirname(local), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: project, encoding: "utf8" }).trim();
  git("init", "-q");
  fs.writeFileSync(path.join(project, "tracked"), "initial");
  git("add", "tracked");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
  head = git("rev-parse", "HEAD");
  for (const cli of ["opencode", "codex", "claude"]) {
    fs.writeFileSync(path.join(root, `${cli}.cjs`), `
      const fs = require('node:fs');
      const cli = '${cli}';
      const args = process.argv.slice(2);
      const prompt = args.at(-1);
      if (prompt === 'models') {
        console.log(cli === 'opencode' ? '${target}' : JSON.stringify({models:[{slug:'${slug}'}]}));
      } else if (prompt === 'block' || (prompt === 'relay' && cli === 'opencode')) {
        process.stderr.write('Codex quota verification is ');
        setTimeout(() => process.stderr.write('waiting'), 10);
        setInterval(() => {}, 1000);
      } else {
        if (prompt === 'modify') fs.writeFileSync('tracked', 'modified');
        if (prompt === 'fail' && cli === 'opencode') process.exit(1);
        console.log(JSON.stringify(args));
      }
    `);
  }
});

beforeEach(() => {
  hooks.which = cli => path.join(root, `${cli}.cjs`);
  hooks.catalog = cli => [cli === "opencode" ? target : slug];
  fs.writeFileSync(user, `implementation: ${target}\nreview: ${target}\n`);
  fs.writeFileSync(local, "");
});

after(() => {
  Object.assign(hooks, original);
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(reviewLogs, { recursive: true, force: true });
});

function worker(prompt: string, ...args: string[]) {
  return dispatch([...common, "--prompt", prompt, ...args]);
}

test("default order selects OpenCode and writes the exact invocation to the stub log", async () => {
  hooks.catalog = original.catalog;
  const { code, receipt } = await worker("work");
  assert.equal(code, 0);
  assert.equal(receipt.head_sha, head);
  assert.equal(receipt.selected_cli, "opencode");
  assert.deepEqual(JSON.parse(fs.readFileSync(receipt.logs[0], "utf8")), ["run", "--model", target, "--format", "json", "work"]);
});

test("absent OpenCode relays to the same Codex slug from a JSON catalog", async () => {
  hooks.which = cli => cli === "opencode" ? null : path.join(root, `${cli}.cjs`);
  hooks.catalog = original.catalog;
  const { code, receipt } = await worker("work");
  assert.equal(code, 0);
  assert.equal(receipt.selected_cli, "codex");
  assert.deepEqual(JSON.parse(fs.readFileSync(receipt.logs[0], "utf8")), ["exec", "-m", slug, "work"]);
});

test("quota timer interrupts a hanging worker even without a newline", async () => {
  const { code, receipt } = await worker("relay", "--quota-timeout-sec", "0.25");
  assert.equal(code, 0);
  assert.deepEqual(receipt.attempts.map(a => a.status), ["quota_blocked", "ok"]);
  assert.equal(receipt.selected_model, slug);
  assert.equal(receipt.selected_cli, "codex");
  assert.match(fs.readFileSync(receipt.logs[0], "utf8"), /verification is waiting/);
});

test("ask-human reports safe alternatives without running them after quota exhaustion", async () => {
  hooks.catalog = () => [slug, target, "other-model", "invalid entry", "https://invalid?x=y"];
  const { code, receipt } = await worker("block", "--cli-order", "opencode,codex", "--quota-timeout-sec", "0.1", "--fallback-policy", "ask-human");
  assert.equal(code, EXIT_QUOTA_BLOCKED);
  assert.equal(receipt.status, "human-decision-required");
  assert.deepEqual(receipt.attempts.map(a => a.model), [target, target]);
  assert.deepEqual(receipt.available_alternatives, ["opencode", "codex"].map(cli => ({ cli, model: "other-model" })));
});

test("ask-human stops before native after OpenCode hits quota in the default order", async () => {
  hooks.which = cli => cli === "opencode" ? path.join(root, "opencode.cjs") : null;
  hooks.catalog = () => [target, "other-model"];
  const { code, receipt } = await worker("block", "--quota-timeout-sec", "0.1", "--fallback-policy", "ask-human");
  assert.equal(code, EXIT_QUOTA_BLOCKED);
  assert.equal(receipt.status, "human-decision-required");
  assert.equal(receipt.selected_cli, "opencode");
  assert.deepEqual(receipt.attempts.map(a => a.status), ["quota_blocked", "unavailable", "unavailable"]);
  assert.deepEqual(receipt.available_alternatives, [{ cli: "opencode", model: "other-model" }]);
});

test("review catches edits to already dirty files and stores logs outside the project", async () => {
  fs.writeFileSync(path.join(project, "tracked"), "dirty");
  const { code, receipt } = await worker("modify", "--mode", "review", "--task", task);
  assert.equal(code, EXIT_READ_ONLY_MUTATION);
  assert.equal(receipt.status, "read_only_mutation");
  assert.equal(path.dirname(receipt.logs[0]), reviewLogs);
  assert.equal(receipt.role, "review");
});

test("turn overrides host-scoped project settings which override user settings", async () => {
  const args = [...common, "--prompt-file", user, "--cli-order", "native"];
  assert.equal((await dispatch(args)).receipt.selected_model, target);
  fs.writeFileSync(local, "implementation: generic\nantigravity.implementation: project-model\n");
  assert.equal((await dispatch(args)).receipt.selected_model, "project-model");
  const { receipt } = await dispatch([...args, "--model", "turn-model"]);
  assert.equal(receipt.selected_model, "turn-model");
  assert.equal(receipt.status, "native_dispatch_required");
});

test("configured order skips unrelated variants and relays process errors", async () => {
  fs.writeFileSync(local, "worker-agent-order: opencode, claude\nfallback-policy: ask-human\n");
  assert.equal((await worker("fail")).receipt.selected_cli, "claude");
  hooks.catalog = () => [`${slug}-mini`];
  const { code, receipt } = await worker("work");
  assert.equal(code, EXIT_UNAVAILABLE);
  assert.equal(receipt.status, "human-decision-required");
  assert.deepEqual(receipt.logs, []);
});

test("CLI help and invalid arguments", () => {
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(import.meta.dirname, "dispatch_worker.ts"), ...args], { encoding: "utf8" });
  const help = cli("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);
  assert.equal(cli("--unknown").status, 2);
  assert.equal(cli(...common, "--prompt", "work", "--mode", "invalid").status, 2);
});
