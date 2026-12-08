"""Unit tests for probe_hosts: every host command is mocked; no real CLI, path or secret is used."""
import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

spec = importlib.util.spec_from_file_location("probe_hosts", Path(__file__).with_name("probe_hosts.py"))
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)

OPENCODE_HELP = """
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
"""
OPENCODE_RUN_HELP = """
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
"""
OPENCODE_V2_HELP = """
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
"""
OPENCODE_MODELS = """
opencode/nemotron-3.5-lightning-free
custom/glm-5.4
custom/glm-5.3
custom/business-gpt-6.2-astra
zhipuai-coding-plan/glm-5.4
"""
CODEX_HELP = """
Codex CLI
Usage: codex [OPTIONS] [PROMPT]
Commands:
  exec              Run Codex non-interactively [aliases: e]
  debug             Debugging tools
  apply             Apply the latest diff produced by Codex agent as a `git apply` to your local
                    working tree [aliases: a]
  help              Print this message or the help of the given subcommand(s)
  Arguments:
    [PROMPT]
Options:
  -c, --config <key=value>
  -m, --model <MODEL>
      --profile <PROFILE>
      --removed-flag <X>
"""
CODEX_MODELS_JSON = json.dumps({"models": [
    {"slug": "gpt-6.2-astra", "supported_reasoning_levels": ["low", "medium", "high", "xhigh", "ultra"],
     "display_name": "Astra", "api_key": "codex-secret-key", "base_url": "https://codex-relay.invalid"},
    {"slug": "gpt-6.2-sol", "supported_reasoning_levels": [{"effort": "low"}, {"effort": "high"}, {"effort": "low"}]},
    {"slug": "Business/gpt-6.2-sol", "supported_reasoning_levels": ["low"]},
]})
CODEX_MODELS_ERROR = ('WARNING: proceeding, even though we could not create PATH aliases: CODEX_HOME points to '
                      '"/home/private-user/.codex", but that path does not exist\n'
                      'Error: CODEX_HOME points to "/home/private-user/.codex", but that path does not exist\n')
CLAUDE_HELP = """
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
"""
LOCATION = {
    "opencode": probe.HostLocation("C:\\fake\\opencode.CMD", "opencode.CMD"),
    "codex": probe.HostLocation("/fake/bin/codex", "codex"),
    "claude": probe.HostLocation("/fake/bin/claude.exe", "claude.exe"),
}
ABSENT_CONFIG = "Z:\\no\\such\\opencode.json"
CANNED = {
    ("--version",): probe.CommandResult(0, "1.19.6", ""),
    ("--help",): probe.CommandResult(0, OPENCODE_HELP, ""),
    ("run", "--help"): probe.CommandResult(0, OPENCODE_RUN_HELP, ""),
    ("models",): probe.CommandResult(0, OPENCODE_MODELS, ""),
    ("debug", "models"): probe.CommandResult(0, CODEX_MODELS_JSON, ""),
}
SECRETS = ("sk-super-secret-12345", "tok-secret-999", "private-relay.internal", "secret-bearer-xyz",
           "apiKey", "baseURL", "Authorization", "X-Token", "Private Relay", "@ai-sdk/openai-compatible")
SECRET_CONFIG = """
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
"""


def canned(argv):
    """Drop the executable and cmd.exe wrapper so canned outputs key on the real arguments only."""
    index = 0
    while index < len(argv) and not (argv[index].startswith("--") or argv[index] in ("run", "models", "debug")):
        index += 1
    return tuple(argv[index:])


class FakeRunner:
    def __init__(self, outputs=None):
        self.outputs = CANNED if outputs is None else outputs
        self.calls = []
        self.argvs = []

    def __call__(self, argv, timeout):
        args = canned(argv)
        self.calls.append((args, timeout))
        self.argvs.append(list(argv))
        output = self.outputs[args]
        if isinstance(output, Exception):
            raise output
        return output


class FakeClock:
    def __init__(self, step):
        self.step = step
        self.now = 0.0

    def __call__(self):
        now = self.now
        self.now += self.step
        return now


