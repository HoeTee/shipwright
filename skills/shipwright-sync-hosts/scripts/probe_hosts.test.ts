/** Unit tests for probe_hosts: every host command is mocked; no real CLI, path or secret is used. */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { afterEach, beforeEach, describe, it } from "node:test";

import * as probe from "./probe_hosts.ts";
import type { HostName } from "./probe_hosts.ts";

const OPENCODE_HELP = `
\x1b[2m opencode \x1b[0m
Commands:
  opencode completion          generate shell completion script
  opencode acp                 start ACP (Agent Client Protocol) server
  opencode [project]           start opencode tui                                          [default]
  opencode run [message..]     run opencode with a message
  opencode providers           manage AI providers and credentials                   [aliases: auth]
  opencode models [provider]   list all available models
  opencode session             manage sessions
Positionals:
  project  path to start opencode in                                                        [string]
Options:
  -h, --help          show help                                                            [boolean]
  -m, --model         model to use in the format of provider/model                          [string]
`;

const OPENCODE_RUN_HELP = `
opencode run [message..]
Positionals:
  message  message to send                                                     [array] [default: []]
Options:
  -c, --continue     continue the last session                                             [boolean]
  -s, --session      session id to continue                                                 [string]
  -m, --model        model to use in the format of provider/model                           [string]
       --format       format: default (formatted) or json (raw JSON events)
       --dir          directory to run in, path on remote server if attaching                [string]
       --variant      model variant (provider-specific reasoning effort, e.g., high, max, minimal)
        --auto         auto-approve permissions that are not explicitly denied (dangerous!)
`;

const OPENCODE_V2_HELP = `
opencode/2.0.0

Usage:
  opencode [command] [options]

SUBCOMMANDS:
  upgrade (alias: update)    upgrade to the latest version
  run [message..]            start an interactive session or run a single message
  models [provider]          list all available models
  session [command]          manage sessions
  serve                      start an HTTP server that exposes opencode endpoints

Options:
  -h, --help                 show help
`;

const OPENCODE_MODELS = `
opencode/nemotron-3.5-lightning-free
custom/glm-5.4
custom/glm-5.3
custom/business-gpt-6.2-astra
zhipuai-coding-plan/glm-5.4
`;

const CODEX_HELP = `
Codex CLI
Usage: codex [OPTIONS] [PROMPT]
Commands:
  exec              Run Codex non-interactively [aliases: e]
  debug             Debugging tools
  apply             Apply the latest diff produced by Codex agent as a \`git apply\` to your local
                    working tree [aliases: a]
  help              Print this message or the help of the given subcommand(s)
  Arguments:
    [PROMPT]
Options:
  -c, --config <key=value>
  -m, --model <MODEL>
      --profile <PROFILE>
      --removed-flag <X>
`;

const CODEX_MODELS_JSON = JSON.stringify({
  models: [
    {
      slug: "gpt-6.2-astra",
      supported_reasoning_levels: ["low", "medium", "high", "xhigh", "ultra"],
      display_name: "Astra",
      api_key: "codex-secret-key",
      base_url: "https://codex-relay.invalid",
    },
    {
      slug: "gpt-6.2-sol",
      supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }, { effort: "low" }],
    },
    { slug: "Business/gpt-6.2-sol", supported_reasoning_levels: ["low"] },
  ],
});

const CODEX_MODELS_ERROR =
  'WARNING: proceeding, even though we could not create PATH aliases: CODEX_HOME points to ' +
  '"/home/private-user/.codex", but that path does not exist\n' +
  'Error: CODEX_HOME points to "/home/private-user/.codex", but that path does not exist\n';

const CLAUDE_HELP = `
Usage: claude [options] [command] [prompt]
Arguments:
  prompt                                Your prompt
Options:
  --model <model>                       The model for the current session
  -p, --print                           Print response
  --output-format <format>              Output format
  --allowedTools, --allowed-tools <tools...>
Commands:
  agents     Manage background agents
  mcp        Configure and manage MCP servers
  plugin|plugins  Manage plugins
  update|upgrade  Update to the latest version
`;

const LOCATION: Record<HostName, probe.HostLocation> = {
  opencode: new probe.HostLocation("C:\\fake\\opencode.CMD", "opencode.CMD"),
  codex: new probe.HostLocation("/fake/bin/codex", "codex"),
  claude: new probe.HostLocation("/fake/bin/claude.exe", "claude.exe"),
};
const ABSENT_CONFIG = "Z:\\no\\such\\opencode.json";

const CANNED: Record<string, probe.CommandResult | Error> = {
  "--version": new probe.CommandResult(0, "1.19.6", ""),
  "--help": new probe.CommandResult(0, OPENCODE_HELP, ""),
  "run --help": new probe.CommandResult(0, OPENCODE_RUN_HELP, ""),
  models: new probe.CommandResult(0, OPENCODE_MODELS, ""),
  "debug models": new probe.CommandResult(0, CODEX_MODELS_JSON, ""),
};

const SECRETS = [
  "sk-super-secret-12345",
  "tok-secret-999",
  "private-relay.internal",
  "secret-bearer-xyz",
  "apiKey",
  "baseURL",
  "Authorization",
  "X-Token",
  "Private Relay",
  "@ai-sdk/openai-compatible",
];

