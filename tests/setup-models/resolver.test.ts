import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { profile_path, run } from "../../skills/shipwright-setup/resolve_models.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const HELPER = path.join(ROOT, "skills", "shipwright-setup", "resolve_models.ts");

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
const RELAY = entry("gpt-6.2-astra", "relay", "trusted-relay", {
  catalog_id: "Business/gpt-6.2-astra",
  requested_id: "Business/gpt-6.2-astra",
  effective_ids: ["openai/gpt-6.2-astra"],
  credential_ref: "env:FIXTURE_TOKEN",
  secret: "this-must-not-be-stored",
});
const GLM = entry("glm-5.4", "glm");
const CATALOG = [SOL, ASTRA, RELAY, GLM];

function receipt(
  model: Record<string, unknown>,
  status: string,
  effort = "ultra",
  side_effects = "none",
  effective_id: string | null = null,
): Record<string, unknown> {
  return {
    catalog_id: model.catalog_id,
    requested_id: model.requested_id ?? model.catalog_id,
    connection: model.connection,
    effort,
    status,
    side_effects,
    effective_id,
  };
}

describe("ResolverTest", () => {
  let home: string;
  let settingsPath: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "sw-resolver-test-"));
    settingsPath = profile_path("codex", home);
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  function cli(action: string, request: unknown, expectedExit = 0): Record<string, unknown> {
    const proc = spawnSync(
      process.execPath,
      [HELPER, action, "--settings", settingsPath],
      {
        input: JSON.stringify(request),
        encoding: "utf8",
        windowsHide: true,
      },
    );
    assert.equal(proc.status, expectedExit, proc.stderr);
    return JSON.parse(proc.stdout) as Record<string, unknown>;
  }

  function worker(
    role = "planning",
    entries: unknown[] = CATALOG,
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return run(
      {
        host: "codex",
        role,
        worker_tool: true,
        catalog: { status: "ok", entries },
        ...overrides,
      },
      settingsPath,
    );
  }

  it("test_first_step_setup_and_unchanged_second_invocation", () => {
    const request = { host: "codex", profile: "normal", needs: ["local"] };
    assert.deepEqual(cli("check", request), {
      status: "setup-required",
      missing: ["local"],
      gaps: [],
    });
    assert.equal(fs.existsSync(settingsPath), false);
    assert.equal(
      cli("setup", { ...request, observed: { local: true, worker: true } }).status,
      "ready",
    );
    const bytesBefore = fs.readFileSync(settingsPath);
    const mtimeBefore = fs.statSync(settingsPath, { bigint: true }).mtimeNs;
    assert.equal(cli("check", request).status, "ready");
    cli("setup", { ...request, observed: { local: true } });
    assert.deepEqual(fs.readFileSync(settingsPath), bytesBefore);
    assert.equal(fs.statSync(settingsPath, { bigint: true }).mtimeNs, mtimeBefore);
    assert.deepEqual(cli("check", { ...request, host: "opencode" }).missing, ["local"]);
    assert.deepEqual(cli("check", { ...request, profile: "different" }).missing, ["local"]);
    assert.deepEqual(cli("check", { ...request, needs: ["local", "git:login:github"] }).missing, [
      "git:login:github",
    ]);
    assert.deepEqual(cli("check", { ...request, refresh: ["local"] }).missing, ["local"]);
  });

  it("test_legacy_markdown_and_shared_paths", () => {
    assert.equal(settingsPath, profile_path("opencode", home));
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    const legacy = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from("# budget: large (xhigh)\r\n# user note\r\nbug-fix: auto\r\nother: grok-4.7\r\n", "utf8"),
    ]);
    fs.writeFileSync(settingsPath, legacy);
    const request = {
      host: "codex",
      role: "implementation",
      role_line: "bug-fix",
      worker_tool: true,
      catalog: { status: "ok", entries: CATALOG },
      parent_model: "gpt-6.2-sol",
      parent_connection: "native",
      inherit_verified: true,
    };
    assert.equal((cli("setup", request).selection as Record<string, unknown>).requested_id, null);
    const savedBytes = fs.readFileSync(settingsPath);
    assert.deepEqual(savedBytes.subarray(0, legacy.length), legacy);
    assert.equal(savedBytes.includes(Buffer.from("this-must-not-be-stored")), false);
    assert.equal(savedBytes.includes(Buffer.from("env:FIXTURE_TOKEN")), true);
    const { catalog: _dropped, ...withoutCatalog } = request;
    assert.equal(cli("check", withoutCatalog).status, "selected");

    const claudePath = profile_path("claude", home);
    const claudeRequest = { ...request, host: "claude" };
    assert.equal(
      (run(claudeRequest, claudePath, true).selection as Record<string, unknown>).requested_id,
      null,
    );
    assert.equal(
      (run(claudeRequest, claudePath).selection as Record<string, unknown>).requested_id,
      null,
    );
  });

  it("test_role_order_and_actual_worker_capabilities", () => {
    const picked = worker().selection as Record<string, unknown>;
    assert.deepEqual(
      [picked.catalog_id, picked.requested_id, picked.effort],
      ["Business/gpt-6.2-astra", "Business/gpt-6.2-astra", "ultra"],
    );
    assert.equal(
      (worker("implementation").selection as Record<string, unknown>).effort,
      "high",
    );
    assert.equal(
      (
        worker("implementation", CATALOG, { session_effort: "medium" }).selection as Record<
          string,
          unknown
        >
      ).effort,
      "medium",
    );
    assert.equal(
      (worker("implementation", CATALOG, { complex: true }).selection as Record<string, unknown>)
        .effort,
      "ultra",
    );
    assert.equal(worker("review", CATALOG, { worker_tool: false }).reason, "no-verified-worker-tool");
    assert.equal(
      worker("implementation", CATALOG, { capabilities: ["worktree-write"] }).status,
      "unavailable",
    );
    const http = entry("gpt-6.2-sol", "native", "native", {
      independent: false,
      capabilities: ["text"],
    });
    assert.equal(
      (
        worker("implementation", [http, GLM], {
          capabilities: ["worktree-write"],
          worktree_write_verified: true,
        }).selection as Record<string, unknown>
      ).catalog_id,
      "glm-5.4",
    );
    assert.equal(
      (
        worker("review", CATALOG, {
          cross_family: true,
          comparison_models: ["gpt-6.2-astra", "gpt-6.2-sol"],
        }).selection as Record<string, unknown>
      ).catalog_id,
      "glm-5.4",
    );
    assert.equal(worker("review", CATALOG, { cross_family: true }).status, "unavailable");
    assert.equal(
      worker("implementation", [entry("cursor-grok-4")], { exclude_models: ["grok"] }).status,
      "unavailable",
    );
    assert.equal(
      worker("implementation", [entry("foo", "native", "native", { independent: false })]).status,
      "unavailable",
    );
    assert.equal(
      (
        worker("implementation", [entry("claude-opus"), SOL]).selection as Record<string, unknown>
      ).expected_model,
      "gpt-6.2-sol",
    );
    assert.equal(
      (
        worker("implementation", [ASTRA, SOL], { planning_model: "claude-opus" }).selection as Record<
          string,
          unknown
        >
      ).expected_model,
      "gpt-6.2-astra",
    );
    assert.equal(
      (
        worker("implementation", [ASTRA, SOL], { planning_model: "gpt-6.2-astra" }).selection as Record<
          string,
          unknown
        >
      ).expected_model,
      "gpt-6.2-sol",
    );
    const lower = entry("gpt-6.2-astra", "relay", "trusted-relay", { efforts: ["high"] });
    assert.equal(
      (worker("planning", [lower, ASTRA]).selection as Record<string, unknown>).connection,
      "native",
    );
  });

  it("test_catalog_status_and_verified_alternative", () => {
    for (const [status, result] of [
      [200, "invalid-directory"],
      [401, "unauthorized"],
      [503, "unavailable"],
    ] as const) {
      assert.equal(cli("directory", { http_status: status, body: { data: [] } }).status, result);
    }
    const body = { data: [{ id: "Business/gpt-6.2-astra" }, { id: "Business/gpt-6.2-astra" }] };
    assert.deepEqual(cli("directory", { http_status: 200, body }).ids, ["Business/gpt-6.2-astra"]);
    assert.equal(worker("planning", []).reason, "empty-catalog");
    for (const status of ["unavailable", "invalid-directory", "unauthorized"]) {
      const response = worker("planning", CATALOG, {
        catalog: { status, connection: "relay", verified_entries: [ASTRA] },
      });
      assert.equal((response.selection as Record<string, unknown>).connection, "native");
    }
    const denied = worker("planning", CATALOG, {
      catalog: { status: "unauthorized", connection: "relay", verified_entries: [RELAY] },
    });
    assert.equal(denied.status, "unavailable");
  });

  it("test_cursor_and_media_have_narrow_fallbacks", () => {
    assert.equal(worker("planning", CATALOG, { host: "cursor" }).status, "unavailable");
    const def = entry("gpt-6.2-sol", "native", "native", { requested_id: null });
    const cursor = {
      host: "cursor",
      inherit_verified: true,
      parent_model: "gpt-6.2-sol",
      parent_connection: "native",
    };
    assert.equal(
      (worker("implementation", [def], cursor).selection as Record<string, unknown>).requested_id,
      null,
    );
    assert.equal(
      worker("implementation", [def], { capabilities: ["worktree-write"], ...cursor }).status,
      "unavailable",
    );
    for (const capability of ["speech", "embedding", "video", "image"]) {
      const volc = entry("my-plan-model", "my-relay", "volcengine", {
        capabilities: [capability],
        independent: false,
      });
      const other = entry("my-plan-model", "other", "volcengine", { capabilities: [capability] });
      const required = { plan_model: { connection: "my-relay", model: "my-plan-model" } };
      assert.equal(
        (worker(capability, [other, volc], required).selection as Record<string, unknown>)
          .connection,
        "my-relay",
      );
      assert.equal(worker(capability, [other], required).status, "unavailable");
    }
  });

  it("test_receipts_and_recovery_before_fallback", () => {
    const unauthorized = receipt(RELAY, "unauthorized");
    assert.equal(
      (worker("planning", CATALOG, { attempts: [unauthorized] }).selection as Record<string, unknown>)
        .connection,
      "native",
    );
    const effort = receipt(RELAY, "effort-unavailable");
    assert.equal(
      (worker("planning", [RELAY], { attempts: [effort] }).selection as Record<string, unknown>)
        .effort,
      "high",
    );
    const timeout = receipt(RELAY, "timeout");
    assert.equal(worker("planning", CATALOG, { attempts: [timeout] }).status, "retry");
    assert.equal(
      (
        worker("planning", CATALOG, { attempts: [timeout, timeout] }).selection as Record<
          string,
          unknown
        >
      ).connection,
      "native",
    );
    for (const status of ["empty-output", "rejected-output", "timeout"]) {
      assert.equal(
        worker("planning", CATALOG, {
          attempts: [receipt(RELAY, status, "ultra", "present")],
        }).status,
        "reconcile",
      );
      assert.equal(
        worker("planning", CATALOG, {
          attempts: [receipt(RELAY, status, "ultra", "unknown")],
        }).status,
        "reconcile",
      );
    }
    assert.equal(
      (
        worker("planning", CATALOG, { attempts: [receipt(RELAY, "empty-output")] }).selection as Record<
          string,
          unknown
        >
      ).connection,
      "native",
    );
    assert.equal(
      (
        worker("planning", CATALOG, { attempts: [receipt(RELAY, "rejected-output")] })
          .selection as Record<string, unknown>
      ).connection,
      "native",
    );
    const accepted = receipt(RELAY, "accepted", "ultra", "none", "openai/gpt-6.2-astra");
    assert.equal(
      (worker("planning", CATALOG, { attempts: [accepted] }).receipt as Record<string, unknown>)
        .effective_id,
      "openai/gpt-6.2-astra",
    );
    const wrong = { ...accepted, effective_id: "claude-opus", side_effects: "unknown" };
    assert.equal(
      worker("planning", CATALOG, { attempts: [wrong] }).reason,
      "unverified-effective-model",
    );
    assert.equal(
      worker("planning", [], { attempts: [{ ...timeout, side_effects: "present" }] }).status,
      "reconcile",
    );
  });

  it("test_bad_input_cannot_write_a_settings_file", () => {
    for (const request of [null, {}, { host: "" }, { host: "codex", needs: null }]) {
      assert.equal(cli("setup", request, 2).status, "invalid-input-or-settings");
    }
    assert.equal(fs.existsSync(settingsPath), false);
  });

  it("test_windows_powershell_json_pipeline_bom", () => {
    const request = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(JSON.stringify({ host: "codex", needs: ["local"] }) + "\r\n", "utf8"),
    ]);
    const proc = spawnSync(
      process.execPath,
      [HELPER, "check", "--settings", settingsPath],
      {
        input: request,
        windowsHide: true,
      },
    );
    assert.equal(proc.status, 0, proc.stderr?.toString("utf8"));
    assert.equal(JSON.parse(proc.stdout.toString("utf8")).status, "setup-required");
  });
});
