import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { checkGateEvidence, classifyTier, git } from "./delivery_gate.ts";

type Files = Record<string, string | null>;

function fixture(t: TestContext, changes: Files, initial: Files = {}) {
  const root = fs.mkdtempSync(path.resolve(".gate-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  function write(name: string, text: string | null) {
    const file = path.join(root, name);
    if (text === null) return fs.unlinkSync(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  function commit(files: Files) {
    for (const [file, text] of Object.entries(files)) write(file, text);
    git(root, "add", "-f", ".");
    git(root, "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-m", "fixture");
  }
  git(root, "init", "-b", "topic");
  commit({ "README.md": "base", ...initial });
  commit(changes);
  const sha = git(root, "rev-parse", "HEAD");
  write("brief.json", JSON.stringify({
    version: 1, project: { worktree: root, candidate: sha },
    authorization: { operations: ["open_pr"], read_only: false },
  }));
  write("facts.json", JSON.stringify({
    repository: "example/app", head_branch: "topic", base: "main", default_branch: "main",
    stop_pending: false, verified_head: sha, observed_remote_head: sha, existing_pr: false,
  }));
  const evidenceFile = `.shipwright/evidence/gate-${sha.slice(0, 7)}.json`;
  function evidence(tier: string, fields = {}) {
    write(evidenceFile, JSON.stringify({ sha, passed: true, tier, ...fields }));
  }
  function run(args: string[], status: number) {
    const result = spawnSync(process.execPath, [path.join(import.meta.dirname, "delivery_gate.ts"),
      "open_pr", "--brief", "brief.json", "--facts", "facts.json", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, status, result.stderr + result.stdout);
    if (status === 2) return result.stderr;
    return JSON.parse(result.stdout);
  }
  function gate(reason?: string, ...args: string[]) {
    const value = run(["--diff-base", "HEAD^", ...args], reason ? 1 : 0);
    assert.equal(value.allowed, !reason);
    assert.equal(value.reason, reason);
    return value;
  }
  return { root, sha, write, evidence, evidenceFile, run, gate };
}

test("legacy open_pr preserves its exact decision without evidence", (t) => {
  const repo = fixture(t, { "e2e/test.ts": "changed" });
  assert.deepEqual(repo.run([], 0), {
    allowed: true, action: "open_pr", candidate: repo.sha, repository: "example/app",
    base: "main", head_branch: "topic", pr: null,
  });
  assert.match(repo.run(["--mode", "unknown"], 2), /invalid mode/);
});

for (const [file, tier] of [
  ["README.md", "LOW"], ["src/parser.ts", "MED-Logic"], ["views/card.tsx", "MED-UI"],
  ["src/realtime/ws.ts", "MED-AI/Sys"], ["src/state-machine.ts", "HIGH"],
]) {
  test(`${file} requires ${tier}`, () => assert.equal(classifyTier([file]), tier));
}

test("highest tier wins across the entire diff", () => {
  assert.equal(classifyTier(["README.md", "parser.ts", "form.vue", "wire.ts", "retry.ts"]), "HIGH");
});

test("missing or invalid JSON blocks LOW, short HEAD passes", (t) => {
  const repo = fixture(t, { "README.md": "new" });
  repo.gate("GATE_EVIDENCE_MISSING");
  repo.write(repo.evidenceFile, "{");
  repo.gate("GATE_EVIDENCE_MISSING");
  repo.evidence("LOW", { sha: repo.sha.slice(0, 7) });
  repo.gate();
});

test("logic rejects stale, failed or insufficient evidence", (t) => {
  const repo = fixture(t, { "redactor.ts": "new" });
  repo.evidence("MED-Logic", { sha: "stale" });
  repo.gate("GATE_EVIDENCE_SHA_MISMATCH");
  repo.evidence("MED-Logic", { passed: false });
  repo.gate("GATE_EVIDENCE_FAILED");
  repo.evidence("LOW");
  repo.gate("GATE_EVIDENCE_TIER_INSUFFICIENT");
  repo.evidence("MED-Logic");
  repo.gate();
});

const browser = { driver: "chromium", consoleErrors: 0, pageErrors: 0 };
test("real browser with no errors passes UI", (t) => {
  const repo = fixture(t, { "form.vue": "new" });
  repo.evidence("MED-UI", browser);
  repo.gate();
});

for (const invalid of [{ driver: "mock-html" }, { driver: "mock.html" }, { driver: " " }, { consoleErrors: 1 }, { pageErrors: 1 }]) {
  test(`UI rejects ${JSON.stringify(invalid)} even at a higher rank`, () => {
    const evidence = { sha: "abc1234", passed: true, tier: "HIGH", ...browser, ...invalid };
    assert.deepEqual(checkGateEvidence(evidence, evidence.sha, "MED-UI"), { allowed: false, reason: "GATE_EVIDENCE_UI_INVALID" });
  });
}

test("HIGH requires a successful formal check", (t) => {
  const repo = fixture(t, { "lease.ts": "new" });
  repo.evidence("HIGH");
  repo.gate("GATE_EVIDENCE_FORMAL_MISSING");
  for (const fields of [{ formalPassed: true }, { checks: { formal: true } }, { checks: { formal: { passed: true } } }]) {
    repo.evidence("HIGH", fields);
    repo.gate();
  }
});

test("only qa-maintain unlocks all holdout roots", (t) => {
  const paths = [".shipwright/e2e/a", ".shipwright/formal/b", "e2e/c", "formal/d", ".agents/skills/verify-app/test", ".claude/skills/verify-web/a/b"];
  const repo = fixture(t, Object.fromEntries(paths.map((p) => [p, "new"])));
  repo.evidence("HIGH", { formalPassed: true });
  for (const mode of ["feature", "fix", "docs"]) {
    assert.deepEqual(repo.gate("HOLDOUT_MUTATION_BLOCKED", "--mode", mode).blocked_paths.sort(), [...paths].sort());
  }
  repo.gate(undefined, "--mode", "qa-maintain");
});

test("moving a holdout outside the lock still blocks", (t) => {
  const repo = fixture(t, { "e2e/a": null, a: "same" }, { "e2e/a": "same" });
  assert.deepEqual(repo.gate("HOLDOUT_MUTATION_BLOCKED").blocked_paths, ["e2e/a"]);
});

const docs = { "DESIGN.md": "old", "docs/adr/one.md": "old" };
const migration = { "migrations/001.sql": "select 1" };
test("migration without a documentation convention passes with system evidence", (t) => {
  const repo = fixture(t, migration);
  repo.evidence("MED-AI/Sys");
  repo.gate();
});

test("architecture needs both docs or a pending companion", (t) => {
  const repo = fixture(t, { ...migration, "DESIGN.md": "updated" }, docs);
  repo.evidence("MED-AI/Sys");
  assert.deepEqual(repo.gate("ARCHITECTURE_DOC_SYNC_REQUIRED").triggered_paths, Object.keys(migration));
  repo.write("stack.json", '{"docs":[{"status":"closed"}]}');
  repo.gate("ARCHITECTURE_DOC_SYNC_REQUIRED", "--delivery-stack", "stack.json");
  repo.write("stack.json", '{"docs":[{"status":"pending"}]}');
  repo.gate(undefined, "--delivery-stack", "stack.json");
});

test("deleting the only ADR does not document a contract", (t) => {
  fixture(t, { "contracts/api.proto": "new", "DESIGN.md": "new", "docs/adr/one.md": null }, docs)
    .gate("ARCHITECTURE_DOC_SYNC_REQUIRED");
});

test("contract with design and ADR updates passes", (t) => {
  const repo = fixture(t, { "contracts/api.proto": "new", "DESIGN.md": "new", "docs/adr/two.md": "new" }, docs);
  repo.evidence("LOW");
  repo.gate();
});

const asset = "public/voice-pcm.js";
const original = { [asset]: "old", "caller.ts": "load('/voice-pcm.js?v=1')" };
test("an unchanged version and self-reference cannot bust the cache", (t) => {
  const repo = fixture(t, { [asset]: "// voice-pcm.js?v=2", "caller.ts": "use('/voice-pcm.js?v=1')" }, original);
  assert.deepEqual(repo.gate("UNHASHED_PUBLIC_ASSET_PROTOCOL_DRIFT").assets, [asset]);
});

test("caller version bump passes", (t) => {
  const repo = fixture(t, { [asset]: "new", "caller.ts": "load('/voice-pcm.js?v=2')" }, original);
  repo.evidence("LOW");
  repo.gate();
});

test("hashed files and renamed assets need no query bump", (t) => {
  const hashed = "public/app.a1b2c3d4.js";
  const repo = fixture(t, { [hashed]: "new", [asset]: null, "public/new.js": "old" }, { ...original, [hashed]: "base" });
  repo.evidence("LOW");
  repo.gate();
});

test("custom globs extend each rule and removing .shipwright restores defaults", (t) => {
  const repo = fixture(t, { "custom/sub/app.js": "new" }, { "custom/sub/app.js": "old", "DESIGN.md": "old" });
  const policy = (settings: object) => repo.write(".shipwright/policy.json", JSON.stringify(settings));
  repo.evidence("LOW");
  policy({ tiers: { HIGH: ["custom/**"] } });
  repo.gate("GATE_EVIDENCE_TIER_INSUFFICIENT");
  policy({ holdout_paths: ["custom/*/"] });
  repo.gate("HOLDOUT_MUTATION_BLOCKED");
  policy({ architecture_paths: ["custom/**"] });
  repo.gate("ARCHITECTURE_DOC_SYNC_REQUIRED");
  policy({ public_asset_globs: ["custom/**/*.js"] });
  repo.gate("UNHASHED_PUBLIC_ASSET_PROTOCOL_DRIFT");
  fs.rmSync(path.join(repo.root, ".shipwright"), { recursive: true });
  repo.gate("GATE_EVIDENCE_MISSING");
  repo.evidence("LOW");
  repo.gate();
});