const SECRET_CONFIG = `
{
  // relay settings
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "custom": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Private Relay",
      "baseURL": "https://private-relay.internal/v1",
      "apiKey": "sk-super-secret-12345",
      "token": "tok-secret-999",
      "headers": {"Authorization": "Bearer secret-bearer-xyz", "X-Token": "tok-secret-999"},
      "options": {"apiKey": "sk-super-secret-12345"},
      "models": {
        "glm-5.4": {"name": "GLM 5.4", "limit": {"context": 200000, "output": 32000}},
        "glm-5.3": {"limit": {"context": "200000", "output": -1}},
        "bad-bool": {"limit": {"context": true, "output": false}},
      },
    },
    "openrouter": {"models": {"auto": {"limit": {"context": 0}}}},
  },
  "skills": {"paths": [{readable}, {missing}, 42, ""]},
}
`;

function cannedKey(argv: string[]): string[] {
  let index = 0;
  while (
    index < argv.length &&
    !(argv[index].startsWith("--") || ["run", "models", "debug"].includes(argv[index]))
  ) {
    index += 1;
  }
  return argv.slice(index);
}

class FakeRunner {
  readonly outputs: Record<string, probe.CommandResult | Error>;
  readonly calls: [string[], number | null][] = [];
  readonly argvs: string[][] = [];

  constructor(outputs: Record<string, probe.CommandResult | Error> = CANNED) {
    this.outputs = outputs;
  }

  run: probe.RunFn = (argv, timeout) => {
    const args = cannedKey(argv);
    this.calls.push([args, timeout]);
    this.argvs.push([...argv]);
    const output = this.outputs[args.join(" ")];
    if (output instanceof Error) {
      throw output;
    }
    return output;
  };
}

class FakeClock {
  readonly step: number;
  now = 0.0;

  constructor(step: number) {
    this.step = step;
  }

  tick = (): number => {
    const current = this.now;
    this.now += this.step;
    return current;
  };
}

function makeTempHelpers() {
  let root = "";
  let readable = "";

  const setup = () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "sw-probe-hosts-"));
    readable = path.join(root, "skills-ok");
    fs.mkdirSync(readable);
  };

  const teardown = () => {
    fs.rmSync(root, { recursive: true, force: true });
  };

  const write = (name: string, text: string): string => {
    const p = path.join(root, name);
    fs.writeFileSync(p, text, "utf8");
    return p;
  };

  const secretConfig = (): string => {
    const text = SECRET_CONFIG.replace("{readable}", JSON.stringify(readable)).replace(
      "{missing}",
      JSON.stringify(path.join(root, "gone")),
    );
    return write("opencode.jsonc", text);
  };

  return {
    get root() {
      return root;
    },
    get readable() {
      return readable;
    },
    setup,
    teardown,
    write,
    secretConfig,
  };
}

describe("StripJsoncTests", () => {
  it("test_line_and_block_comments_and_trailing_commas_are_removed", () => {
    const text =
      '{\n  // line comment\n  "a": [1, 2, /* block\n     comment */ 3,],\n  "b": {"c": "d" /* tail */, },\n}\n';
    assert.deepEqual(JSON.parse(probe.strip_jsonc(text)), { a: [1, 2, 3], b: { c: "d" } });
  });

  it("test_comment_markers_inside_strings_are_preserved", () => {
    const text =
      '{"u": "https://example.invalid/a//b", "esc": "a\\" // still string", "c": "/* x */", "p": "C:\\\\x"}';
    assert.deepEqual(JSON.parse(probe.strip_jsonc(text)), {
      u: "https://example.invalid/a//b",
      esc: 'a" // still string',
      c: "/* x */",
      p: "C:\\x",
    });
  });

  it("test_unclosed_block_comment_nested_trailing_commas_and_comma_inside_string", () => {
    assert.equal(probe.strip_jsonc(""), "");
    assert.deepEqual(JSON.parse(probe.strip_jsonc('{"a": 1} /* never closed')), { a: 1 });
    assert.deepEqual(JSON.parse(probe.strip_jsonc('{"a": 1,} // trailing')), { a: 1 });
    assert.deepEqual(JSON.parse(probe.strip_jsonc('{"a": [[1,2,],{"b": [1,],},],}')), {
      a: [[1, 2], { b: [1] }],
    });
    assert.deepEqual(JSON.parse(probe.strip_jsonc('{"a": "x, ]", }')), { a: "x, ]" });
  });
});

describe("PositiveNumberTests", () => {
  it("test_only_positive_numbers_count", () => {
    assert.deepEqual(
      [200000, 2e5, 0.5].map((v) => probe.positive_number(v)),
      [200000, 200000, 0.5],
    );
    for (const value of [true, false, "200000", null, 0, -1, Number.POSITIVE_INFINITY, Number.NaN, [1]]) {
      assert.equal(probe.positive_number(value), null, String(value));
    }
  });
});