class StripJsoncTests(unittest.TestCase):
    def test_line_and_block_comments_and_trailing_commas_are_removed(self):
        text = '{\n  // line comment\n  "a": [1, 2, /* block\n     comment */ 3,],\n  "b": {"c": "d" /* tail */, },\n}\n'
        self.assertEqual(json.loads(probe.strip_jsonc(text)), {"a": [1, 2, 3], "b": {"c": "d"}})

    def test_comment_markers_inside_strings_are_preserved(self):
        text = r'{"u": "https://example.invalid/a//b", "esc": "a\" // still string", "c": "/* x */", "p": "C:\\x"}'
        self.assertEqual(json.loads(probe.strip_jsonc(text)),
                         {"u": "https://example.invalid/a//b", "esc": 'a" // still string', "c": "/* x */", "p": "C:\\x"})

    def test_unclosed_block_comment_nested_trailing_commas_and_comma_inside_string(self):
        self.assertEqual(probe.strip_jsonc(""), "")
        self.assertEqual(json.loads(probe.strip_jsonc('{"a": 1} /* never closed')), {"a": 1})
        self.assertEqual(json.loads(probe.strip_jsonc('{"a": 1,} // trailing')), {"a": 1})
        self.assertEqual(json.loads(probe.strip_jsonc('{"a": [[1,2,],{"b": [1,],},],}')),
                         {"a": [[1, 2], {"b": [1]}]})
        self.assertEqual(json.loads(probe.strip_jsonc('{"a": "x, ]", }')), {"a": "x, ]"})


class PositiveNumberTests(unittest.TestCase):
    def test_only_positive_numbers_count(self):
        self.assertEqual([probe.positive_number(v) for v in (200000, 2e5, 0.5)], [200000, 200000, 0.5])
        for value in (True, False, "200000", None, 0, -1, float("inf"), float("nan"), [1]):
            self.assertIsNone(probe.positive_number(value), value)


class TempDirTestCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.readable = self.root / "skills-ok"
        self.readable.mkdir()

    def write(self, name, text):
        path = self.root / name
        path.write_text(text, encoding="utf-8")
        return path

    def secret_config(self):
        text = SECRET_CONFIG.replace("{readable}", json.dumps(str(self.readable)))
        text = text.replace("{missing}", json.dumps(str(self.root / "gone")))
        return self.write("opencode.jsonc", text)


