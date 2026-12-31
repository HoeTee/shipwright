import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  HOSTS,
  ValueError,
  evaluate_host_health,
  normalize_host,
  profile_path,
  run,
} from "./resolve_models.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER = path.join(HERE, "resolve_models.ts");

function entry(
  model: string,
  connection = "native",
  source = "native",
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    catalog_id: model,
    model,
    connection,
    source,
    capabilities: ["text", "tools", "worktree-read", "worktree-write"],
    efforts: ["low", "medium", "high", "ultra"],
    independent: true,
    isolated_write: true,
    ...overrides,
  };
}

const ASTRA = entry("gpt-6.2-astra");
const SOL = entry("gpt-6.2-sol");
const GLM = entry("glm-5.4", "glm");
const RELAY = entry("gpt-6.2-astra", "relay", "trusted-relay", {
  catalog_id: "Business/gpt-6.2-astra",
  requested_id: "Business/gpt-6.2-astra",
  effective_ids: ["openai/gpt-6.2-astra"],
});
const CATALOG = [SOL, ASTRA, GLM];
const LIVE = [
  { slug: "gpt-6.2-astra", supported_reasoning_levels: ["low", "medium", "high", "xhigh", "ultra"] },
  { slug: "gpt-6.2-sol", supported_reasoning_levels: ["low", "medium", "high"] },
];
const LOW_ONLY = [{ slug: "gpt-6.2-astra", supported_reasoning_levels: ["low", "medium", "high"] }];
const SOL_ONLY = [{ slug: "gpt-6.2-sol", supported_reasoning_levels: ["low", "medium", "high"] }];
const SECRET = "sk-secret-value";
const PRIVATE = "https://private.internal/v1";
const SECRETS: Record<string, unknown> = {
  apiKey: SECRET,
  api_key: SECRET,
  token: SECRET,
  secret: SECRET,
  password: SECRET,
  authorization: `Bearer ${SECRET}`,
  baseURL: PRIVATE,
  base_url: PRIVATE,
  endpoint: PRIVATE,
  url: PRIVATE,
  headers: { "x-api-key": SECRET },
};

function receipt(
  model: Record<string, unknown>,
  status: string,
  effort = "ultra",
  side_effects = "none",
  effective_id: string | null = null,
): Record<string, unknown> {
  return {
    catalog_id: model.catalog_id,
    requested_id: model.requested_id,
    connection: model.connection,
    effort,
    status,
    side_effects,
    effective_id,
  };
}

function codes(result: Record<string, unknown>): string[] {
  return (result.warnings as { code: string }[]).map((w) => w.code);
}