describe("ConfigTests", () => {
  const tmp = makeTempHelpers();
  beforeEach(tmp.setup);
  afterEach(tmp.teardown);

  it("test_extracts_providers_limits_missing_list_and_skills_counts", () => {
    const result = probe.inspect_opencode_config(tmp.secretConfig());
    assert.deepEqual([result.found, result.status], [true, "ok"]);
    assert.deepEqual(
      new Set(Object.keys(result)),
      new Set(["found", "status", "providers", "missing_limit_context_models", "skills_paths"]),
    );
    const providers = result.providers as Record<string, { models: Record<string, unknown> }>;
    const models = providers.custom.models;
    assert.deepEqual(models["glm-5.4"], {
      has_limit_context: true,
      limit_context: 200000,
      has_limit_output: true,
      limit_output: 32000,
    });
    const absentLimits = {
      has_limit_context: false,
      limit_context: null,
      has_limit_output: false,
      limit_output: null,
    };
    assert.deepEqual(models["glm-5.3"], absentLimits);
    assert.deepEqual(models["bad-bool"], absentLimits);
    assert.deepEqual(providers.openrouter.models.auto, absentLimits);
    assert.deepEqual(result.missing_limit_context_models, [
      "custom/bad-bool",
      "custom/glm-5.3",
      "openrouter/auto",
    ]);
    assert.deepEqual(result.skills_paths, {
      configured_count: 2,
      readable_count: 1,
      all_readable: false,
    });
  });

  it("test_float_and_plain_json_limits", () => {
    const p = tmp.write(
      "opencode.json",
      JSON.stringify({
        provider: {
          p: {
            models: {
              m: { limit: { context: 1e5, output: 4096.5 } },
              n: { limit: {} },
            },
          },
        },
        skills: { paths: [] },
      }),
    );
    const result = probe.inspect_opencode_config(p);
    const providers = result.providers as Record<string, { models: Record<string, unknown> }>;
    assert.deepEqual(providers.p.models.m, {
      has_limit_context: true,
      limit_context: 100000,
      has_limit_output: true,
      limit_output: 4096.5,
    });
    assert.deepEqual(result.missing_limit_context_models, ["p/n"]);
    assert.deepEqual(result.skills_paths, {
      configured_count: 0,
      readable_count: 0,
      all_readable: true,
    });
  });

  it("test_zero_secret_leak_assertion", () => {
    const result = probe.inspect_opencode_config(tmp.secretConfig());
    const dumped = JSON.stringify(result);
    for (const secret of SECRETS) {
      assert.equal(dumped.includes(secret), false, secret);
    }
    for (const allowed of ["custom", "glm-5.4", "openrouter", "200000"]) {
      assert.equal(dumped.includes(allowed), true, allowed);
    }
  });

  it("test_refuses_credential_files_without_reading_them", () => {
    for (const name of ["auth.json", ".env", ".env.local", "signing.key"]) {
      const p = tmp.write(name, '{"apiKey": "sk-super-secret-12345"}');
      const result = probe.inspect_opencode_config(p);
      assert.deepEqual([result.found, result.status], [false, "refused"], name);
      assert.equal(JSON.stringify(result).includes("sk-super-secret-12345"), false);
    }
    assert.equal(probe.is_credential_file("opencode.jsonc"), false);
  });

  it("test_missing_invalid_and_non_object_inputs", () => {
    assert.equal(probe.inspect_opencode_config(path.join(tmp.root, "absent.json")).status, "missing");
    assert.equal(probe.inspect_opencode_config(tmp.root).status, "missing");
    assert.equal(probe.inspect_opencode_config(tmp.write("broken.jsonc", "{ not json")).status, "invalid");
    assert.equal(probe.inspect_opencode_config(tmp.write("list.json", "[1, 2]")).status, "invalid");
    assert.deepEqual(
      probe.inspect_opencode_config(path.join(tmp.root, "absent.json")),
      probe.empty_config("missing"),
    );
  });

  it("test_first_readable_candidate_wins_then_first_informative_failure", () => {
    const good = tmp.write("good.jsonc", '{"provider": {"a": {"models": {}}}}');
    assert.deepEqual(
      probe.inspect_opencode_configs([path.join(tmp.root, "absent"), good]).providers,
      { a: { models: {} } },
    );
    const broken = tmp.write("broken.jsonc", "{");
    assert.equal(
      probe.inspect_opencode_configs([path.join(tmp.root, "absent"), broken]).status,
      "invalid",
    );
    assert.equal(
      probe.inspect_opencode_configs([path.join(tmp.root, "absent")]).status,
      "missing",
    );
    assert.deepEqual(probe.inspect_opencode_configs([]), probe.empty_config("missing"));
  });

  it("test_providers_key_alias_and_skills_list_form", () => {
    const p = tmp.write(
      "alias.json",
      JSON.stringify({
        providers: { relay: { models: { m: { limit: { context: 1 } } } } },
        skills: [tmp.root],
      }),
    );
    const result = probe.inspect_opencode_config(p);
    const providers = result.providers as Record<string, { models: Record<string, Record<string, unknown>> }>;
    assert.equal(providers.relay.models.m.limit_context, 1);
    assert.deepEqual(result.skills_paths, {
      configured_count: 1,
      readable_count: 1,
      all_readable: true,
    });
  });

  it("test_default_config_paths_cover_xdg_home_and_wsl_variants", () => {
    const under = (root: string, name: string) =>
      root === "/xdg"
        ? path.join(root, "opencode", name)
        : path.join(root, ".config", "opencode", name);

    const forbidWinHomes = () => {
      throw new assert.AssertionError({ message: "real /mnt/c/Users must not be read" });
    };
    const paths1 = probe.default_config_paths(
      "/home/me",
      { XDG_CONFIG_HOME: "/xdg" },
      false,
      forbidWinHomes,
    );
    assert.deepEqual(paths1, [
      under("/xdg", "opencode.jsonc"),
      under("/xdg", "opencode.json"),
      under("/home/me", "opencode.jsonc"),
      under("/home/me", "opencode.json"),
    ]);

    const paths2 = probe.default_config_paths("/home/me", {}, true, () => ["/mnt/c/Users/Ann"]);
    assert.deepEqual(paths2, [
      under("/home/me", "opencode.jsonc"),
      under("/home/me", "opencode.json"),
      under("/mnt/c/Users/Ann", "opencode.jsonc"),
      under("/mnt/c/Users/Ann", "opencode.json"),
    ]);

    assert.equal(probe.default_config_paths("/home/me", {}, false, forbidWinHomes).length, 2);
  });
});