class ConfigTests(TempDirTestCase):
    def test_extracts_providers_limits_missing_list_and_skills_counts(self):
        result = probe.inspect_opencode_config(self.secret_config())
        self.assertEqual((result["found"], result["status"]), (True, "ok"))
        self.assertEqual(set(result), {"found", "status", "providers", "missing_limit_context_models", "skills_paths"})
        models = result["providers"]["custom"]["models"]
        self.assertEqual(models["glm-5.4"], {"has_limit_context": True, "limit_context": 200000,
                                             "has_limit_output": True, "limit_output": 32000})
        absent_limits = {"has_limit_context": False, "limit_context": None, "has_limit_output": False, "limit_output": None}
        self.assertEqual(models["glm-5.3"], absent_limits)
        self.assertEqual(models["bad-bool"], absent_limits)
        self.assertEqual(result["providers"]["openrouter"]["models"]["auto"], absent_limits)
        self.assertEqual(result["missing_limit_context_models"], ["custom/bad-bool", "custom/glm-5.3", "openrouter/auto"])
        self.assertEqual(result["skills_paths"], {"configured_count": 2, "readable_count": 1, "all_readable": False})

    def test_float_and_plain_json_limits(self):
        path = self.write("opencode.json", json.dumps({"provider": {"p": {"models": {
            "m": {"limit": {"context": 1e5, "output": 4096.5}}, "n": {"limit": {}}}}},
            "skills": {"paths": []}}))
        result = probe.inspect_opencode_config(path)
        self.assertEqual(result["providers"]["p"]["models"]["m"], {"has_limit_context": True, "limit_context": 100000,
                                                                  "has_limit_output": True, "limit_output": 4096.5})
        self.assertEqual(result["missing_limit_context_models"], ["p/n"])
        self.assertEqual(result["skills_paths"], {"configured_count": 0, "readable_count": 0, "all_readable": True})

    def test_zero_secret_leak_assertion(self):
        result = probe.inspect_opencode_config(self.secret_config())
        dumped = json.dumps(result)
        for secret in SECRETS:
            self.assertNotIn(secret, dumped)
        for allowed in ("custom", "glm-5.4", "openrouter", "200000"):
            self.assertIn(allowed, dumped)

    def test_refuses_credential_files_without_reading_them(self):
        for name in ("auth.json", ".env", ".env.local", "signing.key"):
            path = self.write(name, '{"apiKey": "sk-super-secret-12345"}')
            result = probe.inspect_opencode_config(path)
            self.assertEqual((result["found"], result["status"]), (False, "refused"), name)
            self.assertNotIn("sk-super-secret-12345", json.dumps(result))
        self.assertFalse(probe.is_credential_file("opencode.jsonc"))

    def test_missing_invalid_and_non_object_inputs(self):
        self.assertEqual(probe.inspect_opencode_config(self.root / "absent.json")["status"], "missing")
        self.assertEqual(probe.inspect_opencode_config(self.root)["status"], "missing")
        self.assertEqual(probe.inspect_opencode_config(self.write("broken.jsonc", "{ not json"))["status"], "invalid")
        self.assertEqual(probe.inspect_opencode_config(self.write("list.json", "[1, 2]"))["status"], "invalid")
        self.assertEqual(probe.inspect_opencode_config(self.root / "absent.json"), probe.empty_config("missing"))

    def test_first_readable_candidate_wins_then_first_informative_failure(self):
        good = self.write("good.jsonc", '{"provider": {"a": {"models": {}}}}')
        self.assertEqual(probe.inspect_opencode_configs([self.root / "absent", good])["providers"], {"a": {"models": {}}})
        broken = self.write("broken.jsonc", "{")
        self.assertEqual(probe.inspect_opencode_configs([self.root / "absent", broken])["status"], "invalid")
        self.assertEqual(probe.inspect_opencode_configs([self.root / "absent"])["status"], "missing")
        self.assertEqual(probe.inspect_opencode_configs([]), probe.empty_config("missing"))

    def test_providers_key_alias_and_skills_list_form(self):
        path = self.write("alias.json", json.dumps({"providers": {"relay": {"models": {"m": {"limit": {"context": 1}}}}},
                                                    "skills": [str(self.root)]}))
        result = probe.inspect_opencode_config(path)
        self.assertEqual(result["providers"]["relay"]["models"]["m"]["limit_context"], 1)
        self.assertEqual(result["skills_paths"], {"configured_count": 1, "readable_count": 1, "all_readable": True})

    def test_default_config_paths_cover_xdg_home_and_wsl_variants(self):
        def under(root, name):
            return str(Path(root) / "opencode" / name) if root == "/xdg" else str(Path(root) / ".config" / "opencode" / name)

        with mock.patch.object(probe, "windows_homes", side_effect=AssertionError("real /mnt/c/Users must not be read")):
            paths = probe.default_config_paths(home="/home/me", env={"XDG_CONFIG_HOME": "/xdg"}, wsl=False)
        self.assertEqual(paths, [under("/xdg", "opencode.jsonc"), under("/xdg", "opencode.json"),
                                 under("/home/me", "opencode.jsonc"), under("/home/me", "opencode.json")])
        with mock.patch.object(probe, "windows_homes", return_value=["/mnt/c/Users/Ann"]):
            paths = probe.default_config_paths(home="/home/me", env={}, wsl=True)
        self.assertEqual(paths, [under("/home/me", "opencode.jsonc"), under("/home/me", "opencode.json"),
                                 under("/mnt/c/Users/Ann", "opencode.jsonc"), under("/mnt/c/Users/Ann", "opencode.json")])
        with mock.patch.object(probe, "windows_homes", side_effect=AssertionError("real users must not be scanned")):
            self.assertEqual(len(probe.default_config_paths(home="/home/me", env={}, wsl=False)), 2)


