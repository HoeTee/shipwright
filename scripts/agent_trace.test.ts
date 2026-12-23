import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import * as trace from "./agent_trace.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, "agent_trace.ts");

describe("agent_trace", () => {
  let stage: string;
  let origTrace: string | undefined;
  let origRunId: string | undefined;

  beforeEach(() => {
    stage = fs.mkdtempSync(path.join(os.tmpdir(), "sw-trace-test-"));
    origTrace = process.env.SHIPWRIGHT_TRACE;
    origRunId = process.env.SHIPWRIGHT_TRACE_RUN_ID;
    delete process.env.SHIPWRIGHT_TRACE;
    delete process.env.SHIPWRIGHT_TRACE_RUN_ID;
  });

  afterEach(() => {
    if (origTrace === undefined) {
      delete process.env.SHIPWRIGHT_TRACE;
    } else {
      process.env.SHIPWRIGHT_TRACE = origTrace;
    }
    if (origRunId === undefined) {
      delete process.env.SHIPWRIGHT_TRACE_RUN_ID;
    } else {
      process.env.SHIPWRIGHT_TRACE_RUN_ID = origRunId;
    }
    fs.rmSync(stage, { recursive: true, force: true });
  });

  it("context respects disable flag, explicit run_id, env, and deterministic fallback", () => {
    assert.deepEqual(trace.context(stage), {});

    const fallback1 = trace.context(stage, null, "sess-1", "turn-1");
    const fallback2 = trace.context(stage, null, "sess-1", "turn-1");
    assert.equal(fallback1.run_id, fallback2.run_id);
    assert.match(fallback1.run_id, /^r-[a-f0-9]{32}$/);
    assert.equal(fallback1.trace_id, fallback1.run_id);
    assert.equal(fallback1.session_id, "sess-1");
    assert.equal(fallback1.turn_id, "turn-1");

    process.env.SHIPWRIGHT_TRACE_RUN_ID = "r-from-env";
    assert.equal(trace.context(stage).run_id, "r-from-env");
    assert.equal(trace.context(stage, "r-explicit").run_id, "r-explicit");

    for (const off of ["0", "false", "OFF"]) {
      process.env.SHIPWRIGHT_TRACE = off;
      assert.deepEqual(trace.context(stage, "r-explicit"), {});
    }
  });

  it("emit and summarize track complete lifecycle and token usage", () => {
    const runId = "r-complete-1";
    const startId = trace.emit(stage, "run.start", {
      run_id: runId,
      session_id: "s1",
      turn_id: "t1",
      metadata: { budget_remaining: 120.5, coverage: "host_events_only" },
    });
    assert.ok(startId);

    const usageId = trace.emit(stage, "model.usage", {
      run_id: runId,
      provider_request_id: "req-1",
      model: "model-x",
      role: "author",
      usage: {
        observed: true,
        source: "gateway",
        source_ref: "usage/req-1.json",
        input_tokens: 100,
        output_tokens: 25,
        cache_read_input_tokens: 40,
        cache_write_input_tokens: 10,
      },
    });
    assert.ok(usageId);

    const endId = trace.emit(stage, "run.end", {
      run_id: runId,
      status: "completed",
      duration_ms: 42,
      metadata: { exit_code: 0, outcome: "completed" },
    });
    assert.ok(endId);

    const summary = trace.summarize(stage, runId) as Record<string, any>;
    assert.equal(summary.complete, true);
    assert.deepEqual(summary.flags, []);
    assert.equal(summary.event_count, 3);
    assert.equal(summary.run_outcome, "completed");
    assert.equal(summary.usage.status, "observed");
    assert.equal(summary.usage.requests, 1);
    assert.equal(summary.usage.input_tokens, 100);
    assert.equal(summary.usage.output_tokens, 25);
    assert.equal(summary.usage.total_tokens, 125);
    assert.equal(summary.usage.cache_read_input_tokens, 40);
    assert.equal(summary.usage.cache_write_input_tokens, 10);
    assert.equal(summary.usage.by_role.author.total_tokens, 125);
  });

  it("redacts secrets in string fields and marks unknown fields partial", () => {
    const runId = "r-redact-1";
    const id = trace.emit(stage, "check.finished", {
      run_id: runId,
      status: "Bearer secret_token_12345",
      unexpected_extra: "should-be-dropped",
      metadata: {
        command_ref: "https://user:pass@example.com/api sk-abcdef1234567890",
      },
    });
    assert.ok(id);

    const writerPath = path.join(
      stage,
      ".shipwright",
      "runtime",
      "traces",
      runId,
      "writers",
      "writer-00.jsonl",
    );
    const raw = fs.readFileSync(writerPath, "utf8").trim();
    const record = JSON.parse(raw);
    assert.equal(record.status, "[REDACTED]");
    assert.equal("unexpected_extra" in record, false);
    assert.ok(!record.metadata.command_ref.includes("user:pass"));
    assert.ok(!record.metadata.command_ref.includes("sk-abcdef"));
    assert.equal(record.integrity.status, "partial");
    assert.deepEqual(record.integrity.errors, ["fields_dropped"]);
  });

  it("detects conflicting usage across observations of the same provider request", () => {
    const runId = "r-conflict-1";
    trace.emit(stage, "run.start", { run_id: runId });
    trace.emit(stage, "model.usage", {
      run_id: runId,
      provider_request_id: "req-dup",
      role: "author",
      usage: {
        observed: true,
        source: "gateway",
        input_tokens: 100,
        output_tokens: 20,
        cache_read_input_tokens: 0,
        cache_write_input_tokens: 0,
      },
    });
    trace.emit(stage, "model.usage", {
      run_id: runId,
      provider_request_id: "req-dup",
      role: "author",
      usage: {
        observed: true,
        source: "provider",
        input_tokens: 150,
        output_tokens: 20,
        cache_read_input_tokens: 0,
        cache_write_input_tokens: 0,
      },
    });
    trace.emit(stage, "run.end", { run_id: runId, status: "failed" });

    const summary = trace.summarize(stage, runId) as Record<string, any>;
    assert.equal(summary.complete, false);
    assert.ok(summary.flags.includes("conflicting_usage"));
    assert.ok(summary.flags.includes("run_failed"));
    assert.equal(summary.duplicate_usage_observations, 1);
    assert.equal(summary.usage.input_tokens, null);
    assert.equal(summary.usage.output_tokens, 20);
    assert.equal(summary.usage.status, "unknown");
  });

  it("ingest validates strict envelope and CLI report/ingest/help work end-to-end", () => {
    const help = spawnSync(process.execPath, [SCRIPT, "--help"], {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /report/);
    assert.match(help.stdout, /ingest/);

    assert.throws(() =>
      trace.ingest(stage, "r-cli-1", {
        schema_version: 1,
        provider_request_id: "req-1",
        model: "m1",
        raw_prompt: "forbidden",
        usage: { observed: true, source: "gateway", source_ref: "ref-1" },
      }),
    );

    const runId = "r-cli-1";
    trace.emit(stage, "run.start", { run_id: runId });
    trace.emit(stage, "run.end", { run_id: runId, status: "completed" });

    const envelope = {
      schema_version: 1,
      provider_request_id: "req-cli-1",
      model: "observed-model",
      role: "reviewer",
      usage: {
        observed: true,
        source: "gateway",
        source_ref: "usage/rec-1.json",
        input_tokens: 50,
        output_tokens: 10,
        cache_read_input_tokens: 0,
        cache_write_input_tokens: 0,
      },
    };
    const ingestFile = path.join(stage, "usage.json");
    fs.writeFileSync(ingestFile, JSON.stringify(envelope), "utf8");

    const ing = spawnSync(
      process.execPath,
      [SCRIPT, "ingest", "--project", stage, "--run-id", runId, "--file", ingestFile],
      { encoding: "utf8", windowsHide: true },
    );
    assert.equal(ing.status, 0, ing.stderr);
    assert.equal(JSON.parse(ing.stdout).recorded, true);

    const rep = spawnSync(
      process.execPath,
      [SCRIPT, "report", "--project", stage, "--run-id", runId, "--write", "--require-complete"],
      { encoding: "utf8", windowsHide: true },
    );
    assert.equal(rep.status, 0, rep.stderr);
    const reportJson = JSON.parse(rep.stdout);
    assert.equal(reportJson.complete, true);
    assert.equal(reportJson.usage.total_tokens, 60);

    const traceDir = path.join(stage, ".shipwright", "runtime", "traces", runId);
    assert.ok(fs.existsSync(path.join(traceDir, "events.jsonl")));
    assert.ok(fs.existsSync(path.join(traceDir, "summary.json")));
  });

  it("emit never throws on unsafe run_id and returns null", () => {
    const res = trace.emit(stage, "run.start", { run_id: "../escape" });
    assert.equal(res, null);
  });
});