describe("ParserTests", () => {
  it("test_parse_help_subcommands_for_yargs_clap_and_commander_layouts", () => {
    assert.deepEqual(probe.parse_help_subcommands(OPENCODE_HELP, "opencode"), [
      "acp",
      "completion",
      "models",
      "providers",
      "run",
      "session",
    ]);
    assert.deepEqual(probe.parse_help_subcommands(CODEX_HELP, "codex"), [
      "apply",
      "debug",
      "exec",
      "help",
    ]);
    assert.deepEqual(probe.parse_help_subcommands(CLAUDE_HELP, "claude"), [
      "agents",
      "mcp",
      "plugin",
      "update",
    ]);
    assert.deepEqual(probe.parse_help_subcommands(OPENCODE_RUN_HELP, "opencode"), []);
    assert.deepEqual(
      probe.parse_help_subcommands("Options:\n  --model x\n  run    hidden", "x"),
      [],
    );
    assert.deepEqual(probe.parse_help_subcommands(OPENCODE_HELP, "opencode", 3), [
      "acp",
      "completion",
      "models",
    ]);
  });

  it("test_parse_help_subcommands_accepts_subcommands_heading_for_opencode_v2", () => {
    assert.deepEqual(probe.parse_help_subcommands(OPENCODE_V2_HELP, "opencode"), [
      "models",
      "run",
      "serve",
      "session",
      "upgrade",
    ]);
    assert.deepEqual(probe.parse_help_subcommands("Subcommands:\n  serve   start server\n"), [
      "serve",
    ]);
  });

  it("test_subcommands_are_deduped_sorted_and_capped", () => {
    const lines = Array.from({ length: 80 }, (_, i) => `  cmd${String(i).padStart(2, "0")}   description`);
    const text = `Commands:\n${lines.join("\n")}\n  cmd00   again\n`;
    assert.equal(probe.parse_help_subcommands(text).length, probe.MAX_ITEMS);
    assert.deepEqual(
      probe.parse_help_subcommands(text, null, 5),
      Array.from({ length: 5 }, (_, i) => `cmd${String(i).padStart(2, "0")}`),
    );
  });

  it("test_flags_sample_keeps_only_watched_flags_that_still_exist", () => {
    const text = `${OPENCODE_HELP}\n${OPENCODE_RUN_HELP}`;
    assert.deepEqual(
      probe.flags_sample(text, ["--dir", "--format", "--model", "--removed", "--auto"]),
      ["--auto", "--dir", "--format", "--model"],
    );
    assert.deepEqual(probe.flags_sample(CODEX_HELP, ["--config", "--profile", "--json"]), [
      "--config",
      "--profile",
    ]);
    assert.deepEqual(
      probe.parse_help_flags("-m, --model <MODEL>\n--allowedTools, --allowed-tools <tools...>"),
      ["--allowed-tools", "--allowedTools", "--model"],
    );
  });

  it("test_parse_opencode_models_keeps_provider_model_ids_only", () => {
    const text = `${OPENCODE_MODELS}\nLoaded https://models.dev/api.json sk-live-secret custom/glm-5.4 plain done.\n`;
    const parsed = probe.parse_opencode_models(text);
    assert.deepEqual(parsed, {
      models_count: 5,
      models: OPENCODE_MODELS.trim().split(/\s+/).sort(),
      providers: ["custom", "opencode", "zhipuai-coding-plan"],
    });
    const dumped = JSON.stringify(parsed);
    assert.equal(dumped.includes("sk-live-secret"), false);
    assert.equal(dumped.includes("models.dev"), false);
    assert.deepEqual(probe.parse_opencode_models("a/b\nc/d", 1), {
      models_count: 2,
      models: ["a/b"],
      providers: ["a", "c"],
    });
    assert.deepEqual(probe.parse_opencode_models(""), {
      models_count: 0,
      models: [],
      providers: [],
    });
  });

  it("test_parse_codex_models_keeps_only_slug_and_levels_from_json", () => {
    const parsed = probe.parse_codex_models(`WARNING: proceed\n${CODEX_MODELS_JSON}`);
    assert.deepEqual(parsed, {
      models_count: 3,
      models: [
        { slug: "Business/gpt-6.2-sol", supported_reasoning_levels: ["low"] },
        {
          slug: "gpt-6.2-astra",
          supported_reasoning_levels: ["low", "medium", "high", "xhigh", "ultra"],
        },
        { slug: "gpt-6.2-sol", supported_reasoning_levels: ["low", "high"] },
      ],
    });
    const dumped = JSON.stringify(parsed);
    assert.equal(dumped.includes("codex-secret-key"), false);
    assert.equal(dumped.includes("codex-relay.invalid"), false);
    assert.equal(probe.parse_codex_models(CODEX_MODELS_JSON, 2).models_count, 3);
  });

  it("test_parse_codex_models_keeps_rows_with_slug_and_drops_the_rest", () => {
    const text = JSON.stringify({
      result: {
        data: [
          {
            slug: "gpt-6.2-sol",
            supported_reasoning_levels: [{ effort: "high" }, { effort: "low" }, "low"],
          },
          { display_name: "no slug" },
          { slug: "has colon:", supported_reasoning_levels: ["low"] },
          { slug: "bare" },
        ],
      },
    });
    assert.deepEqual(probe.parse_codex_models(text), {
      models_count: 2,
      models: [
        { slug: "bare", supported_reasoning_levels: [] },
        { slug: "gpt-6.2-sol", supported_reasoning_levels: ["high", "low"] },
      ],
    });
  });

  it("test_parse_codex_models_line_fallback_skips_noise", () => {
    const text =
      'Error: CODEX_HOME points to "/home/private-user/.codex", but that path does not exist\n' +
      "gpt-6.2-astra  low | medium | high\nbusiness/gpt-6.2-sol reasoning: low, high\n";
    const parsed = probe.parse_codex_models(text);
    assert.deepEqual(parsed.models, [
      { slug: "business/gpt-6.2-sol", supported_reasoning_levels: ["low", "high"] },
      { slug: "gpt-6.2-astra", supported_reasoning_levels: ["low", "medium", "high"] },
    ]);
    assert.equal(JSON.stringify(parsed).includes("private-user"), false);
    assert.deepEqual(probe.parse_codex_models(""), { models_count: 0, models: [] });
  });

  it("test_sanitize_line_strips_ansi_and_urls_and_skips_blank_lines", () => {
    const text = "\x1b[32m  \x1b[0m\n\x1b[1mcodex-cli\x1b[0m 0.174.0\nWARNING: /home/private-user/.codex\n";
    assert.equal(probe.sanitize_line(text), "codex-cli 0.174.0");
    assert.equal(probe.sanitize_line("See https://relay.internal/v1/update\n"), null);
    assert.equal(
      probe.sanitize_line("See https://relay.internal/v1/update\n2.1.201 (Claude Code)"),
      "2.1.201 (Claude Code)",
    );
    assert.equal(
      probe.sanitize_line("https://only.invalid/url\n2.1.201 (Claude Code)"),
      "2.1.201 (Claude Code)",
    );
    assert.equal(probe.sanitize_line("opencode\nUpdate available\n1.19.6\n"), "1.19.6");
    assert.equal(probe.sanitize_line("codex-cli\n"), null);
    assert.equal(probe.sanitize_line(""), null);
    assert.equal(probe.sanitize_line("   \n\t\n"), null);
    assert.equal(probe.sanitize_line("1.".repeat(500))?.length, probe.MAX_TEXT);
  });
});