class ParserTests(unittest.TestCase):
    def test_parse_help_subcommands_for_yargs_clap_and_commander_layouts(self):
        self.assertEqual(probe.parse_help_subcommands(OPENCODE_HELP, "opencode"),
                         ["acp", "completion", "models", "providers", "run", "session"])
        self.assertEqual(probe.parse_help_subcommands(CODEX_HELP, "codex"), ["apply", "debug", "exec", "help"])
        self.assertEqual(probe.parse_help_subcommands(CLAUDE_HELP, "claude"), ["agents", "mcp", "plugin", "update"])
        self.assertEqual(probe.parse_help_subcommands(OPENCODE_RUN_HELP, "opencode"), [])
        self.assertEqual(probe.parse_help_subcommands("Options:\n  --model x\n  run    hidden", "x"), [])
        self.assertEqual(probe.parse_help_subcommands(OPENCODE_HELP, "opencode", limit=3), ["acp", "completion", "models"])

    def test_parse_help_subcommands_accepts_subcommands_heading_for_opencode_v2(self):
        self.assertEqual(probe.parse_help_subcommands(OPENCODE_V2_HELP, "opencode"),
                         ["models", "run", "serve", "session", "upgrade"])
        self.assertEqual(probe.parse_help_subcommands("Subcommands:\n  serve   start server\n"), ["serve"])

    def test_subcommands_are_deduped_sorted_and_capped(self):
        text = "Commands:\n" + "\n".join(f"  cmd{i:02d}   description" for i in range(80)) + "\n  cmd00   again\n"
        self.assertEqual(len(probe.parse_help_subcommands(text)), probe.MAX_ITEMS)
        self.assertEqual(probe.parse_help_subcommands(text, limit=5), [f"cmd{i:02d}" for i in range(5)])

    def test_flags_sample_keeps_only_watched_flags_that_still_exist(self):
        text = OPENCODE_HELP + "\n" + OPENCODE_RUN_HELP
        self.assertEqual(probe.flags_sample(text, ("--dir", "--format", "--model", "--removed", "--auto")),
                         ["--auto", "--dir", "--format", "--model"])
        self.assertEqual(probe.flags_sample(CODEX_HELP, ("--config", "--profile", "--json")), ["--config", "--profile"])
        self.assertEqual(probe.parse_help_flags("-m, --model <MODEL>\n--allowedTools, --allowed-tools <tools...>"),
                         ["--allowed-tools", "--allowedTools", "--model"])

    def test_parse_opencode_models_keeps_provider_model_ids_only(self):
        text = OPENCODE_MODELS + "\nLoaded https://models.dev/api.json sk-live-secret custom/glm-5.4 plain done.\n"
        parsed = probe.parse_opencode_models(text)
        self.assertEqual(parsed, {"models_count": 5, "models": sorted(OPENCODE_MODELS.split()),
                                  "providers": ["custom", "opencode", "zhipuai-coding-plan"]})
        dumped = json.dumps(parsed)
        self.assertNotIn("sk-live-secret", dumped)
        self.assertNotIn("models.dev", dumped)
        self.assertEqual(probe.parse_opencode_models("a/b\nc/d", limit=1),
                         {"models_count": 2, "models": ["a/b"], "providers": ["a", "c"]})
        self.assertEqual(probe.parse_opencode_models(""), {"models_count": 0, "models": [], "providers": []})

    def test_parse_codex_models_keeps_only_slug_and_levels_from_json(self):
        parsed = probe.parse_codex_models("WARNING: proceed\n" + CODEX_MODELS_JSON)
        self.assertEqual(parsed, {"models_count": 3, "models": [
            {"slug": "Business/gpt-6.2-sol", "supported_reasoning_levels": ["low"]},
            {"slug": "gpt-6.2-astra", "supported_reasoning_levels": ["low", "medium", "high", "xhigh", "ultra"]},
            {"slug": "gpt-6.2-sol", "supported_reasoning_levels": ["low", "high"]}]})
        dumped = json.dumps(parsed)
        self.assertNotIn("codex-secret-key", dumped)
        self.assertNotIn("codex-relay.invalid", dumped)
        self.assertEqual(probe.parse_codex_models(CODEX_MODELS_JSON, limit=2)["models_count"], 3)

    def test_parse_codex_models_keeps_rows_with_slug_and_drops_the_rest(self):
        text = json.dumps({"result": {"data": [
            {"slug": "gpt-6.2-sol", "supported_reasoning_levels": [{"effort": "high"}, {"effort": "low"}, "low"]},
            {"display_name": "no slug"},
            {"slug": "has colon:", "supported_reasoning_levels": ["low"]},
            {"slug": "bare"}]}})
        self.assertEqual(probe.parse_codex_models(text), {"models_count": 2, "models": [
            {"slug": "bare", "supported_reasoning_levels": []},
            {"slug": "gpt-6.2-sol", "supported_reasoning_levels": ["high", "low"]}]})

    def test_parse_codex_models_line_fallback_skips_noise(self):
        text = 'Error: CODEX_HOME points to "/home/private-user/.codex", but that path does not exist\n' \
               'gpt-6.2-astra  low | medium | high\nbusiness/gpt-6.2-sol reasoning: low, high\n'
        parsed = probe.parse_codex_models(text)
        self.assertEqual(parsed["models"], [
            {"slug": "business/gpt-6.2-sol", "supported_reasoning_levels": ["low", "high"]},
            {"slug": "gpt-6.2-astra", "supported_reasoning_levels": ["low", "medium", "high"]}])
        self.assertNotIn("private-user", json.dumps(parsed))
        self.assertEqual(probe.parse_codex_models(""), {"models_count": 0, "models": []})

    def test_sanitize_line_strips_ansi_and_urls_and_skips_blank_lines(self):
        text = "\x1b[32m  \x1b[0m\n\x1b[1mcodex-cli\x1b[0m 0.174.0\nWARNING: /home/private-user/.codex\n"
        self.assertEqual(probe.sanitize_line(text), "codex-cli 0.174.0")
        self.assertIsNone(probe.sanitize_line("See https://relay.internal/v1/update\n"))
        self.assertEqual(probe.sanitize_line("See https://relay.internal/v1/update\n2.1.201 (Claude Code)"),
                         "2.1.201 (Claude Code)")
        self.assertEqual(probe.sanitize_line("https://only.invalid/url\n2.1.201 (Claude Code)"), "2.1.201 (Claude Code)")
        self.assertEqual(probe.sanitize_line("opencode\nUpdate available\n1.19.6\n"), "1.19.6")
        self.assertIsNone(probe.sanitize_line("codex-cli\n"))
        self.assertIsNone(probe.sanitize_line(""))
        self.assertIsNone(probe.sanitize_line("   \n\t\n"))
        self.assertEqual(len(probe.sanitize_line("1." * 500)), probe.MAX_TEXT)