describe("HostHealthTest", () => {
  let tempDir: string;
  let settingsPath: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sw-resolve-models-"));
    settingsPath = profile_path("codex", tempDir);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function cli(
    action: string,
    request: unknown,
    expectedExit = 0,
    extraArgs: string[] = [],
  ): Record<string, unknown> {
    const proc = spawnSync(
      process.execPath,
      [HELPER, action, "--settings", settingsPath, ...extraArgs],
      {
        input: JSON.stringify(request),
        encoding: "utf8",
        windowsHide: true,
      },
    );
    assert.equal(proc.status, expectedExit, proc.stderr);
    return JSON.parse(proc.stdout) as Record<string, unknown>;
  }

  function step(host = "codex", overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return run({ host, needs: [], ...overrides }, settingsPath);
  }

  function worker(
    host = "codex",
    role = "planning",
    entries: unknown[] = CATALOG,
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return run(
      {
        host,
        role,
        worker_tool: true,
        catalog: { status: "ok", entries },
        ...overrides,
      },
      settingsPath,
    );
  }

  function assertNoSecrets(text: string): void {
    assert.equal(text.includes(SECRET), false);
    assert.equal(text.includes("private.internal"), false);
  }

  it("test_without_host_health_the_legacy_shape_is_unchanged", () => {
    const legacy = { status: "setup-required", missing: ["local"], gaps: [] };
    assert.deepEqual(run({ host: "codex", needs: ["local"] }, settingsPath), legacy);
    assert.deepEqual(cli("check", { host: "codex", needs: ["local"] }), legacy);
    assert.deepEqual(
      cli("check", { host: "codex", needs: ["local"], strict_host_health: true }),
      legacy,
    );
    const ready = { host: "opencode", needs: ["local"], observed: { local: true } };
    assert.deepEqual(run(ready, settingsPath), { status: "ready", missing: [], gaps: [] });
    assert.deepEqual(new Set(Object.keys(cli("check", ready))), new Set(["status", "missing", "gaps"]));
    for (const host of ["codex", "opencode", "claude", "cursor"]) {
      for (const result of [worker(host), worker(host, "speech")]) {
        const allowed = new Set(["status", "selection", "reason"]);
        for (const key of Object.keys(result)) {
          assert.ok(allowed.has(key), `unexpected key ${key} in ${JSON.stringify(result)}`);
        }
        assert.equal("warnings" in result, false);
        assert.equal("host_health" in result, false);
        assert.equal("remediation" in result, false);
      }
    }
  });

  it("test_opencode_custom_provider_limits_and_skills_paths", () => {
    const missing = step("opencode", { host_health: { custom_provider: true } });
    assert.deepEqual(codes(missing), ["opencode_missing_limit_context"]);
    assert.equal(missing.status, "ready");
    assert.deepEqual(missing.host_health, {
      status: "warning",
      checks: { limit_context_ok: false },
    });
    assert.equal("remediation" in missing, false);
    const firstWarning = (missing.warnings as Record<string, string>[])[0];
    assert.deepEqual(
      new Set(Object.keys(firstWarning)),
      new Set(["code", "message", "remediation"]),
    );
    assert.ok(firstWarning.remediation.includes("limit.context"));
    assert.ok(firstWarning.remediation.includes("1000000"));
    for (const value of [0, -5, true, "1000000", Number.NaN]) {
      const result = step("opencode", {
        host_health: { custom_provider: true, limit_context: value },
      });
      assert.deepEqual(codes(result), ["opencode_missing_limit_context"], String(value));
    }
    assert.deepEqual(step("opencode", { host_health: { custom_provider: false } }).host_health, {
      status: "ready",
      checks: {},
    });
    const strict = step("opencode", { host_health: { custom_provider: true, strict: true } });
    assert.equal(strict.status, "setup-required");
    assert.equal((strict.host_health as Record<string, unknown>).status, "setup-required");
    assert.deepEqual(
      strict.remediation,
      (strict.warnings as { remediation: string }[]).map((w) => w.remediation),
    );
    assert.deepEqual([strict.missing, strict.gaps], [[], []]);
    const top = step("opencode", {
      host_health: { custom_provider: true },
      strict_host_health: true,
    });
    assert.deepEqual(
      [top.status, (top.host_health as Record<string, unknown>).status],
      ["setup-required", "setup-required"],
    );
    const relaxed = step("opencode", {
      host_health: { custom_provider: true, strict: false },
      strict_host_health: false,
    });
    assert.equal(relaxed.status, "ready");
  });

  it("test_opencode_healthy_custom_provider_and_unreadable_skills_paths", () => {
    const healthy = step("opencode", {
      host_health: {
        custom_provider: true,
        limit_context: 1000000,
        limit_output: 32000,
        skills_paths_readable: true,
      },
    });
    assert.equal(healthy.status, "ready");
    assert.deepEqual(healthy.warnings, []);
    assert.deepEqual(healthy.host_health, {
      status: "ready",
      checks: {
        limit_context_ok: true,
        limit_output_ok: true,
        skills_paths_readable: true,
      },
    });
    assert.equal("remediation" in healthy, false);
    assert.deepEqual(
      codes(
        step("opencode", {
          host_health: {
            custom_provider: true,
            limit_context: 1000000,
            skills_paths_readable: false,
          },
        }),
      ),
      ["opencode_skills_path_unreadable"],
    );
    const unreadable = step("opencode", {
      host_health: {
        custom_provider: true,
        limit_context: 1000000,
        skills_paths_readable: false,
      },
    });
    assert.equal(unreadable.status, "ready");
    assert.deepEqual(unreadable.host_health, {
      status: "warning",
      checks: { limit_context_ok: true, skills_paths_readable: false },
    });
    const strict = step("opencode", {
      host_health: { skills_paths_readable: false, strict: true },
    });
    assert.equal(strict.status, "setup-required");
    assert.deepEqual(codes(strict), ["opencode_skills_path_unreadable"]);
    for (const value of [0, -1, false]) {
      const bad = step("opencode", {
        host_health: { custom_provider: true, limit_context: 1000000, limit_output: value },
      });
      assert.deepEqual(codes(bad), ["opencode_invalid_limit_output"], String(value));
      assert.equal(
        ((bad.host_health as Record<string, unknown>).checks as Record<string, unknown>)
          .limit_output_ok,
        false,
      );
    }
    const wrk = worker("opencode", "planning", CATALOG, {
      host_health: { custom_provider: true, strict: true },
    });
    assert.deepEqual([wrk.status, wrk.reason], ["setup-required", "host-health-failed"]);
    assert.equal("selection" in wrk, false);
    assert.deepEqual(codes(wrk), ["opencode_missing_limit_context"]);
  });

  it("test_codex_live_catalog_accepts_a_supported_model_and_effort", () => {
    const healthy = worker("codex", "planning", CATALOG, {
      host_health: { live_models: LIVE, codex_home_matches_host: true },
    });
    assert.equal(healthy.status, "selected");
    assert.equal((healthy.selection as Record<string, unknown>).requested_id, "gpt-6.2-astra");
    assert.equal((healthy.selection as Record<string, unknown>).effort, "ultra");
    assert.deepEqual(healthy.warnings, []);
    assert.deepEqual(healthy.host_health, {
      status: "ready",
      checks: {
        codex_model_in_live_catalog: true,
        codex_effort_supported: true,
        codex_home_matches_host: true,
      },
    });
    assert.equal("remediation" in healthy, false);
    const liveMap = Object.fromEntries(
      LIVE.map((row) => [row.slug, row.supported_reasoning_levels]),
    );
    const asMap = worker("codex", "planning", CATALOG, { host_health: { live_models: liveMap } });
    assert.deepEqual(asMap.warnings, []);
    const explicit = worker("codex", "planning", CATALOG, {
      host_health: { live_models: LIVE, requested_id: "gpt-6.2-sol", effort: "high" },
    });
    assert.deepEqual((explicit.host_health as Record<string, unknown>).checks, {
      codex_model_in_live_catalog: true,
      codex_effort_supported: true,
    });
    const strict = worker("codex", "planning", CATALOG, {
      host_health: { live_models: LIVE, codex_home_matches_host: true, strict: true },
    });
    assert.deepEqual([strict.status, strict.warnings], ["selected", []]);
    const st = step("codex", {
      host_health: { live_models: LIVE, requested_id: "gpt-6.2-astra", effort: "xhigh" },
    });
    assert.deepEqual([st.status, st.warnings], ["ready", []]);
  });

  it("test_codex_illegal_effort_is_intercepted_before_dispatch", () => {
    const blocked = worker("codex", "planning", CATALOG, {
      host_health: { live_models: LOW_ONLY },
    });
    assert.equal(blocked.status, "setup-required");
    assert.equal(blocked.reason, "codex_effort_unsupported");
    assert.equal("selection" in blocked, false);
    assert.deepEqual(codes(blocked), ["codex_effort_unsupported"]);
    assert.deepEqual(blocked.host_health, {
      status: "setup-required",
      checks: { codex_model_in_live_catalog: true, codex_effort_supported: false },
    });
    const firstWarn = (blocked.warnings as Record<string, string>[])[0];
    assert.deepEqual(blocked.remediation, [firstWarn.remediation]);
    assert.ok(firstWarn.message.includes("ultra"));

    const explicit = worker("codex", "planning", CATALOG, {
      host_health: { live_models: LIVE, selected_effort: "max" },
    });
    assert.deepEqual([explicit.reason, codes(explicit)], [
      "codex_effort_unsupported",
      ["codex_effort_unsupported"],
    ]);

    const relayLive = [
      { slug: "Business/gpt-6.2-astra", supported_reasoning_levels: ["low", "medium", "high"] },
    ];
    const retry = worker("codex", "planning", [RELAY, SOL], {
      attempts: [receipt(RELAY, "timeout")],
      host_health: { live_models: relayLive },
    });
    assert.deepEqual([retry.status, retry.reason], ["setup-required", "codex_effort_unsupported"]);
    assert.equal("selection" in retry, false);
    assert.equal(
      (retry.receipt as Record<string, unknown>).requested_id,
      "Business/gpt-6.2-astra",
    );

    const st = step("codex", {
      host_health: { live_models: LOW_ONLY, requested_id: "gpt-6.2-astra", effort: "ultra" },
    });
    assert.deepEqual([st.status, codes(st)], ["ready", ["codex_effort_unsupported"]]);
    assert.equal("remediation" in st, false);
    assert.equal((st.host_health as Record<string, unknown>).status, "warning");

    const strict = step("codex", {
      host_health: {
        live_models: LOW_ONLY,
        requested_id: "gpt-6.2-astra",
        effort: "ultra",
        strict: true,
      },
    });
    assert.equal(strict.status, "setup-required");
    assert.equal((strict.host_health as Record<string, unknown>).status, "setup-required");
    assert.deepEqual(strict.remediation, [
      (strict.warnings as Record<string, string>[])[0].remediation,
    ]);
  });

  it("test_codex_unknown_model_and_home_mismatch", () => {
    const unknown = worker("codex", "planning", CATALOG, {
      host_health: { live_models: SOL_ONLY },
    });
    assert.deepEqual(
      [unknown.status, unknown.reason],
      ["setup-required", "effort-or-model-not-in-live-catalog"],
    );
    assert.equal("selection" in unknown, false);
    assert.deepEqual(codes(unknown), ["codex_model_not_in_live_catalog"]);
    assert.deepEqual(unknown.host_health, {
      status: "setup-required",
      checks: { codex_model_in_live_catalog: false },
    });
    assert.ok((unknown.warnings as Record<string, string>[])[0].message.includes("gpt-6.2-astra"));

    const empty = worker("codex", "planning", CATALOG, { host_health: { live_models: [] } });
    assert.deepEqual(codes(empty), ["codex_model_not_in_live_catalog"]);

    const explicit = worker("codex", "planning", CATALOG, {
      host_health: { live_models: LIVE, selected_model: "gpt-6.2-unknown" },
    });
    assert.equal(explicit.reason, "effort-or-model-not-in-live-catalog");

    const st = step("codex", {
      host_health: { live_models: LIVE, requested_id: "gpt-6.2-unknown" },
    });
    assert.deepEqual([st.status, codes(st)], ["ready", ["codex_model_not_in_live_catalog"]]);

    const strict = step("codex", {
      host_health: { live_models: LIVE, requested_id: "gpt-6.2-unknown", strict: true },
    });
    assert.deepEqual(
      [strict.status, (strict.host_health as Record<string, unknown>).status],
      ["setup-required", "setup-required"],
    );
    assert.equal(
      step("codex", {
        host_health: { live_models: LIVE, requested_id: "gpt-6.2-unknown" },
        strict_host_health: true,
      }).status,
      "setup-required",
    );

    const limited = run(
      {
        host: "codex",
        needs: ["local"],
        observed: { local: false },
        host_health: { live_models: LIVE, requested_id: "gpt-6.2-unknown" },
      },
      settingsPath,
    );
    assert.deepEqual([limited.status, limited.gaps], ["limited", ["local"]]);

    const mismatch = worker("codex", "planning", CATALOG, {
      host_health: { codex_home_matches_host: false },
    });
    assert.equal(mismatch.status, "selected");
    assert.equal((mismatch.selection as Record<string, unknown>).requested_id, "gpt-6.2-astra");
    assert.deepEqual(codes(mismatch), ["codex_home_mismatch"]);
    assert.deepEqual(mismatch.host_health, {
      status: "warning",
      checks: { codex_home_matches_host: false },
    });
    assert.equal("remediation" in mismatch, false);

    const strictMismatch = worker("codex", "planning", CATALOG, {
      host_health: { codex_home_matches_host: false, strict: true },
    });
    assert.deepEqual(
      [strictMismatch.status, strictMismatch.reason],
      ["setup-required", "host-health-failed"],
    );
    assert.equal("selection" in strictMismatch, false);
    assert.deepEqual(strictMismatch.remediation, [
      (strictMismatch.warnings as Record<string, string>[])[0].remediation,
    ]);
    assert.equal(
      worker("codex", "planning", CATALOG, {
        host_health: { codex_home_matches_host: false },
        strict_host_health: true,
      }).reason,
      "host-health-failed",
    );
    assert.deepEqual(
      worker("codex", "planning", CATALOG, { host_health: { codex_home_matches_host: true } })
        .warnings,
      [],
    );
  });

  it("test_claude_model_availability_and_agent_tool", () => {
    const health = { supported_models: ["glm-5.4", "glm-5.3"], agent_tool_ready: true };
    const healthy = worker("claude", "implementation", [GLM], { host_health: health });
    assert.equal(healthy.status, "selected");
    assert.equal((healthy.selection as Record<string, unknown>).requested_id, "glm-5.4");
    assert.deepEqual(healthy.warnings, []);
    assert.deepEqual(healthy.host_health, {
      status: "ready",
      checks: { claude_model_available: true, agent_tool_ready: true },
    });

    const explicit = worker("claude", "implementation", [GLM], {
      host_health: { supported_models: ["glm-5.4"], selected_model: "glm-5.4" },
    });
    assert.deepEqual(explicit.warnings, []);
    assert.deepEqual((explicit.host_health as Record<string, unknown>).checks, {
      claude_model_available: true,
    });

    const unavailable = worker("claude", "implementation", [GLM], {
      host_health: { supported_models: ["some-other-model"], agent_tool_ready: true },
    });
    assert.equal(unavailable.status, "selected");
    assert.deepEqual(codes(unavailable), ["claude_model_unavailable"]);
    assert.deepEqual(unavailable.host_health, {
      status: "warning",
      checks: { claude_model_available: false, agent_tool_ready: true },
    });
    assert.ok(
      (unavailable.warnings as Record<string, string>[])[0].message.includes("glm-5.4"),
    );

    const strict = worker("claude", "implementation", [GLM], {
      host_health: {
        supported_models: ["some-other-model"],
        agent_tool_ready: true,
        strict: true,
      },
    });
    assert.deepEqual([strict.status, strict.reason], ["setup-required", "host-health-failed"]);
    assert.equal("selection" in strict, false);
    assert.deepEqual(strict.remediation, [
      (strict.warnings as Record<string, string>[])[0].remediation,
    ]);

    const tool = worker("claude", "implementation", [GLM], {
      host_health: { supported_models: ["glm-5.4"], agent_tool_ready: false },
    });
    assert.deepEqual([tool.status, codes(tool)], ["selected", ["claude_agent_tool_unavailable"]]);
    assert.deepEqual((tool.host_health as Record<string, unknown>).checks, {
      claude_model_available: true,
      agent_tool_ready: false,
    });

    const both = worker("claude", "implementation", [GLM], {
      host_health: { supported_models: [], agent_tool_ready: false, strict: true },
    });
    assert.deepEqual([both.status, codes(both)], [
      "setup-required",
      ["claude_model_unavailable", "claude_agent_tool_unavailable"],
    ]);

    const st = step("claude", {
      host_health: { agent_tool_ready: false },
      strict_host_health: true,
    });
    assert.deepEqual([st.status, codes(st)], [
      "setup-required",
      ["claude_agent_tool_unavailable"],
    ]);
    assert.deepEqual(
      step("claude", { host_health: { supported_models: ["glm-5.4"] } }).host_health,
      { status: "ready", checks: {} },
    );
  });

  it("test_strict_health_never_masks_attempts_that_already_ran", () => {
    const health = { codex_home_matches_host: false, strict: true };
    const accepted = worker("codex", "planning", [RELAY], {
      attempts: [receipt(RELAY, "accepted", "ultra", "none", "openai/gpt-6.2-astra")],
      host_health: health,
    });
    assert.equal(accepted.status, "accepted");
    assert.deepEqual(codes(accepted), ["codex_home_mismatch"]);
    assert.equal("remediation" in accepted, false);

    const reconcile = worker("codex", "planning", [RELAY], {
      attempts: [receipt(RELAY, "timeout", "ultra", "present")],
      host_health: health,
    });
    assert.equal(reconcile.status, "reconcile");
    assert.deepEqual(codes(reconcile), ["codex_home_mismatch"]);

    const unavailable = worker("codex", "planning", [entry("foo", "native", "native", { independent: false })], {
      host_health: { codex_home_matches_host: false },
    });
    assert.deepEqual([unavailable.status, unavailable.reason], ["unavailable", "no-eligible-model"]);
    assert.equal((unavailable.host_health as Record<string, unknown>).status, "warning");

    const strict = worker("codex", "planning", [entry("foo", "native", "native", { independent: false })], {
      host_health: health,
    });
    assert.deepEqual([strict.status, strict.reason], ["setup-required", "host-health-failed"]);

    const noTool = worker("codex", "planning", CATALOG, { worker_tool: false, host_health: health });
    assert.deepEqual([noTool.status, noTool.reason], ["setup-required", "host-health-failed"]);

    const empty = worker("codex", "planning", [], {
      host_health: { codex_home_matches_host: false },
    });
    assert.deepEqual([empty.status, empty.reason], ["unavailable", "empty-catalog"]);

    const strictEmpty = worker("codex", "planning", [], { host_health: health });
    assert.deepEqual([strictEmpty.status, strictEmpty.reason], ["setup-required", "host-health-failed"]);
    assert.equal((strictEmpty.host_health as Record<string, unknown>).status, "setup-required");

    const noCatalog = worker("codex", "planning", CATALOG, { catalog: null, host_health: health });
    assert.deepEqual([noCatalog.status, noCatalog.reason], ["setup-required", "empty-catalog"]);
    assert.equal("remediation" in noCatalog, false);
  });

  it("test_host_health_projects_only_safe_fields_and_never_leaks_secrets", () => {
    const health = {
      ...SECRETS,
      live_models: LIVE,
      codex_home_matches_host: true,
      custom_provider: false,
    };
    const result = worker("codex", "planning", CATALOG, { host_health: health });
    assert.deepEqual([result.status, result.warnings], ["selected", []]);
    assert.deepEqual(result.host_health, {
      status: "ready",
      checks: {
        codex_model_in_live_catalog: true,
        codex_effort_supported: true,
        codex_home_matches_host: true,
      },
    });
    assertNoSecrets(JSON.stringify(result));

    const warned = step("codex", {
      host_health: { ...SECRETS, live_models: [], requested_id: "gpt-6.2-astra" },
    });
    assert.deepEqual(codes(warned), ["codex_model_not_in_live_catalog"]);
    assertNoSecrets(JSON.stringify(warned));

    assertNoSecrets(
      JSON.stringify(
        evaluate_host_health(
          "opencode",
          { ...SECRETS, custom_provider: true, strict: true },
          { status: "ready", missing: [], gaps: [] },
        ),
      ),
    );

    const checked = cli("check", {
      host: "opencode",
      needs: [],
      host_health: { ...SECRETS, custom_provider: true, limit_context: 1000000 },
    });
    assert.deepEqual([checked.status, checked.warnings], ["ready", []]);
    assertNoSecrets(JSON.stringify(checked));
    assert.equal(fs.existsSync(settingsPath), false);

    const saved = cli("setup", {
      host: "opencode",
      needs: ["local"],
      observed: { local: true },
      host_health: { ...SECRETS, custom_provider: true, limit_context: 1000000 },
    });
    assert.equal(saved.status, "ready");
    const contents = fs.readFileSync(settingsPath, "utf8");
    assert.ok(contents.includes('"key":["opencode","default","capability","local"],"value":true'));
    assert.equal(contents.includes("host_health"), false);
    assert.equal(contents.includes("limit_context"), false);
    assert.equal(contents.includes(SECRET), false);
    assert.equal(contents.includes("private.internal"), false);

    const blocked = cli("check", {
      host: "codex",
      needs: [],
      host_health: {
        ...SECRETS,
        live_models: SOL_ONLY,
        requested_id: "gpt-6.2-astra",
        strict: true,
      },
    });
    assert.deepEqual(
      [blocked.status, (blocked.host_health as Record<string, unknown>).status],
      ["setup-required", "setup-required"],
    );
    assertNoSecrets(JSON.stringify(blocked));
  });

  it("test_secret_like_values_in_identifier_fields_are_rejected_without_leaking", () => {
    const cases: [string, Record<string, unknown>][] = [
      ["codex", { requested_id: PRIVATE }],
      ["codex", { selected_model: PRIVATE }],
      ["codex", { effort: PRIVATE }],
      ["codex", { selected_effort: PRIVATE }],
      ["codex", { live_models: [{ slug: PRIVATE, supported_reasoning_levels: [] }] }],
      ["codex", { live_models: [{ slug: "gpt-6.2-sol", supported_reasoning_levels: [PRIVATE] }] }],
      ["codex", { live_models: { [PRIVATE]: ["low"] } }],
      ["codex", { live_models: PRIVATE }],
      ["claude", { supported_models: [PRIVATE] }],
      ["claude", { supported_models: PRIVATE }],
    ];
    for (const [host, health] of cases) {
      assert.throws(() => run({ host, needs: [], host_health: health }, settingsPath), ValueError);
      assertNoSecrets(
        JSON.stringify(
          cli("setup", { host, needs: ["local"], observed: { local: true }, host_health: health }, 2),
        ),
      );
    }
    assert.equal(fs.existsSync(settingsPath), false);
  });

  it("test_invalid_host_health_shapes_fail_closed", () => {
    for (const health of [null, [], "ok", 1, true]) {
      assert.throws(
        () => run({ host: "codex", needs: [], host_health: health }, settingsPath),
        ValueError,
      );
      assert.deepEqual(
        cli(
          "setup",
          { host: "codex", needs: ["local"], observed: { local: true }, host_health: health },
          2,
        ),
        { status: "invalid-input-or-settings" },
      );
    }
    assert.equal(fs.existsSync(settingsPath), false);
    assert.throws(
      () => evaluate_host_health("codex", null, { status: "ready", missing: [], gaps: [] }),
      ValueError,
    );
    const weird = step("opencode", {
      host_health: {
        custom_provider: "yes",
        limit_context: null,
        limit_output: "32000",
        skills_paths_readable: "true",
        strict: "true",
      },
    });
    assert.deepEqual(weird, {
      status: "ready",
      missing: [],
      gaps: [],
      warnings: [],
      host_health: { status: "ready", checks: {} },
    });
    const other = worker("cursor", "planning", CATALOG, { host_health: { strict: true } });
    assert.deepEqual([other.status, other.warnings, other.host_health], [
      "unavailable",
      [],
      { status: "ready", checks: {} },
    ]);
  });

  it("test_agy_alias_normalizes_to_the_antigravity_host_record", () => {
    assert.equal(normalize_host("agy"), "antigravity");
    assert.equal(normalize_host("antigravity"), "antigravity");
    assert.deepEqual(
      new Set(["codex", "opencode", "claude", "cursor"].map((h) => normalize_host(h))),
      new Set(["codex", "opencode", "claude", "cursor"]),
    );
    assert.deepEqual([normalize_host(null), normalize_host("")], [null, ""]);
    assert.ok(HOSTS.has("antigravity"));
    assert.equal(
      profile_path("agy", tempDir),
      path.join(tempDir, ".agents", "shipwright-models.md"),
    );
    assert.equal(profile_path("antigravity", tempDir), profile_path("opencode", tempDir));
    for (const host of ["agy", "antigravity"]) {
      for (const result of [worker(host), worker(host, "speech")]) {
        const allowed = new Set(["status", "selection", "reason"]);
        for (const k of Object.keys(result)) {
          assert.ok(allowed.has(k), `unexpected key ${k}`);
        }
        for (const key of ["warnings", "host_health", "remediation"]) {
          assert.equal(key in result, false);
        }
      }
      const legacy = { status: "setup-required", missing: ["local"], gaps: [] };
      assert.deepEqual(run({ host, needs: ["local"] }, settingsPath), legacy);
      assert.deepEqual(cli("check", { host, needs: ["local"] }), legacy);
    }
    for (const host of ["antigrav", "AGY", "Antigravity", " "]) {
      assert.throws(() => run({ host, needs: [] }, settingsPath), ValueError);
    }
    assert.deepEqual(cli("check", { host: "antigrav", needs: [] }, 2), {
      status: "invalid-input-or-settings",
    });
  });

  it("test_antigravity_opencode_cli_and_worker_agent_checks", () => {
    const ready = step("antigravity", { host_health: { opencode_cli_ready: true } });
    assert.deepEqual(ready, {
      status: "ready",
      missing: [],
      gaps: [],
      warnings: [],
      host_health: { status: "ready", checks: { opencode_cli_ready: true } },
    });
    const missing = step("agy", { host_health: { opencode_cli_ready: false } });
    assert.deepEqual(codes(missing), ["antigravity_opencode_cli_unavailable"]);
    assert.equal(missing.status, "ready");
    assert.deepEqual(missing.host_health, {
      status: "warning",
      checks: { opencode_cli_ready: false },
    });
    const firstWarn = (missing.warnings as Record<string, string>[])[0];
    assert.deepEqual(new Set(Object.keys(firstWarn)), new Set(["code", "message", "remediation"]));
    assert.equal("remediation" in missing, false);
    assert.ok(firstWarn.remediation.includes("opencode --version"));

    const strict = step("antigravity", {
      host_health: { opencode_cli_ready: false, strict: true },
    });
    assert.deepEqual(
      [strict.status, (strict.host_health as Record<string, unknown>).status],
      ["setup-required", "setup-required"],
    );
    assert.deepEqual(strict.remediation, [
      (strict.warnings as Record<string, string>[])[0].remediation,
    ]);
    assert.deepEqual([strict.missing, strict.gaps], [[], []]);
    assert.equal(
      step("agy", { host_health: { opencode_cli_ready: false }, strict_host_health: true }).status,
      "setup-required",
    );

    const expected = step("antigravity", { host_health: { worker_agent: "opencode" } });
    assert.deepEqual(expected.warnings, []);
    assert.deepEqual(expected.host_health, {
      status: "ready",
      checks: { opencode_worker_configured: true },
    });

    const other = step("agy", { host_health: { worker_agent: "claude" } });
    assert.deepEqual(codes(other), ["antigravity_unexpected_worker_agent"]);
    assert.ok((other.warnings as Record<string, string>[])[0].message.includes("claude"));
    assert.deepEqual(other.host_health, {
      status: "warning",
      checks: { opencode_worker_configured: false },
    });
    assert.equal(other.status, "ready");

    const both = step("antigravity", {
      host_health: { opencode_cli_ready: false, worker_agent: "claude", strict: true },
    });
    assert.deepEqual(codes(both), [
      "antigravity_opencode_cli_unavailable",
      "antigravity_unexpected_worker_agent",
    ]);
    assert.equal(both.status, "setup-required");
    assert.deepEqual(step("antigravity", { host_health: {} }).host_health, {
      status: "ready",
      checks: {},
    });
    const relaxed = step("antigravity", {
      host_health: { opencode_cli_ready: false, strict: false },
      strict_host_health: false,
    });
    assert.equal(relaxed.status, "ready");
  });

  it("test_antigravity_reuses_opencode_compaction_and_skills_checks", () => {
    const missing = step("antigravity", {
      host_health: { opencode_cli_ready: true, custom_provider: true },
    });
    assert.deepEqual(codes(missing), ["opencode_missing_limit_context"]);
    assert.deepEqual(missing.host_health, {
      status: "warning",
      checks: { opencode_cli_ready: true, limit_context_ok: false },
    });
    for (const value of [0, -5, true, "1000000", Number.NaN, null]) {
      const result = step("agy", {
        host_health: { custom_provider: true, limit_context: value },
      });
      assert.deepEqual(codes(result), ["opencode_missing_limit_context"], String(value));
    }
    const healthy = step("antigravity", {
      host_health: {
        opencode_cli_ready: true,
        worker_agent: "opencode",
        custom_provider: true,
        limit_context: 1000000,
        limit_output: 32000,
        skills_paths_readable: true,
      },
    });
    assert.deepEqual([healthy.status, healthy.warnings], ["ready", []]);
    assert.deepEqual(healthy.host_health, {
      status: "ready",
      checks: {
        opencode_cli_ready: true,
        opencode_worker_configured: true,
        limit_context_ok: true,
        limit_output_ok: true,
        skills_paths_readable: true,
      },
    });
    assert.equal("remediation" in healthy, false);

    const badOutput = step("antigravity", {
      host_health: { custom_provider: true, limit_context: 1000000, limit_output: 0 },
    });
    assert.deepEqual(codes(badOutput), ["opencode_invalid_limit_output"]);
    assert.equal(
      ((badOutput.host_health as Record<string, unknown>).checks as Record<string, unknown>)
        .limit_output_ok,
      false,
    );

    const unreadable = step("agy", { host_health: { skills_paths_readable: false } });
    assert.deepEqual(codes(unreadable), ["opencode_skills_path_unreadable"]);
    assert.equal(unreadable.status, "ready");

    const builtIn = step("antigravity", {
      host_health: { custom_provider: false, opencode_cli_ready: true },
    });
    assert.deepEqual(builtIn.host_health, {
      status: "ready",
      checks: { opencode_cli_ready: true },
    });

    const strict = step("antigravity", {
      host_health: { custom_provider: true, strict: true },
    });
    assert.deepEqual([strict.status, codes(strict)], [
      "setup-required",
      ["opencode_missing_limit_context"],
    ]);

    const direct: Record<string, unknown> = { status: "ready", missing: [], gaps: [] };
    evaluate_host_health(
      "antigravity",
      { custom_provider: true, limit_context: 1000000 },
      direct,
    );
    assert.deepEqual(direct, {
      status: "ready",
      missing: [],
      gaps: [],
      warnings: [],
      host_health: { status: "ready", checks: { limit_context_ok: true } },
    });
  });

  it("test_antigravity_worker_health_blocks_only_under_strict", () => {
    const wrk = worker("antigravity", "implementation", [GLM], {
      host_health: { opencode_cli_ready: false },
    });
    assert.equal(wrk.status, "selected");
    assert.equal((wrk.selection as Record<string, unknown>).requested_id, "glm-5.4");
    assert.deepEqual(codes(wrk), ["antigravity_opencode_cli_unavailable"]);
    assert.equal((wrk.host_health as Record<string, unknown>).status, "warning");

    const strict = worker("agy", "implementation", [GLM], {
      host_health: { opencode_cli_ready: false, strict: true },
    });
    assert.deepEqual([strict.status, strict.reason], ["setup-required", "host-health-failed"]);
    assert.equal("selection" in strict, false);
    assert.deepEqual(strict.remediation, [
      (strict.warnings as Record<string, string>[])[0].remediation,
    ]);
    assert.equal(
      worker("antigravity", "implementation", [GLM], {
        host_health: { worker_agent: "claude" },
        strict_host_health: true,
      }).reason,
      "host-health-failed",
    );

    const compact = worker("agy", "implementation", [GLM], {
      host_health: { opencode_cli_ready: true, custom_provider: true, strict: true },
    });
    assert.deepEqual([compact.status, compact.reason], ["setup-required", "host-health-failed"]);
    assert.deepEqual(codes(compact), ["opencode_missing_limit_context"]);

    const accepted = worker("antigravity", "implementation", [GLM], {
      attempts: [
        {
          catalog_id: "glm-5.4",
          requested_id: "glm-5.4",
          connection: "glm",
          effort: "medium",
          status: "accepted",
          side_effects: "none",
          effective_id: "glm-5.4",
        },
      ],
      host_health: { opencode_cli_ready: false, strict: true },
    });
    assert.equal(accepted.status, "accepted");
    assert.deepEqual(codes(accepted), ["antigravity_opencode_cli_unavailable"]);
    assert.equal("remediation" in accepted, false);
  });

  it("test_antigravity_health_projects_only_safe_fields_and_never_leaks_secrets", () => {
    const health = {
      ...SECRETS,
      opencode_cli_ready: true,
      worker_agent: "opencode",
      custom_provider: true,
      limit_context: 1000000,
    };
    const result = worker("antigravity", "planning", CATALOG, { host_health: health });
    assert.deepEqual([result.status, result.warnings], ["selected", []]);
    assert.deepEqual(result.host_health, {
      status: "ready",
      checks: {
        opencode_cli_ready: true,
        opencode_worker_configured: true,
        limit_context_ok: true,
      },
    });
    assertNoSecrets(JSON.stringify(result));

    const warned = cli("check", {
      host: "agy",
      needs: [],
      host_health: { ...SECRETS, opencode_cli_ready: false },
    });
    assert.deepEqual(codes(warned), ["antigravity_opencode_cli_unavailable"]);
    assertNoSecrets(JSON.stringify(warned));
    assertNoSecrets(
      JSON.stringify(
        evaluate_host_health(
          "antigravity",
          { ...SECRETS, opencode_cli_ready: false, custom_provider: true, strict: true },
          { status: "ready", missing: [], gaps: [] },
        ),
      ),
    );

    for (const bad of [PRIVATE, "", "--opencode", 42, true, ["opencode"], { name: "opencode" }]) {
      assert.throws(
        () => run({ host: "agy", needs: [], host_health: { worker_agent: bad } }, settingsPath),
        ValueError,
      );
      assertNoSecrets(
        JSON.stringify(
          cli(
            "setup",
            {
              host: "agy",
              needs: ["local"],
              observed: { local: true },
              host_health: { worker_agent: bad },
            },
            2,
          ),
        ),
      );
    }
    assert.equal(fs.existsSync(settingsPath), false);

    const saved = cli("setup", {
      host: "agy",
      needs: ["local"],
      observed: { local: true },
      host_health: {
        ...SECRETS,
        opencode_cli_ready: true,
        worker_agent: "opencode",
        limit_context: 1000000,
      },
    });
    assert.equal(saved.status, "ready");
    const contents = fs.readFileSync(settingsPath, "utf8");
    assert.ok(contents.includes('"key":["antigravity","default","capability","local"],"value":true'));
    assert.equal(contents.includes('"key":["agy"'), false);
    for (const text of [
      "host_health",
      "limit_context",
      "worker_agent",
      "opencode_cli_ready",
      SECRET,
      "private.internal",
    ]) {
      assert.equal(contents.includes(text), false);
    }
    assert.deepEqual(cli("check", { host: "antigravity", needs: ["local"] }), {
      status: "ready",
      missing: [],
      gaps: [],
    });
    assert.deepEqual(cli("check", { host: "agy", needs: ["local"] }), {
      status: "ready",
      missing: [],
      gaps: [],
    });
  });

  it("test_dispatch_policy_project_override_and_ask_human_gate", () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      "# global settings\n" +
        "worker-orchestrator: native\n" +
        "worker-agent: codex\n" +
        "fallback-policy: auto\n" +
        "implementation: gpt-6.2-sol\n",
      "utf8",
    );
    const project = path.join(tempDir, "repo", ".agents", "shipwright-models.md");
    fs.mkdirSync(path.dirname(project), { recursive: true });
    fs.writeFileSync(
      project,
      "# project override\n" +
        "worker-orchestrator: orca\n" +
        "worker-agent: opencode\n" +
        "fallback-policy: ask-human\n" +
        "implementation: glm-5.4\n",
      "utf8",
    );
    const sol = entry("gpt-6.2-sol", "native");
    const req = {
      host: "antigravity",
      role: "implementation",
      role_line: "implementation",
      worker_tool: true,
      catalog: { status: "ok", entries: [sol, GLM] },
    };
    const selected = run(req, settingsPath, false, project);
    assert.equal(selected.status, "selected");
    assert.deepEqual(selected.dispatch_policy, {
      worker_orchestrator: "orca",
      worker_agent: "opencode",
      fallback_policy: "ask-human",
    });

    for (const failure of ["rate-limited", "timeout", "unauthorized", "model-unavailable"]) {
      const stopped = run(
        {
          ...req,
          attempts: [
            {
              catalog_id: "gpt-6.2-sol",
              requested_id: "gpt-6.2-sol",
              connection: "native",
              effort: "medium",
              status: failure,
              side_effects: "none",
              effective_id: null,
            },
          ],
        },
        settingsPath,
        false,
        project,
      );
      assert.equal(stopped.status, "human-decision-required", failure);
      assert.equal(stopped.fallback_policy, "ask-human", failure);
      assert.equal(stopped.reason, failure);
      assert.ok((stopped.next_candidates as unknown[]).length > 0, failure);
    }

    const reconcile = run(
      {
        ...req,
        attempts: [
          {
            catalog_id: "gpt-6.2-sol",
            requested_id: "gpt-6.2-sol",
            connection: "native",
            effort: "medium",
            status: "timeout",
            side_effects: "unknown",
            effective_id: null,
          },
        ],
      },
      settingsPath,
      false,
      project,
    );
    assert.equal(reconcile.status, "reconcile");

    const accepted = run(
      {
        ...req,
        attempts: [
          {
            catalog_id: "gpt-6.2-sol",
            requested_id: "gpt-6.2-sol",
            connection: "native",
            effort: "medium",
            status: "accepted",
            side_effects: "none",
            effective_id: "gpt-6.2-sol",
          },
        ],
      },
      settingsPath,
      false,
      project,
    );
    assert.equal(accepted.status, "accepted");

    const retried = run(
      {
        ...req,
        attempts: [
          {
            catalog_id: "gpt-6.2-sol",
            requested_id: "gpt-6.2-sol",
            connection: "native",
            effort: "medium",
            status: "rate-limited",
            side_effects: "none",
            effective_id: null,
          },
        ],
      },
      settingsPath,
    );
    assert.equal(retried.status, "retry");
    assert.equal(
      (retried.dispatch_policy as Record<string, unknown>).fallback_policy,
      "auto",
    );
  });

  it("test_dispatch_policy_cli_project_settings_and_invalid_values", () => {
    const project = path.join(tempDir, "proj", ".agents", "shipwright-models.md");
    fs.mkdirSync(path.dirname(project), { recursive: true });
    fs.writeFileSync(project, "worker-agent: opencode\nfallback-policy: ask-human\n", "utf8");
    const data = cli("check", { host: "codex", needs: ["local"] }, 0, [
      "--project-settings",
      project,
    ]);
    assert.deepEqual(data.dispatch_policy, {
      worker_agent: "opencode",
      fallback_policy: "ask-human",
    });

    for (const badLine of ["fallback-policy: silently-downgrade\n", `worker-agent: ${PRIVATE}\n`]) {
      fs.writeFileSync(project, badLine, "utf8");
      const badProc = spawnSync(
        process.execPath,
        [HELPER, "check", "--settings", settingsPath, "--project-settings", project],
        {
          input: JSON.stringify({ host: "codex", needs: ["local"] }),
          encoding: "utf8",
          windowsHide: true,
        },
      );
      assert.equal(badProc.status, 2);
      assert.equal(badProc.stdout.includes("private.internal"), false);
    }
  });

  it("test_host_scoped_policy_explicit_model_priority_and_future_versions", () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      "fallback-policy: ask-human\n" +
        "antigravity.worker-orchestrator: orca\n" +
        "antigravity.worker-agent: opencode\n" +
        "antigravity.implementation: custom/glm-5.4\n" +
        "codex.worker-orchestrator: native\n" +
        "codex.worker-agent: codex\n",
      "utf8",
    );
    const sol62 = entry("gpt-6.2-sol", "native");
    const sol63 = entry("gpt-6.3-sol", "native");
    const astra62 = entry("gpt-6.2-astra", "native");
    const astra63 = entry("gpt-6.3-astra", "native");
    const customGlm = entry("glm-5.4", "custom", "native", {
      catalog_id: "custom/glm-5.4",
      requested_id: "custom/glm-5.4",
    });

    const agyRes = run(
      {
        host: "agy",
        role: "implementation",
        role_line: "implementation",
        worker_tool: true,
        catalog: { status: "ok", entries: [sol62, sol63, customGlm] },
      },
      settingsPath,
    );
    assert.equal(agyRes.status, "selected");
    assert.equal((agyRes.selection as Record<string, unknown>).catalog_id, "custom/glm-5.4");
    assert.deepEqual(agyRes.dispatch_policy, {
      fallback_policy: "ask-human",
      worker_orchestrator: "orca",
      worker_agent: "opencode",
    });

    const codexImpl = run(
      {
        host: "codex",
        role: "implementation",
        role_line: "implementation",
        worker_tool: true,
        catalog: { status: "ok", entries: [sol62, sol63, customGlm] },
      },
      settingsPath,
    );
    assert.equal(codexImpl.status, "selected");
    assert.equal((codexImpl.selection as Record<string, unknown>).catalog_id, "gpt-6.3-sol");
    assert.deepEqual(codexImpl.dispatch_policy, {
      fallback_policy: "ask-human",
      worker_orchestrator: "native",
      worker_agent: "codex",
    });

    const codexPlan = run(
      {
        host: "codex",
        role: "planning",
        worker_tool: true,
        catalog: { status: "ok", entries: [astra62, astra63, sol63] },
      },
      settingsPath,
    );
    assert.equal(codexPlan.status, "selected");
    assert.equal((codexPlan.selection as Record<string, unknown>).catalog_id, "gpt-6.3-astra");
  });

  it("test_q1_model_capability_priority_and_opencode_tie_breaker", () => {
    const opencodeGlm = entry("glm-5.4", "custom", "native", { agent: "opencode" });
    const codexAstra = entry("gpt-6.2-astra", "native", "native", { agent: "codex" });
    const res = worker("codex", "planning", [opencodeGlm, codexAstra]);
    assert.equal(res.status, "selected");
    const sel = res.selection as Record<string, unknown>;
    assert.deepEqual([sel.expected_model, sel.agent], ["gpt-6.2-astra", "codex"]);

    const opencodeSol = entry("gpt-6.2-sol", "relay", "native", { agent: "opencode" });
    const codexSol = entry("gpt-6.2-sol", "native", "native", { agent: "codex" });
    const tie = worker("codex", "implementation", [codexSol, opencodeSol], {
      planning_model: "gpt-6.2-astra",
    });
    assert.equal(tie.status, "selected");
    const tieSel = tie.selection as Record<string, unknown>;
    assert.deepEqual([tieSel.expected_model, tieSel.agent], ["gpt-6.2-sol", "opencode"]);

    const fallback = worker("antigravity", "implementation", [codexSol], {
      planning_model: "gemini-3-neon",
    });
    const fbSel = fallback.selection as Record<string, unknown>;
    assert.deepEqual([fbSel.expected_model, fbSel.agent], ["gpt-6.2-sol", "codex"]);
  });

  it("test_q2_q3_role_ranking_and_planning_not_equal_implementation", () => {
    const opus = entry("claude-opus-4.6", "anthropic");
    const neon = entry("gemini-3-neon", "google");
    const gpro = entry("gemini-2.5-pro", "google");
    const astra = entry("gpt-6.3-astra", "openai");
    const sol = entry("gpt-6.3-sol", "openai");
    const glm = entry("glm-5.4", "glm");
    const ds = entry("deepseek-flash", "ds");
    const other = entry("qwen-3-coder", "other");

    assert.equal(
      (worker("codex", "planning", [other, ds, glm, astra, gpro, neon, opus]).selection as Record<string, unknown>)
        .expected_model,
      "claude-opus-4.6",
    );
    assert.equal(
      (worker("codex", "planning", [other, ds, glm, astra, gpro, neon]).selection as Record<string, unknown>)
        .expected_model,
      "gemini-3-neon",
    );
    assert.equal(
      (worker("codex", "planning", [other, ds, glm, astra, gpro]).selection as Record<string, unknown>)
        .expected_model,
      "gemini-2.5-pro",
    );
    assert.equal(
      (worker("codex", "planning", [other, ds, glm, astra]).selection as Record<string, unknown>)
        .expected_model,
      "gpt-6.3-astra",
    );
    assert.equal(
      (worker("codex", "planning", [other, ds, glm]).selection as Record<string, unknown>)
        .expected_model,
      "glm-5.4",
    );
    assert.equal(
      (worker("codex", "planning", [other, ds]).selection as Record<string, unknown>)
        .expected_model,
      "deepseek-flash",
    );
    assert.equal(
      (worker("codex", "planning", [other]).selection as Record<string, unknown>).expected_model,
      "qwen-3-coder",
    );

    const implWithOpus = worker("codex", "implementation", [opus, neon, astra, sol, glm]);
    assert.equal(
      (implWithOpus.selection as Record<string, unknown>).expected_model,
      "gpt-6.3-astra",
    );
    assert.equal("gaps" in implWithOpus, false);

    const implNeonPlan = worker("antigravity", "implementation", [astra, sol, glm], {
      planning_model: "gemini-3-neon",
    });
    assert.equal(
      (implNeonPlan.selection as Record<string, unknown>).expected_model,
      "gpt-6.3-astra",
    );

    const implAstraPlan = worker("codex", "implementation", [astra, sol, glm], {
      planning_model: "gpt-6.3-astra",
    });
    assert.equal(
      (implAstraPlan.selection as Record<string, unknown>).expected_model,
      "gpt-6.3-sol",
    );

    const implInferred = worker("codex", "implementation", [astra, sol, glm]);
    assert.equal(
      (implInferred.selection as Record<string, unknown>).expected_model,
      "gpt-6.3-sol",
    );

    assert.equal(
      (worker("codex", "implementation", [opus, neon, ds, glm]).selection as Record<string, unknown>)
        .expected_model,
      "glm-5.4",
    );
    assert.equal(
      (worker("codex", "implementation", [opus, neon, other, ds]).selection as Record<string, unknown>)
        .expected_model,
      "deepseek-flash",
    );
    assert.equal(
      (worker("codex", "implementation", [opus, neon, other]).selection as Record<string, unknown>)
        .expected_model,
      "qwen-3-coder",
    );
  });

  it("test_q4_single_brand_two_tier_and_single_model_environment", () => {
    const opus = entry("claude-opus-4.6");
    const sonnet = entry("claude-sonnet-4.6");
    const haiku = entry("claude-haiku-4.5");
    const claudeImpl = worker("claude", "implementation", [opus, sonnet, haiku]);
    assert.equal(
      (claudeImpl.selection as Record<string, unknown>).expected_model,
      "claude-sonnet-4.6",
    );
    assert.equal("gaps" in claudeImpl, false);
    const claudeHaiku = worker("claude", "implementation", [opus, haiku]);
    assert.equal(
      (claudeHaiku.selection as Record<string, unknown>).expected_model,
      "claude-haiku-4.5",
    );

    const neon = entry("gemini-3-neon");
    const gflash = entry("gemini-3-flash");
    const glite = entry("gemini-2.5-flash-lite");
    assert.equal(
      (worker("antigravity", "implementation", [neon, gflash, glite]).selection as Record<string, unknown>)
        .expected_model,
      "gemini-3-flash",
    );
    assert.equal(
      (worker("antigravity", "implementation", [neon, glite]).selection as Record<string, unknown>)
        .expected_model,
      "gemini-2.5-flash-lite",
    );

    const glm54 = entry("glm-5.4");
    const glm54f = entry("glm-5.4-flash");
    const glm53 = entry("glm-5.3");
    assert.equal(
      (
        worker("opencode", "implementation", [glm54, glm54f], { planning_model: "glm-5.4" })
          .selection as Record<string, unknown>
      ).expected_model,
      "glm-5.4-flash",
    );
    assert.equal(
      (
        worker("opencode", "implementation", [glm54, glm53], { planning_model: "glm-5.4" })
          .selection as Record<string, unknown>
      ).expected_model,
      "glm-5.3",
    );

    const sole = worker("claude", "implementation", [opus]);
    assert.equal(sole.status, "selected");
    assert.equal((sole.selection as Record<string, unknown>).expected_model, "claude-opus-4.6");
    assert.deepEqual(sole.gaps, ["single-model-environment"]);

    const soleAstra = worker("codex", "implementation", [ASTRA], {
      planning_model: "gpt-6.2-astra",
    });
    assert.equal(soleAstra.status, "selected");
    assert.equal((soleAstra.selection as Record<string, unknown>).expected_model, "gpt-6.2-astra");
    assert.deepEqual(soleAstra.gaps, ["single-model-environment"]);
  });

  it("test_q5_dynamic_model_aware_effort_mapping", () => {
    const astra5 = entry("gpt-6.3-astra", "native", "native", {
      efforts: ["low", "medium", "high", "xhigh", "persistent"],
    });
    const sol4 = entry("gpt-6.3-sol", "native", "native", {
      efforts: ["low", "medium", "high", "xhigh"],
    });
    const glm3 = entry("glm-5.4", "native", "native", {
      efforts: ["low", "medium", "high"],
    });
    const noEffort = entry("deepseek-flash", "native", "native", { efforts: [] });
    const oneEffort = entry("glm-5.3", "native", "native", { efforts: ["high"] });

    assert.equal(
      (worker("codex", "planning", [astra5]).selection as Record<string, unknown>).effort,
      "persistent",
    );
    assert.equal(
      (
        worker("codex", "implementation", [astra5], { planning_model: "claude-opus-4.6" })
          .selection as Record<string, unknown>
      ).effort,
      "xhigh",
    );
    assert.equal(
      (worker("codex", "implementation", [astra5, sol4]).selection as Record<string, unknown>)
        .effort,
      "high",
    );
    assert.equal(
      (
        worker("opencode", "implementation", [glm3], { planning_model: "gemini-3-neon" })
          .selection as Record<string, unknown>
      ).effort,
      "medium",
    );
    assert.equal(
      (
        worker("opencode", "implementation", [oneEffort], { planning_model: "gemini-3-neon" })
          .selection as Record<string, unknown>
      ).effort,
      "high",
    );
    assert.equal(
      (
        worker("opencode", "implementation", [noEffort], { planning_model: "gemini-3-neon" })
          .selection as Record<string, unknown>
      ).effort,
      null,
    );

    assert.equal(
      (
        worker("codex", "planning", [astra5], { session_effort: "xhigh" })
          .selection as Record<string, unknown>
      ).effort,
      "xhigh",
    );
    assert.equal(
      (
        worker("codex", "implementation", [astra5, sol4], { session_effort: "xhigh" })
          .selection as Record<string, unknown>
      ).effort,
      "xhigh",
    );
    assert.equal(
      (
        worker("opencode", "implementation", [glm3], {
          planning_model: "gemini-3-neon",
          session_effort: "xhigh",
        }).selection as Record<string, unknown>
      ).effort,
      "high",
    );
    const highOnly = entry("glm-5.4", "native", "native", { efforts: ["high", "xhigh"] });
    assert.equal(
      (
        worker("opencode", "implementation", [highOnly], {
          planning_model: "gemini-3-neon",
          session_effort: "low",
        }).selection as Record<string, unknown>
      ).effort,
      "high",
    );
  });

  it("test_q6_no_hardcoded_vendor_exclusions_and_declarative_exclude_models", () => {
    const grok = entry("grok-4");
    assert.equal(
      (worker("codex", "planning", [grok]).selection as Record<string, unknown>).expected_model,
      "grok-4",
    );
    assert.equal(
      (
        worker("codex", "implementation", [grok], { planning_model: "gemini-3-neon" })
          .selection as Record<string, unknown>
      ).expected_model,
      "grok-4",
    );

    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, "exclude-models: grok, claude-opus\n", "utf8");
    const opus = entry("claude-opus-4.6");
    const res = worker("codex", "planning", [opus, grok, GLM]);
    assert.equal((res.selection as Record<string, unknown>).expected_model, "glm-5.4");
    assert.deepEqual(
      (res.dispatch_policy as Record<string, unknown>).exclude_models,
      ["grok", "claude-opus"],
    );

    fs.writeFileSync(settingsPath, `exclude-models: ${PRIVATE}\n`, "utf8");
    assert.throws(() => worker("codex", "planning", [GLM]), ValueError);
  });

  it("test_orca_seats_declarative_policy_parsing_and_validation", () => {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      "fallback-policy: ask-human\n" +
        "orca-seats: codex gpt-6.3-astra xhigh, antigravity, opencode\n",
      "utf8",
    );
    const res = worker("claude", "planning", [ASTRA]);
    assert.deepEqual(res.dispatch_policy, {
      fallback_policy: "ask-human",
      orca_seats: ["codex gpt-6.3-astra xhigh", "antigravity", "opencode"],
    });

    fs.writeFileSync(settingsPath, "orca seats: codex, antigravity\n", "utf8");
    assert.deepEqual(
      (worker("claude", "planning", [ASTRA]).dispatch_policy as Record<string, unknown>).orca_seats,
      ["codex", "antigravity"],
    );
    for (const bad of [
      "orca-seats: --bad-flag\n",
      "orca-seats: a b c d\n",
      `orca-seats: ${PRIVATE}\n`,
    ]) {
      fs.writeFileSync(settingsPath, bad, "utf8");
      assert.throws(() => worker("claude", "planning", [ASTRA]), ValueError, bad);
    }
  });

  it("test_worker_agent_order_model_first_cross_cli_and_ask_human", () => {
    const opencodeAstra = entry("gpt-6.3-astra", "oc-conn", "native", { agent: "opencode" });
    const codexAstra = entry("gpt-6.3-astra", "cx-conn", "native", { agent: "codex" });
    const claudeAstra = entry("gpt-6.3-astra", "cl-conn", "native", { agent: "claude" });
    const nativeAstra = entry("gpt-6.3-astra", "nat-conn", "native", { agent: "native" });
    const opencodeSol = entry("gpt-6.3-sol", "oc-conn", "native", { agent: "opencode" });
    const codexSol = entry("gpt-6.3-sol", "cx-conn", "native", { agent: "codex" });
    const claudeSol = entry("gpt-6.3-sol", "cl-conn", "native", { agent: "claude" });

    // 1. Default order picks opencode over codex/claude/native for the same top model tier.
    const defaultTie = worker(
      "antigravity",
      "implementation",
      [nativeAstra, claudeAstra, codexAstra, opencodeAstra],
      { planning_model: "gemini-3-neon" },
    );
    assert.equal(defaultTie.status, "selected");
    assert.deepEqual(
      [
        (defaultTie.selection as Record<string, unknown>).expected_model,
        (defaultTie.selection as Record<string, unknown>).agent,
      ],
      ["gpt-6.3-astra", "opencode"],
    );

    // 2. Model-first: when opencode lacks tier 1 (astra) and codex has it, codex wins over opencode's tier 2 (sol).
    const modelFirst = worker("antigravity", "implementation", [opencodeSol, codexAstra, claudeAstra], {
      planning_model: "gemini-3-neon",
    });
    assert.equal(modelFirst.status, "selected");
    assert.deepEqual(
      [
        (modelFirst.selection as Record<string, unknown>).expected_model,
        (modelFirst.selection as Record<string, unknown>).agent,
      ],
      ["gpt-6.3-astra", "codex"],
    );

    // 3. When no CLI has tier 1, resolver steps down to tier 2 and checks opencode first again.
    const stepDown = worker("antigravity", "implementation", [claudeSol, codexSol, opencodeSol], {
      planning_model: "gemini-3-neon",
    });
    assert.equal(stepDown.status, "selected");
    assert.deepEqual(
      [
        (stepDown.selection as Record<string, unknown>).expected_model,
        (stepDown.selection as Record<string, unknown>).agent,
      ],
      ["gpt-6.3-sol", "opencode"],
    );

    // 4. Custom worker-agent-order via Markdown settings (and host-scoped override) overrides default tie-breaking.
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(
      settingsPath,
      "worker-agent-order: codex, opencode, claude, native\n" +
        "antigravity.worker-agent-order: claude, codex, opencode\n",
      "utf8",
    );
    const customGlobal = worker(
      "codex",
      "implementation",
      [opencodeAstra, codexAstra, claudeAstra],
      { planning_model: "gemini-3-neon" },
    );
    assert.equal((customGlobal.selection as Record<string, unknown>).agent, "codex");
    assert.deepEqual(
      (customGlobal.dispatch_policy as Record<string, unknown>).worker_agent_order,
      ["codex", "opencode", "claude", "native"],
    );

    const customScoped = worker(
      "agy",
      "implementation",
      [opencodeAstra, codexAstra, claudeAstra],
      { planning_model: "gemini-3-neon" },
    );
    assert.equal((customScoped.selection as Record<string, unknown>).agent, "claude");
    assert.deepEqual(
      (customScoped.dispatch_policy as Record<string, unknown>).worker_agent_order,
      ["claude", "codex", "opencode"],
    );

    // 5. JSON request worker_agent_order overrides Markdown settings.
    const jsonOverride = worker(
      "agy",
      "implementation",
      [opencodeAstra, codexAstra, claudeAstra],
      {
        planning_model: "gemini-3-neon",
        worker_agent_order: ["codex", "opencode"],
      },
    );
    assert.equal((jsonOverride.selection as Record<string, unknown>).agent, "codex");
    assert.deepEqual(
      (jsonOverride.dispatch_policy as Record<string, unknown>).worker_agent_order,
      ["codex", "opencode"],
    );

    // 6. Legacy worker-agent without worker-agent-order places legacy agent first.
    fs.writeFileSync(settingsPath, "worker-agent: codex\n", "utf8");
    const legacyFirst = worker(
      "antigravity",
      "implementation",
      [opencodeAstra, codexAstra, claudeAstra],
      { planning_model: "gemini-3-neon" },
    );
    assert.equal((legacyFirst.selection as Record<string, unknown>).agent, "codex");

    // 7. Mid-run failure under fallback-policy: ask-human stops and returns ordered next_candidates.
    fs.writeFileSync(
      settingsPath,
      "worker-agent-order: opencode, codex, claude, native\nfallback-policy: ask-human\n",
      "utf8",
    );
    const failedMidRun = worker(
      "antigravity",
      "implementation",
      [opencodeAstra, codexAstra, opencodeSol],
      {
        planning_model: "gemini-3-neon",
        attempts: [
          {
            catalog_id: "gpt-6.3-astra",
            requested_id: "gpt-6.3-astra",
            connection: "oc-conn",
            effort: "high",
            status: "rate-limited",
            side_effects: "none",
            effective_id: null,
          },
        ],
      },
    );
    assert.equal(failedMidRun.status, "human-decision-required");
    assert.equal(failedMidRun.fallback_policy, "ask-human");
    assert.equal(failedMidRun.reason, "rate-limited");
    const nextCandidates = failedMidRun.next_candidates as Record<string, unknown>[];
    assert.ok(nextCandidates.length >= 2);
    assert.deepEqual(
      [nextCandidates[0].expected_model, nextCandidates[0].agent],
      ["gpt-6.3-astra", "codex"],
    );

    // 8. Invalid worker-agent-order values fail closed.
    fs.writeFileSync(settingsPath, `worker-agent-order: ${PRIVATE}\n`, "utf8");
    assert.throws(() => worker("codex", "planning", [ASTRA]), ValueError);
    assert.throws(
      () => worker("codex", "planning", [ASTRA], { worker_agent_order: [] }),
      ValueError,
    );
  });
});