describe("DiscoveryTests", () => {
  const tmp = makeTempHelpers();
  beforeEach(tmp.setup);
  afterEach(tmp.teardown);

  it("test_find_host_prefers_which_candidates_in_order", () => {
    const asked: string[] = [];
    const which = (candidate: string) => {
      asked.push(candidate);
      return candidate === "codex.exe" ? "/fake/bin/codex.exe" : null;
    };
    const found = probe.find_host("codex", which, false);
    assert.deepEqual(found, new probe.HostLocation("/fake/bin/codex.exe", "codex.exe"));
    assert.deepEqual([found?.program, asked], ["codex", ["codex", "codex.exe"]]);
    assert.equal(probe.find_host("claude", {}, false), null);
    assert.deepEqual(
      probe.find_host("claude", { "claude.exe": "/fake/bin/claude.exe" }, false),
      new probe.HostLocation("/fake/bin/claude.exe", "claude.exe"),
    );
    const mapping = probe.find_host("opencode", { opencode: "/npm/opencode.CMD" }, false);
    assert.deepEqual([mapping?.command_name, mapping?.program], ["opencode.CMD", "opencode"]);
    assert.deepEqual(
      probe.find_host("claude", { "claude.cmd": "/npm/claude.cmd" }, false),
      new probe.HostLocation("/npm/claude.cmd", "claude.cmd"),
    );
  });

  it("test_find_host_uses_windows_user_fallbacks_under_wsl", () => {
    const shim = path.join(tmp.root, "AppData", "Roaming", "npm", "opencode.cmd");
    fs.mkdirSync(path.dirname(shim), { recursive: true });
    fs.writeFileSync(shim, "@echo off", "utf8");
    const found = probe.find_host("opencode", {}, true, () => [tmp.root]);
    assert.deepEqual([found?.command, found?.command_name], [shim, "opencode.cmd"]);
    assert.equal(probe.find_host("claude", {}, true, () => [tmp.root]), null);
    assert.equal(probe.find_host("opencode", {}, false), null);
  });

  it("test_windows_homes_derive_from_userprofile_and_users_glob", () => {
    const listUsers = () => ["/mnt/c/Users/Public", "/mnt/c/Users/Ann", "/mnt/c/Users/Default"];
    assert.deepEqual(probe.windows_homes({ USERPROFILE: "C:\\Users\\Ann" }, listUsers), [
      "/mnt/c/Users/Ann",
    ]);
    assert.deepEqual(probe.windows_homes({}, listUsers), ["/mnt/c/Users/Ann"]);
    assert.deepEqual(probe.windows_homes({ USERPROFILE: "D:\\People\\Bo" }, listUsers), [
      "/mnt/d/People/Bo",
      "/mnt/c/Users/Ann",
    ]);
  });

  it("test_to_wsl_path", () => {
    assert.equal(probe.to_wsl_path("C:\\Users\\Ann"), "/mnt/c/Users/Ann");
    assert.equal(probe.to_wsl_path("D:/People/Bo"), "/mnt/d/People/Bo");
    assert.equal(probe.to_wsl_path("relative\\path"), "relative/path");
  });

  it("test_cmd_exe_and_build_argv_wrap_cmd_shims_only", () => {
    assert.deepEqual(probe.build_argv(LOCATION.opencode, ["--version"], "cmd.exe"), [
      "cmd.exe",
      "/d",
      "/c",
      LOCATION.opencode.command,
      "--version",
    ]);
    assert.deepEqual(
      probe.build_argv(new probe.HostLocation("/npm/opencode.BAT", "opencode.BAT"), ["models"], "cmd.exe"),
      ["cmd.exe", "/d", "/c", "/npm/opencode.BAT", "models"],
    );
    assert.deepEqual(probe.build_argv(LOCATION.codex, ["debug", "models"], "cmd.exe"), [
      "/fake/bin/codex",
      "debug",
      "models",
    ]);
    assert.equal(LOCATION.opencode.program, "opencode");
    assert.equal(
      probe.cmd_exe([], { platform: "win32", env: { COMSPEC: "C:\\\\x\\\\cmd.exe" } }),
      "C:\\\\x\\\\cmd.exe",
    );
    assert.equal(probe.cmd_exe([], { platform: "win32", env: {} }), "cmd.exe");
    const system32 = path.join(tmp.root, "Windows", "System32");
    fs.mkdirSync(system32, { recursive: true });
    fs.writeFileSync(path.join(system32, "cmd.exe"), Buffer.alloc(0));
    assert.equal(
      probe.cmd_exe([], { platform: "linux", which: () => null }),
      "cmd.exe",
    );
    assert.equal(
      probe.cmd_exe([path.join(tmp.root, "Users", "Ann")], {
        platform: "linux",
        which: () => null,
      }),
      path.join(system32, "cmd.exe"),
    );
    const expectedWsl = process.platform.startsWith("linux")
      ? fs.readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft")
      : false;
    assert.equal(probe.is_wsl(), expectedWsl);
  });
});