class DiscoveryTests(TempDirTestCase):
    def test_find_host_prefers_which_candidates_in_order(self):
        asked = []

        def which(candidate):
            asked.append(candidate)
            return "/fake/bin/codex.exe" if candidate == "codex.exe" else None

        found = probe.find_host("codex", which=which, wsl=False)
        self.assertEqual(found, probe.HostLocation("/fake/bin/codex.exe", "codex.exe"))
        self.assertEqual((found.program, asked), ("codex", ["codex", "codex.exe"]))
        self.assertIsNone(probe.find_host("claude", which={}.get, wsl=False))
        self.assertEqual(probe.find_host("claude", which={"claude.exe": "/fake/bin/claude.exe"}, wsl=False),
                         probe.HostLocation("/fake/bin/claude.exe", "claude.exe"))
        mapping = probe.find_host("opencode", which={"opencode": "/npm/opencode.CMD"}, wsl=False)
        self.assertEqual((mapping.command_name, mapping.program), ("opencode.CMD", "opencode"))
        self.assertEqual(probe.find_host("claude", which={"claude.cmd": "/npm/claude.cmd"}, wsl=False),
                         probe.HostLocation("/npm/claude.cmd", "claude.cmd"))

    def test_find_host_uses_windows_user_fallbacks_under_wsl(self):
        shim = self.root / "AppData" / "Roaming" / "npm" / "opencode.cmd"
        shim.parent.mkdir(parents=True)
        shim.write_text("@echo off", encoding="utf-8")
        with mock.patch.object(probe, "windows_homes", return_value=[str(self.root)]):
            found = probe.find_host("opencode", which={}.get, wsl=True)
            self.assertEqual((str(Path(found.command)), found.command_name), (str(shim), "opencode.cmd"))
            self.assertIsNone(probe.find_host("claude", which={}.get, wsl=True))
        self.assertIsNone(probe.find_host("opencode", which={}.get, wsl=False))

    def test_windows_homes_derive_from_userprofile_and_users_glob(self):
        with mock.patch.object(probe.glob, "glob", return_value=["/mnt/c/Users/Public", "/mnt/c/Users/Ann", "/mnt/c/Users/Default"]):
            self.assertEqual(probe.windows_homes({"USERPROFILE": "C:\\Users\\Ann"}), ["/mnt/c/Users/Ann"])
            self.assertEqual(probe.windows_homes({}), ["/mnt/c/Users/Ann"])
            self.assertEqual(probe.windows_homes({"USERPROFILE": "D:\\People\\Bo"}), ["/mnt/d/People/Bo", "/mnt/c/Users/Ann"])

    def test_to_wsl_path(self):
        self.assertEqual(probe.to_wsl_path("C:\\Users\\Ann"), "/mnt/c/Users/Ann")
        self.assertEqual(probe.to_wsl_path("D:/People/Bo"), "/mnt/d/People/Bo")
        self.assertEqual(probe.to_wsl_path("relative\\path"), "relative/path")

    def test_cmd_exe_and_build_argv_wrap_cmd_shims_only(self):
        self.assertEqual(probe.build_argv(LOCATION["opencode"], ["--version"], "cmd.exe"),
                         ["cmd.exe", "/d", "/c", LOCATION["opencode"].command, "--version"])
        self.assertEqual(probe.build_argv(probe.HostLocation("/npm/opencode.BAT", "opencode.BAT"), ["models"], "cmd.exe"),
                         ["cmd.exe", "/d", "/c", "/npm/opencode.BAT", "models"])
        self.assertEqual(probe.build_argv(LOCATION["codex"], ["debug", "models"], "cmd.exe"),
                         ["/fake/bin/codex", "debug", "models"])
        self.assertEqual(LOCATION["opencode"].program, "opencode")
        with mock.patch.object(sys, "platform", "win32"), mock.patch.dict(probe.os.environ, {"COMSPEC": "C:\\\\x\\\\cmd.exe"}):
            self.assertEqual(probe.cmd_exe(), "C:\\\\x\\\\cmd.exe")
        with mock.patch.object(sys, "platform", "win32"), mock.patch.dict(probe.os.environ, {}, clear=True):
            self.assertEqual(probe.cmd_exe(), "cmd.exe")
        system32 = self.root / "Windows" / "System32"
        system32.mkdir(parents=True)
        (system32 / "cmd.exe").write_bytes(b"")
        with mock.patch.object(sys, "platform", "linux"), mock.patch.object(probe.shutil, "which", return_value=None):
            self.assertEqual(probe.cmd_exe([]), "cmd.exe")
            self.assertEqual(probe.cmd_exe([str(self.root / "Users" / "Ann")]), str(system32 / "cmd.exe"))
        self.assertEqual(probe.is_wsl(), "microsoft" in Path("/proc/version").read_text().lower()
                         if sys.platform.startswith("linux") else False)