describe("HostProbeTests", () => {
  const tmp = makeTempHelpers();
  beforeEach(tmp.setup);
  afterEach(tmp.teardown);

  it("test_opencode_probe_collects_version_subcommands_flags_and_models", async () => {
    const runner = new FakeRunner();
    const result = await probe.probe_host("opencode", LOCATION.opencode, runner.run, 2.5, "cmd.exe");
    assert.deepEqual(
      [result.installed, result.command_name, result.version],
      [true, "opencode.CMD", "1.19.6"],
    );
    assert.deepEqual(result.subcommands, [
      "acp",
      "completion",
      "models",
      "providers",
      "run",
      "session",
    ]);
    assert.deepEqual(result.flags_sample, [
      "--auto",
      "--continue",
      "--dir",
      "--format",
      "--model",
      "--session",
      "--variant",
    ]);
    assert.deepEqual(result.models, {
      catalog_source: "opencode models",
      status: "ok",
      models_count: 5,
      models: OPENCODE_MODELS.trim().split(/\s+/).sort(),
      providers: ["custom", "opencode", "zhipuai-coding-plan"],
    });
    assert.deepEqual(result.probe_errors, []);
    assert.deepEqual(runner.argvs[0], ["cmd.exe", "/d", "/c", LOCATION.opencode.command, "--version"]);
    assert.deepEqual(
      runner.calls.map(([args]) => args),
      [["--version"], ["--help"], ["run", "--help"], ["models"]],
    );
    assert.deepEqual(
      runner.calls.map(([, timeout]) => timeout),
      [2.5, 2.5, 2.5, null],
    );
  });

  it("test_opencode_removed_dir_flag_is_immediately_visible", async () => {
    const withoutDir = OPENCODE_RUN_HELP.replace(
      "      --dir          directory to run in, path on remote server if attaching                [string]\n",
      "",
    );
    const runner = new FakeRunner({
      ...CANNED,
      "run --help": new probe.CommandResult(0, withoutDir, ""),
    });
    const result = await probe.probe_host("opencode", LOCATION.opencode, runner.run, 2.5, "cmd.exe");
    assert.equal((result.flags_sample as string[]).includes("--dir"), false);
    assert.equal((result.flags_sample as string[]).includes("--format"), true);
  });

  it("test_codex_probe_parses_debug_models_json", async () => {
    const runner = new FakeRunner({
      ...CANNED,
      "--version": new probe.CommandResult(0, "codex-cli 0.174.0", 'WARNING: "/home/private-user"'),
      "--help": new probe.CommandResult(0, CODEX_HELP, ""),
    });
    const result = await probe.probe_host("codex", LOCATION.codex, runner.run, 2.5, "cmd.exe");
    assert.deepEqual([result.version, result.command_name], ["codex-cli 0.174.0", "codex"]);
    assert.deepEqual(result.subcommands, ["apply", "debug", "exec", "help"]);
    assert.deepEqual(result.flags_sample, ["--config", "--model", "--profile"]);
    assert.deepEqual(result.models, {
      catalog_source: "codex debug models",
      status: "ok",
      models_count: 3,
      models: [
        { slug: "Business/gpt-6.2-sol", supported_reasoning_levels: ["low"] },
        {
          slug: "gpt-6.2-astra",
          supported_reasoning_levels: ["low", "medium", "high", "xhigh", "ultra"],
        },
        { slug: "gpt-6.2-sol", supported_reasoning_levels: ["low", "high"] },
      ],
    });
    assert.deepEqual(runner.argvs[0], ["/fake/bin/codex", "--version"]);
    const dumped = JSON.stringify(result);
    assert.equal(dumped.includes("/home/private-user"), false);
    assert.equal(dumped.includes("codex-secret-key"), false);
  });

  it("test_codex_line_fallback_models", async () => {
    const runner = new FakeRunner({
      ...CANNED,
      "debug models": new probe.CommandResult(
        0,
        "gpt-6.2-astra  low | medium | high\nbusiness/gpt-6.2-sol reasoning: low, high\n",
        "",
      ),
    });
    const result = await probe.probe_host("codex", LOCATION.codex, runner.run, 2.5, "cmd.exe");
    const models = result.models as { models_count: number; models: { slug: string }[] };
    assert.equal(models.models_count, 2);
    assert.equal(models.models[1].slug, "gpt-6.2-astra");
  });

  it("test_failed_catalog_command_emits_no_models_and_no_private_text", async () => {
    const runner = new FakeRunner({
      ...CANNED,
      "debug models": new probe.CommandResult(1, "", CODEX_MODELS_ERROR),
    });
    const result = await probe.probe_host("codex", LOCATION.codex, runner.run, 2.5, "cmd.exe");
    assert.deepEqual(result.models, {
      catalog_source: "codex debug models",
      status: "error",
      models_count: null,
      models: [],
    });
    assert.deepEqual(result.probe_errors, ["debug models:error"]);
    const dumped = JSON.stringify(result);
    assert.equal(dumped.includes("private-user"), false);
    assert.equal(dumped.includes("/home/"), false);
  });

  it("test_claude_probe_records_interactive_catalog_source_without_a_model_call", async () => {
    const runner = new FakeRunner({
      "--version": new probe.CommandResult(0, "2.1.201 (Claude Code)", ""),
      "--help": new probe.CommandResult(0, CLAUDE_HELP, ""),
    });
    const result = await probe.probe_host("claude", LOCATION.claude, runner.run, 2.5, "cmd.exe");
    assert.equal(result.version, "2.1.201 (Claude Code)");
    assert.deepEqual(result.subcommands, ["agents", "mcp", "plugin", "update"]);
    assert.deepEqual(result.flags_sample, [
      "--allowed-tools",
      "--allowedTools",
      "--model",
      "--output-format",
      "--print",
    ]);
    assert.deepEqual(result.models, {
      catalog_source: "interactive-or-sdk",
      status: "not-probed",
      models_count: null,
    });
    assert.deepEqual(
      runner.calls.map(([args]) => args),
      [["--version"], ["--help"]],
    );
  });

  it("test_missing_binary_is_graceful_and_runs_nothing", async () => {
    for (const name of probe.HOSTS) {
      const runner = new FakeRunner({});
      const result = await probe.probe_host(name, null, runner.run, 2.5, "cmd.exe");
      assert.deepEqual(
        result,
        {
          installed: false,
          command_name: null,
          version: null,
          subcommands: [],
          flags_sample: [],
          models: {
            catalog_source: probe.CATALOG_SOURCE[name],
            status: "unavailable",
            models_count: null,
          },
          probe_errors: ["not-installed"],
        },
        name,
      );
      assert.deepEqual(runner.calls, []);
    }
  });

  it("test_timeout_from_runner_is_graceful", async () => {
    const runner = new FakeRunner({
      "--version": new probe.CommandTimeoutError("claude", 2.5, null, Buffer.from("partial")),
      "--help": new probe.CommandResult(null, "", "", true),
    });
    const snapshot = await probe.probe_all({
      run: runner.run,
      locate: (name) => (name === "claude" ? LOCATION.claude : null),
      config_paths: [ABSENT_CONFIG],
    });
    const claude = (snapshot.hosts as Record<string, Record<string, unknown>>).claude;
    assert.deepEqual([claude.installed, claude.version], [true, null]);
    assert.deepEqual(claude.probe_errors, ["--version:timeout", "--help:timeout"]);
  });

  it("test_runner_exception_and_budget_exhaustion_are_contained", async () => {
    const runner = new FakeRunner({
      ...CANNED,
      "--version": new Error("C:\\private\\opencode.CMD crashed"),
      "run --help": new probe.CommandResult(0, "", ""),
      models: new probe.CommandResult(0, "", ""),
    });
    const snapshot = await probe.probe_all({
      run: runner.run,
      locate: (name) => (name === "opencode" ? LOCATION.opencode : null),
      config_paths: [ABSENT_CONFIG],
      clock: new FakeClock(1.0).tick,
      budget: 3.0,
    });
    const opencode = (snapshot.hosts as Record<string, Record<string, unknown>>).opencode;
    assert.deepEqual(opencode.probe_errors, [
      "--version:unavailable",
      "run --help:timeout",
      "models:timeout",
    ]);
    assert.deepEqual(runner.calls, [
      [["--version"], 2.0],
      [["--help"], 1.0],
    ]);
    assert.equal(JSON.stringify(snapshot).includes("private"), false);
  });

  it("test_real_subprocess_timeout_does_not_hang_and_stdin_is_closed", async () => {
    const started = performance.now();
    const timedOut = await probe.run_command(
      [process.execPath, "-e", "setTimeout(() => {}, 20000)"],
      0.3,
    );
    assert.ok((performance.now() - started) / 1000 < 3);
    assert.deepEqual(
      [timedOut.timed_out, timedOut.returncode, timedOut.status],
      [true, null, "timeout"],
    );

    const stdinCheck = await probe.run_command(
      [
        process.execPath,
        "-e",
        "const fs=require('node:fs'); const d=fs.readFileSync(0,'utf8'); process.stdout.write(d || 'EMPTY'); console.error('err');",
      ],
      20,
    );
    assert.deepEqual([stdinCheck.returncode, stdinCheck.status], [0, "ok"]);
    assert.ok(stdinCheck.stdout.includes("EMPTY"));
    assert.ok(stdinCheck.stderr.includes("err"));

    const missing = await probe.run_command(
      [path.join(tmp.root, "missing-host.exe"), "--version"],
      1,
    );
    assert.equal(missing.status, "unavailable");
  });
});

describe("ProbeAllTests", () => {
  const tmp = makeTempHelpers();
  beforeEach(tmp.setup);
  afterEach(tmp.teardown);

  it("test_snapshot_shape_is_deterministic_and_secret_free", async () => {
    const cfg = tmp.secretConfig();
    const snapshot = await probe.probe_all({
      run: new FakeRunner().run,
      locate: (name) => LOCATION[name],
      config_paths: [cfg],
    });
    assert.deepEqual(Object.keys(snapshot), [
      "schema_version",
      "platform",
      "is_wsl",
      "hosts",
      "opencode_config",
      "elapsed_ms",
    ]);
    assert.deepEqual(
      [snapshot.schema_version, snapshot.platform, snapshot.is_wsl],
      [1, process.platform, probe.is_wsl()],
    );
    const hosts = snapshot.hosts as Record<string, Record<string, unknown>>;
    assert.deepEqual(Object.keys(hosts), ["opencode", "codex", "claude"]);
    assert.deepEqual(
      new Set(Object.keys(hosts.codex)),
      new Set([
        "installed",
        "command_name",
        "version",
        "subcommands",
        "flags_sample",
        "models",
        "probe_errors",
      ]),
    );
    assert.equal(typeof snapshot.elapsed_ms, "number");
    assert.ok(Number.isInteger(snapshot.elapsed_ms));
    const ocConfig = snapshot.opencode_config as Record<string, unknown>;
    assert.equal(ocConfig.source, "argument");
    assert.deepEqual(ocConfig.missing_limit_context_models, [
      "custom/bad-bool",
      "custom/glm-5.3",
      "openrouter/auto",
    ]);
    const dumped = JSON.stringify(snapshot);
    for (const secret of SECRETS) {
      assert.equal(dumped.includes(secret), false, secret);
    }
    const again = await probe.probe_all({
      run: new FakeRunner().run,
      locate: (name) => LOCATION[name],
      config_paths: [cfg],
    });
    delete snapshot.elapsed_ms;
    delete again.elapsed_ms;
    assert.deepEqual(snapshot, again);
  });

  it("test_explicit_missing_config_reports_missing_without_touching_defaults", async () => {
    const snapshot = await probe.probe_all({
      run: new FakeRunner({}).run,
      locate: () => null,
      config_paths: [ABSENT_CONFIG],
      getDefaultConfigPaths: () => {
        throw new assert.AssertionError({ message: "defaults must not be read" });
      },
    });
    const hosts = snapshot.hosts as Record<string, Record<string, unknown>>;
    const ocConfig = snapshot.opencode_config as Record<string, unknown>;
    assert.equal(hosts.claude.installed, false);
    assert.equal(ocConfig.source, "argument");
    assert.deepEqual([ocConfig.found, ocConfig.status], [false, "missing"]);
  });

  it("test_probe_failure_in_one_host_does_not_break_the_snapshot", async () => {
    const bases = probe.HOSTS.map((name) => probe._base(LOCATION[name], probe.CATALOG_SOURCE[name]));
    let idx = 0;
    const snapshot = await probe.probe_all({
      run: new FakeRunner().run,
      locate: (name) => LOCATION[name],
      config_paths: [ABSENT_CONFIG],
      probeHost: async () => {
        const call = idx++;
        if (call === 0) throw new Error("boom /private");
        return bases[call];
      },
    });
    const hosts = snapshot.hosts as Record<string, Record<string, unknown>>;
    assert.deepEqual(hosts.opencode.probe_errors, ["probe-failed"]);
    assert.equal(hosts.codex.installed, true);
    assert.equal(JSON.stringify(snapshot).includes("/private"), false);
  });

  it("test_main_writes_one_json_snapshot_with_a_fixture_config_and_exits_zero", async () => {
    const chunks: string[] = [];
    const stream = { write: (s: string) => chunks.push(s) };
    const code = await probe.main(
      [
        "--timeout",
        "1.5",
        "--opencode-config",
        path.join(tmp.root, "absent.json"),
        "--opencode-config",
        tmp.secretConfig(),
      ],
      stream,
      { run: new FakeRunner().run, locate: (name) => LOCATION[name] },
    );
    const text = chunks.join("");
    const snapshot = JSON.parse(text) as Record<string, unknown>;
    assert.equal(code, 0);
    assert.ok(text.startsWith("{\n") && text.endsWith("}\n"));
    const hosts = snapshot.hosts as Record<string, Record<string, unknown>>;
    const ocConfig = snapshot.opencode_config as Record<string, unknown>;
    const providers = ocConfig.providers as Record<
      string,
      { models: Record<string, Record<string, unknown>> }
    >;
    assert.equal(hosts.opencode.version, "1.19.6");
    assert.equal(ocConfig.status, "ok");
    assert.equal(providers.custom.models["glm-5.4"].limit_context, 200000);
    for (const forbidden of SECRETS) {
      assert.equal(text.includes(forbidden), false, forbidden);
    }
    assert.equal(/^[\x00-\x7f]*$/.test(text), true);
  });

  it("test_main_contains_an_unexpected_failure_as_a_json_error", async () => {
    const chunks: string[] = [];
    const stream = { write: (s: string) => chunks.push(s) };
    const code = await probe.main([], stream, {
      probeAll: async () => {
        throw new Error("boom C:\\private\\path");
      },
    });
    const text = chunks.join("");
    const snapshot = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual([code, snapshot.error, snapshot.schema_version], [0, "probe-failed", 1]);
    assert.equal(text.includes("private"), false);
  });
});