class HostProbeTests(TempDirTestCase):
    def test_opencode_probe_collects_version_subcommands_flags_and_models(self):
        run = FakeRunner()
        result = probe.probe_host("opencode", LOCATION["opencode"], run, 2.5, "cmd.exe")
        self.assertEqual((result["installed"], result["command_name"], result["version"]), (True, "opencode.CMD", "1.19.6"))
        self.assertEqual(result["subcommands"], ["acp", "completion", "models", "providers", "run", "session"])
        self.assertEqual(result["flags_sample"],
                         ["--auto", "--continue", "--dir", "--format", "--model", "--session", "--variant"])
        self.assertEqual(result["models"], {
            "catalog_source": "opencode models", "status": "ok", "models_count": 5,
            "models": sorted(OPENCODE_MODELS.split()), "providers": ["custom", "opencode", "zhipuai-coding-plan"]})
        self.assertEqual(result["probe_errors"], [])
        self.assertEqual(run.argvs[0], ["cmd.exe", "/d", "/c", LOCATION["opencode"].command, "--version"])
        self.assertEqual([args for args, _ in run.calls], [("--version",), ("--help",), ("run", "--help"), ("models",)])
        self.assertEqual([timeout for _, timeout in run.calls], [2.5, 2.5, 2.5, None])

    def test_opencode_removed_dir_flag_is_immediately_visible(self):
        without_dir = OPENCODE_RUN_HELP.replace("      --dir          directory to run in, path on remote server if attaching                [string]\n", "")
        run = FakeRunner({**CANNED, ("run", "--help"): probe.CommandResult(0, without_dir, "")})
        result = probe.probe_host("opencode", LOCATION["opencode"], run, 2.5, "cmd.exe")
        self.assertNotIn("--dir", result["flags_sample"])
        self.assertIn("--format", result["flags_sample"])

    def test_codex_probe_parses_debug_models_json(self):
        run = FakeRunner({**CANNED, ("--version",): probe.CommandResult(0, "codex-cli 0.174.0", 'WARNING: "/home/private-user"'),
                          ("--help",): probe.CommandResult(0, CODEX_HELP, "")})
        result = probe.probe_host("codex", LOCATION["codex"], run, 2.5, "cmd.exe")
        self.assertEqual((result["version"], result["command_name"]), ("codex-cli 0.174.0", "codex"))
        self.assertEqual(result["subcommands"], ["apply", "debug", "exec", "help"])
        self.assertEqual(result["flags_sample"], ["--config", "--model", "--profile"])
        self.assertEqual(result["models"], {
            "catalog_source": "codex debug models", "status": "ok", "models_count": 3, "models": [
                {"slug": "Business/gpt-6.2-sol", "supported_reasoning_levels": ["low"]},
                {"slug": "gpt-6.2-astra", "supported_reasoning_levels": ["low", "medium", "high", "xhigh", "ultra"]},
                {"slug": "gpt-6.2-sol", "supported_reasoning_levels": ["low", "high"]}]})
        self.assertEqual(run.argvs[0], ["/fake/bin/codex", "--version"])
        dumped = json.dumps(result)
        self.assertNotIn("/home/private-user", dumped)
        self.assertNotIn("codex-secret-key", dumped)

    def test_codex_line_fallback_models(self):
        run = FakeRunner({**CANNED, ("debug", "models"): probe.CommandResult(
            0, "gpt-6.2-astra  low | medium | high\nbusiness/gpt-6.2-sol reasoning: low, high\n", "")})
        result = probe.probe_host("codex", LOCATION["codex"], run, 2.5, "cmd.exe")
        self.assertEqual(result["models"]["models_count"], 2)
        self.assertEqual(result["models"]["models"][1]["slug"], "gpt-6.2-astra")

    def test_failed_catalog_command_emits_no_models_and_no_private_text(self):
        run = FakeRunner({**CANNED, ("debug", "models"): probe.CommandResult(1, "", CODEX_MODELS_ERROR)})
        result = probe.probe_host("codex", LOCATION["codex"], run, 2.5, "cmd.exe")
        self.assertEqual(result["models"], {"catalog_source": "codex debug models", "status": "error",
                                            "models_count": None, "models": []})
        self.assertEqual(result["probe_errors"], ["debug models:error"])
        dumped = json.dumps(result)
        self.assertNotIn("private-user", dumped)
        self.assertNotIn("/home/", dumped)

    def test_claude_probe_records_interactive_catalog_source_without_a_model_call(self):
        run = FakeRunner({("--version",): probe.CommandResult(0, "2.1.201 (Claude Code)", ""),
                          ("--help",): probe.CommandResult(0, CLAUDE_HELP, "")})
        result = probe.probe_host("claude", LOCATION["claude"], run, 2.5, "cmd.exe")
        self.assertEqual(result["version"], "2.1.201 (Claude Code)")
        self.assertEqual(result["subcommands"], ["agents", "mcp", "plugin", "update"])
        self.assertEqual(result["flags_sample"], ["--allowed-tools", "--allowedTools", "--model", "--output-format", "--print"])
        self.assertEqual(result["models"], {"catalog_source": "interactive-or-sdk", "status": "not-probed", "models_count": None})
        self.assertEqual([args for args, _ in run.calls], [("--version",), ("--help",)])

    def test_missing_binary_is_graceful_and_runs_nothing(self):
        for name in probe.HOSTS:
            run = FakeRunner({})
            result = probe.probe_host(name, None, run, 2.5, "cmd.exe")
            self.assertEqual(result, {"installed": False, "command_name": None, "version": None, "subcommands": [],
                                      "flags_sample": [], "models": {"catalog_source": probe.CATALOG_SOURCE[name],
                                                                     "status": "unavailable", "models_count": None},
                                      "probe_errors": ["not-installed"]}, name)
            self.assertEqual(run.calls, [])

    def test_timeout_from_runner_is_graceful(self):
        run = FakeRunner({("--version",): subprocess.TimeoutExpired("claude", 2.5, stderr=b"partial"),
                          ("--help",): probe.CommandResult(None, "", "", True)})
        snapshot = probe.probe_all(run=run, locate=lambda name: LOCATION["claude"] if name == "claude" else None,
                                   config_paths=[ABSENT_CONFIG])
        claude = snapshot["hosts"]["claude"]
        self.assertEqual((claude["installed"], claude["version"]), (True, None))
        self.assertEqual(claude["probe_errors"], ["--version:timeout", "--help:timeout"])

    def test_runner_exception_and_budget_exhaustion_are_contained(self):
        run = FakeRunner({**CANNED, ("--version",): RuntimeError("C:\\private\\opencode.CMD crashed"),
                          ("run", "--help"): probe.CommandResult(0, "", ""), ("models",): probe.CommandResult(0, "", "")})
        snapshot = probe.probe_all(run=run, locate=lambda name: LOCATION["opencode"] if name == "opencode" else None,
                                   config_paths=[ABSENT_CONFIG], clock=FakeClock(step=1.0), budget=3.0)
        opencode = snapshot["hosts"]["opencode"]
        self.assertEqual(opencode["probe_errors"], ["--version:unavailable", "run --help:timeout", "models:timeout"])
        self.assertEqual(run.calls, [(("--version",), 2.0), (("--help",), 1.0)])
        self.assertNotIn("private", json.dumps(snapshot))

    def test_real_subprocess_timeout_does_not_hang_and_stdin_is_closed(self):
        started = time.perf_counter()
        result = probe.run_command([sys.executable, "-c", "import time; time.sleep(20)"], 0.3)
        self.assertLess(time.perf_counter() - started, 3)
        self.assertEqual((result.timed_out, result.returncode, result.status), (True, None, "timeout"))
        result = probe.run_command([sys.executable, "-c",
                                    "import sys; sys.stdout.write(sys.stdin.read() or 'EMPTY'); print('err', file=sys.stderr)"], 20)
        self.assertEqual((result.returncode, result.status), (0, "ok"))
        self.assertIn("EMPTY", result.stdout)
        self.assertIn("err", result.stderr)
        self.assertEqual(probe.run_command([str(self.root / "missing-host.exe"), "--version"], 1).status, "unavailable")


class ProbeAllTests(TempDirTestCase):
    def test_snapshot_shape_is_deterministic_and_secret_free(self):
        snapshot = probe.probe_all(run=FakeRunner(), locate=LOCATION.get, config_paths=[self.secret_config()])
        self.assertEqual(list(snapshot), ["schema_version", "platform", "is_wsl", "hosts", "opencode_config", "elapsed_ms"])
        self.assertEqual((snapshot["schema_version"], snapshot["platform"], snapshot["is_wsl"]),
                         (1, sys.platform, probe.is_wsl()))
        self.assertEqual(list(snapshot["hosts"]), ["opencode", "codex", "claude"])
        self.assertEqual(set(snapshot["hosts"]["codex"]),
                         {"installed", "command_name", "version", "subcommands", "flags_sample", "models", "probe_errors"})
        self.assertIsInstance(snapshot["elapsed_ms"], int)
        self.assertEqual(snapshot["opencode_config"]["source"], "argument")
        self.assertEqual(snapshot["opencode_config"]["missing_limit_context_models"],
                         ["custom/bad-bool", "custom/glm-5.3", "openrouter/auto"])
        dumped = json.dumps(snapshot)
        for secret in SECRETS:
            self.assertNotIn(secret, dumped)
        again = probe.probe_all(run=FakeRunner(), locate=LOCATION.get, config_paths=[self.secret_config()])
        snapshot.pop("elapsed_ms")
        again.pop("elapsed_ms")
        self.assertEqual(snapshot, again)

    def test_explicit_missing_config_reports_missing_without_touching_defaults(self):
        with mock.patch.object(probe, "default_config_paths", side_effect=AssertionError("defaults must not be read")):
            snapshot = probe.probe_all(run=FakeRunner({}), locate=lambda name: None, config_paths=[ABSENT_CONFIG])
        self.assertEqual(snapshot["hosts"]["claude"]["installed"], False)
        self.assertEqual(snapshot["opencode_config"]["source"], "argument")
        self.assertEqual((snapshot["opencode_config"]["found"], snapshot["opencode_config"]["status"]), (False, "missing"))

    def test_probe_failure_in_one_host_does_not_break_the_snapshot(self):
        bases = [probe._base(LOCATION[name], probe.CATALOG_SOURCE[name]) for name in probe.HOSTS]
        with mock.patch.object(probe, "probe_host", side_effect=[RuntimeError("boom /private"), *bases[1:]]):
            snapshot = probe.probe_all(run=FakeRunner(), locate=LOCATION.get, config_paths=[ABSENT_CONFIG])
        self.assertEqual(snapshot["hosts"]["opencode"]["probe_errors"], ["probe-failed"])
        self.assertEqual(snapshot["hosts"]["codex"]["installed"], True)
        self.assertNotIn("/private", json.dumps(snapshot))

    def test_main_writes_one_json_snapshot_with_a_fixture_config_and_exits_zero(self):
        stream = io.StringIO()
        with mock.patch.object(probe, "run_command", FakeRunner()), mock.patch.object(probe, "find_host", LOCATION.get):
            code = probe.main(["--timeout", "1.5", "--opencode-config", str(self.root / "absent.json"),
                               "--opencode-config", str(self.secret_config())], stream)
        text = stream.getvalue()
        snapshot = json.loads(text)
        self.assertEqual(code, 0)
        self.assertTrue(text.startswith("{\n") and text.endswith("}\n"))
        self.assertEqual(snapshot["hosts"]["opencode"]["version"], "1.19.6")
        self.assertEqual(snapshot["opencode_config"]["status"], "ok")
        self.assertEqual(snapshot["opencode_config"]["providers"]["custom"]["models"]["glm-5.4"]["limit_context"], 200000)
        for forbidden in SECRETS:
            self.assertNotIn(forbidden, text)
        self.assertTrue(text.isascii())

    def test_main_contains_an_unexpected_failure_as_a_json_error(self):
        stream = io.StringIO()
        with mock.patch.object(probe, "probe_all", side_effect=RuntimeError("boom C:\\private\\path")):
            code = probe.main([], stream)
        snapshot = json.loads(stream.getvalue())
        self.assertEqual((code, snapshot["error"], snapshot["schema_version"]), (0, "probe-failed", 1))
        self.assertNotIn("private", stream.getvalue())


if __name__ == "__main__":
    unittest.main()
