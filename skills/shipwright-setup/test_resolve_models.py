import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


ROOT = Path(__file__).resolve().parents[2]
HELPER = ROOT / "skills/shipwright-setup/resolve_models.py"
sys.path.insert(0, str(HELPER.parent))
from resolve_models import HOSTS, evaluate_host_health, normalize_host, profile_path, run


def entry(model, connection="native", source="native", **overrides):
    return {
        "catalog_id": model, "model": model, "connection": connection, "source": source,
        "capabilities": ["text", "tools", "worktree-read", "worktree-write"],
        "efforts": ["low", "medium", "high", "ultra"], "independent": True, "isolated_write": True,
        **overrides,
    }


ASTRA = entry("gpt-6.2-astra")
SOL = entry("gpt-6.2-sol")
GLM = entry("glm-5.4", "glm")
RELAY = entry(
    "gpt-6.2-astra", "relay", "trusted-relay", catalog_id="Business/gpt-6.2-astra",
    requested_id="Business/gpt-6.2-astra", effective_ids=["openai/gpt-6.2-astra"],
)
CATALOG = [SOL, ASTRA, GLM]
LIVE = [
    {"slug": "gpt-6.2-astra", "supported_reasoning_levels": ["low", "medium", "high", "xhigh", "ultra"]},
    {"slug": "gpt-6.2-sol", "supported_reasoning_levels": ["low", "medium", "high"]},
]
LOW_ONLY = [{"slug": "gpt-6.2-astra", "supported_reasoning_levels": ["low", "medium", "high"]}]
SOL_ONLY = [{"slug": "gpt-6.2-sol", "supported_reasoning_levels": ["low", "medium", "high"]}]
SECRET = "sk-secret-value"
PRIVATE = "https://private.internal/v1"
SECRETS = {
    "apiKey": SECRET, "api_key": SECRET, "token": SECRET, "secret": SECRET, "password": SECRET,
    "authorization": "Bearer " + SECRET, "baseURL": PRIVATE, "base_url": PRIVATE, "endpoint": PRIVATE,
    "url": PRIVATE, "headers": {"x-api-key": SECRET},
}


def receipt(model, status, effort="ultra", side_effects="none", effective_id=None):
    return {
        "catalog_id": model["catalog_id"], "requested_id": model["requested_id"],
        "connection": model["connection"], "effort": effort, "status": status,
        "side_effects": side_effects, "effective_id": effective_id,
    }


def codes(result):
    return [warning["code"] for warning in result["warnings"]]


class HostHealthTest(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = profile_path("codex", Path(self.temp.name))

    def cli(self, action, request, expected_exit=0):
        process = subprocess.run(
            [sys.executable, str(HELPER), action, "--settings", str(self.path)],
            input=json.dumps(request), text=True, capture_output=True, check=False,
        )
        self.assertEqual(process.returncode, expected_exit, process.stderr)
        return json.loads(process.stdout)

    def step(self, host="codex", **overrides):
        return run({"host": host, "needs": [], **overrides}, self.path)

    def worker(self, host="codex", role="planning", entries=CATALOG, **overrides):
        return run({
            "host": host, "role": role, "worker_tool": True,
            "catalog": {"status": "ok", "entries": entries}, **overrides,
        }, self.path)

    def assert_no_secrets(self, text):
        self.assertNotIn(SECRET, text)
        self.assertNotIn("private.internal", text)

    def test_without_host_health_the_legacy_shape_is_unchanged(self):
        legacy = {"status": "setup-required", "missing": ["local"], "gaps": []}
        self.assertEqual(run({"host": "codex", "needs": ["local"]}, self.path), legacy)
        self.assertEqual(self.cli("check", {"host": "codex", "needs": ["local"]}), legacy)
        self.assertEqual(self.cli("check", {"host": "codex", "needs": ["local"], "strict_host_health": True}), legacy)
        ready = {"host": "opencode", "needs": ["local"], "observed": {"local": True}}
        self.assertEqual(run(ready, self.path), {"status": "ready", "missing": [], "gaps": []})
        self.assertEqual(set(self.cli("check", ready)), {"status", "missing", "gaps"})
        for host in ("codex", "opencode", "claude", "cursor"):
            for result in (self.worker(host), self.worker(host, "speech")):
                self.assertTrue({"status", "selection", "reason"} >= set(result), result)
                self.assertNotIn("warnings", result)
                self.assertNotIn("host_health", result)
                self.assertNotIn("remediation", result)

    def test_opencode_custom_provider_limits_and_skills_paths(self):
        missing = self.step("opencode", host_health={"custom_provider": True})
        self.assertEqual(codes(missing), ["opencode_missing_limit_context"])
        self.assertEqual(missing["status"], "ready")
        self.assertEqual(missing["host_health"], {"status": "warning", "checks": {"limit_context_ok": False}})
        self.assertNotIn("remediation", missing)
        self.assertEqual(set(missing["warnings"][0]), {"code", "message", "remediation"})
        self.assertIn("limit.context", missing["warnings"][0]["remediation"])
        self.assertIn("1000000", missing["warnings"][0]["remediation"])
        for value in (0, -5, True, "1000000", float("nan")):
            result = self.step("opencode", host_health={"custom_provider": True, "limit_context": value})
            self.assertEqual(codes(result), ["opencode_missing_limit_context"], value)
        self.assertEqual(self.step("opencode", host_health={"custom_provider": False})["host_health"], {
            "status": "ready", "checks": {},
        })
        strict = self.step("opencode", host_health={"custom_provider": True, "strict": True})
        self.assertEqual(strict["status"], "setup-required")
        self.assertEqual(strict["host_health"]["status"], "setup-required")
        self.assertEqual(strict["remediation"], [warning["remediation"] for warning in strict["warnings"]])
        self.assertEqual((strict["missing"], strict["gaps"]), ([], []))
        top = self.step("opencode", host_health={"custom_provider": True}, strict_host_health=True)
        self.assertEqual((top["status"], top["host_health"]["status"]), ("setup-required", "setup-required"))
        relaxed = self.step("opencode", host_health={"custom_provider": True, "strict": False}, strict_host_health=False)
        self.assertEqual(relaxed["status"], "ready")

    def test_opencode_healthy_custom_provider_and_unreadable_skills_paths(self):
        healthy = self.step("opencode", host_health={
            "custom_provider": True, "limit_context": 1000000, "limit_output": 32000, "skills_paths_readable": True,
        })
        self.assertEqual(healthy["status"], "ready")
        self.assertEqual(healthy["warnings"], [])
        self.assertEqual(healthy["host_health"], {"status": "ready", "checks": {
            "limit_context_ok": True, "limit_output_ok": True, "skills_paths_readable": True,
        }})
        self.assertNotIn("remediation", healthy)
        self.assertEqual(codes(self.step("opencode", host_health={
            "custom_provider": True, "limit_context": 1000000, "skills_paths_readable": False,
        })), ["opencode_skills_path_unreadable"])
        unreadable = self.step("opencode", host_health={"custom_provider": True, "limit_context": 1000000,
                                                        "skills_paths_readable": False})
        self.assertEqual(unreadable["status"], "ready")
        self.assertEqual(unreadable["host_health"], {"status": "warning", "checks": {
            "limit_context_ok": True, "skills_paths_readable": False,
        }})
        strict = self.step("opencode", host_health={"skills_paths_readable": False, "strict": True})
        self.assertEqual(strict["status"], "setup-required")
        self.assertEqual(codes(strict), ["opencode_skills_path_unreadable"])
        for value in (0, -1, False):
            bad = self.step("opencode", host_health={"custom_provider": True, "limit_context": 1000000, "limit_output": value})
            self.assertEqual(codes(bad), ["opencode_invalid_limit_output"], value)
            self.assertEqual(bad["host_health"]["checks"]["limit_output_ok"], False)
        worker = self.worker("opencode", host_health={"custom_provider": True, "strict": True})
        self.assertEqual((worker["status"], worker["reason"]), ("setup-required", "host-health-failed"))
        self.assertNotIn("selection", worker)
        self.assertEqual(codes(worker), ["opencode_missing_limit_context"])

    def test_codex_live_catalog_accepts_a_supported_model_and_effort(self):
        healthy = self.worker(host_health={"live_models": LIVE, "codex_home_matches_host": True})
        self.assertEqual(healthy["status"], "selected")
        self.assertEqual(healthy["selection"]["requested_id"], "gpt-6.2-astra")
        self.assertEqual(healthy["selection"]["effort"], "ultra")
        self.assertEqual(healthy["warnings"], [])
        self.assertEqual(healthy["host_health"], {"status": "ready", "checks": {
            "codex_model_in_live_catalog": True, "codex_effort_supported": True, "codex_home_matches_host": True,
        }})
        self.assertNotIn("remediation", healthy)
        as_map = self.worker(host_health={"live_models": {row["slug"]: row["supported_reasoning_levels"] for row in LIVE}})
        self.assertEqual(as_map["warnings"], [])
        explicit = self.worker(host_health={"live_models": LIVE, "requested_id": "gpt-6.2-sol", "effort": "high"})
        self.assertEqual(explicit["host_health"]["checks"], {"codex_model_in_live_catalog": True, "codex_effort_supported": True})
        strict = self.worker(host_health={"live_models": LIVE, "codex_home_matches_host": True, "strict": True})
        self.assertEqual((strict["status"], strict["warnings"]), ("selected", []))
        step = self.step(host_health={"live_models": LIVE, "requested_id": "gpt-6.2-astra", "effort": "xhigh"})
        self.assertEqual((step["status"], step["warnings"]), ("ready", []))

    def test_codex_illegal_effort_is_intercepted_before_dispatch(self):
        blocked = self.worker(host_health={"live_models": LOW_ONLY})
        self.assertEqual(blocked["status"], "setup-required")
        self.assertEqual(blocked["reason"], "codex_effort_unsupported")
        self.assertNotIn("selection", blocked)
        self.assertEqual(codes(blocked), ["codex_effort_unsupported"])
        self.assertEqual(blocked["host_health"], {"status": "setup-required", "checks": {
            "codex_model_in_live_catalog": True, "codex_effort_supported": False,
        }})
        self.assertEqual(blocked["remediation"], [blocked["warnings"][0]["remediation"]])
        self.assertIn("ultra", blocked["warnings"][0]["message"])
        explicit = self.worker(host_health={"live_models": LIVE, "selected_effort": "max"})
        self.assertEqual((explicit["reason"], codes(explicit)), ("codex_effort_unsupported", ["codex_effort_unsupported"]))
        relay_live = [{"slug": "Business/gpt-6.2-astra", "supported_reasoning_levels": ["low", "medium", "high"]}]
        retry = self.worker(entries=[RELAY, SOL], attempts=[receipt(RELAY, "timeout")], host_health={"live_models": relay_live})
        self.assertEqual((retry["status"], retry["reason"]), ("setup-required", "codex_effort_unsupported"))
        self.assertNotIn("selection", retry)
        self.assertEqual(retry["receipt"]["requested_id"], "Business/gpt-6.2-astra")
        step = self.step(host_health={"live_models": LOW_ONLY, "requested_id": "gpt-6.2-astra", "effort": "ultra"})
        self.assertEqual((step["status"], codes(step)), ("ready", ["codex_effort_unsupported"]))
        self.assertNotIn("remediation", step)
        self.assertEqual(step["host_health"]["status"], "warning")
        strict = self.step(host_health={"live_models": LOW_ONLY, "requested_id": "gpt-6.2-astra", "effort": "ultra",
                                         "strict": True})
        self.assertEqual(strict["status"], "setup-required")
        self.assertEqual(strict["host_health"]["status"], "setup-required")
        self.assertEqual(strict["remediation"], [strict["warnings"][0]["remediation"]])

    def test_codex_unknown_model_and_home_mismatch(self):
        unknown = self.worker(host_health={"live_models": SOL_ONLY})
        self.assertEqual((unknown["status"], unknown["reason"]), ("setup-required", "effort-or-model-not-in-live-catalog"))
        self.assertNotIn("selection", unknown)
        self.assertEqual(codes(unknown), ["codex_model_not_in_live_catalog"])
        self.assertEqual(unknown["host_health"], {"status": "setup-required", "checks": {"codex_model_in_live_catalog": False}})
        self.assertIn("gpt-6.2-astra", unknown["warnings"][0]["message"])
        empty = self.worker(host_health={"live_models": []})
        self.assertEqual(codes(empty), ["codex_model_not_in_live_catalog"])
        explicit = self.worker(host_health={"live_models": LIVE, "selected_model": "gpt-6.2-unknown"})
        self.assertEqual(explicit["reason"], "effort-or-model-not-in-live-catalog")
        step = self.step(host_health={"live_models": LIVE, "requested_id": "gpt-6.2-unknown"})
        self.assertEqual((step["status"], codes(step)), ("ready", ["codex_model_not_in_live_catalog"]))
        strict = self.step(host_health={"live_models": LIVE, "requested_id": "gpt-6.2-unknown", "strict": True})
        self.assertEqual((strict["status"], strict["host_health"]["status"]), ("setup-required", "setup-required"))
        self.assertEqual(self.step(host_health={"live_models": LIVE, "requested_id": "gpt-6.2-unknown"},
                                   strict_host_health=True)["status"], "setup-required")
        limited = run({"host": "codex", "needs": ["local"], "observed": {"local": False}, "host_health": {
            "live_models": LIVE, "requested_id": "gpt-6.2-unknown",
        }}, self.path)
        self.assertEqual((limited["status"], limited["gaps"]), ("limited", ["local"]))

        mismatch = self.worker(host_health={"codex_home_matches_host": False})
        self.assertEqual(mismatch["status"], "selected")
        self.assertEqual(mismatch["selection"]["requested_id"], "gpt-6.2-astra")
        self.assertEqual(codes(mismatch), ["codex_home_mismatch"])
        self.assertEqual(mismatch["host_health"], {"status": "warning", "checks": {"codex_home_matches_host": False}})
        self.assertNotIn("remediation", mismatch)
        strict = self.worker(host_health={"codex_home_matches_host": False, "strict": True})
        self.assertEqual((strict["status"], strict["reason"]), ("setup-required", "host-health-failed"))
        self.assertNotIn("selection", strict)
        self.assertEqual(strict["remediation"], [strict["warnings"][0]["remediation"]])
        self.assertEqual(self.worker(host_health={"codex_home_matches_host": False}, strict_host_health=True)["reason"],
                         "host-health-failed")
        self.assertEqual(self.worker(host_health={"codex_home_matches_host": True})["warnings"], [])

    def test_claude_model_availability_and_agent_tool(self):
        health = {"supported_models": ["glm-5.4", "glm-5.3"], "agent_tool_ready": True}
        healthy = self.worker("claude", "implementation", [GLM], host_health=health)
        self.assertEqual(healthy["status"], "selected")
        self.assertEqual(healthy["selection"]["requested_id"], "glm-5.4")
        self.assertEqual(healthy["warnings"], [])
        self.assertEqual(healthy["host_health"], {"status": "ready", "checks": {
            "claude_model_available": True, "agent_tool_ready": True,
        }})
        explicit = self.worker("claude", "implementation", [GLM], host_health={
            "supported_models": ["glm-5.4"], "selected_model": "glm-5.4",
        })
        self.assertEqual(explicit["warnings"], [])
        self.assertEqual(explicit["host_health"]["checks"], {"claude_model_available": True})
        unavailable = self.worker("claude", "implementation", [GLM], host_health={
            "supported_models": ["some-other-model"], "agent_tool_ready": True,
        })
        self.assertEqual(unavailable["status"], "selected")
        self.assertEqual(codes(unavailable), ["claude_model_unavailable"])
        self.assertEqual(unavailable["host_health"], {"status": "warning", "checks": {
            "claude_model_available": False, "agent_tool_ready": True,
        }})
        self.assertIn("glm-5.4", unavailable["warnings"][0]["message"])
        strict = self.worker("claude", "implementation", [GLM], host_health={
            "supported_models": ["some-other-model"], "agent_tool_ready": True, "strict": True,
        })
        self.assertEqual((strict["status"], strict["reason"]), ("setup-required", "host-health-failed"))
        self.assertNotIn("selection", strict)
        self.assertEqual(strict["remediation"], [strict["warnings"][0]["remediation"]])
        tool = self.worker("claude", "implementation", [GLM], host_health={
            "supported_models": ["glm-5.4"], "agent_tool_ready": False,
        })
        self.assertEqual((tool["status"], codes(tool)), ("selected", ["claude_agent_tool_unavailable"]))
        self.assertEqual(tool["host_health"]["checks"], {"claude_model_available": True, "agent_tool_ready": False})
        both = self.worker("claude", "implementation", [GLM], host_health={
            "supported_models": [], "agent_tool_ready": False, "strict": True,
        })
        self.assertEqual((both["status"], codes(both)), ("setup-required", ["claude_model_unavailable", "claude_agent_tool_unavailable"]))
        step = self.step("claude", host_health={"agent_tool_ready": False}, strict_host_health=True)
        self.assertEqual((step["status"], codes(step)), ("setup-required", ["claude_agent_tool_unavailable"]))
        self.assertEqual(self.step("claude", host_health={"supported_models": ["glm-5.4"]})["host_health"], {
            "status": "ready", "checks": {},
        })

    def test_strict_health_never_masks_attempts_that_already_ran(self):
        health = {"codex_home_matches_host": False, "strict": True}
        accepted = self.worker(entries=[RELAY], attempts=[receipt(RELAY, "accepted", effective_id="openai/gpt-6.2-astra")],
                               host_health=health)
        self.assertEqual(accepted["status"], "accepted")
        self.assertEqual(codes(accepted), ["codex_home_mismatch"])
        self.assertNotIn("remediation", accepted)
        reconcile = self.worker(entries=[RELAY], attempts=[receipt(RELAY, "timeout", side_effects="present")], host_health=health)
        self.assertEqual(reconcile["status"], "reconcile")
        self.assertEqual(codes(reconcile), ["codex_home_mismatch"])
        unavailable = self.worker(entries=[entry("foo", independent=False)], host_health={"codex_home_matches_host": False})
        self.assertEqual((unavailable["status"], unavailable["reason"]), ("unavailable", "no-eligible-model"))
        self.assertEqual(unavailable["host_health"]["status"], "warning")
        strict = self.worker(entries=[entry("foo", independent=False)], host_health=health)
        self.assertEqual((strict["status"], strict["reason"]), ("setup-required", "host-health-failed"))
        no_tool = self.worker(worker_tool=False, host_health=health)
        self.assertEqual((no_tool["status"], no_tool["reason"]), ("setup-required", "host-health-failed"))
        empty = self.worker(entries=[], host_health={"codex_home_matches_host": False})
        self.assertEqual((empty["status"], empty["reason"]), ("unavailable", "empty-catalog"))
        strict_empty = self.worker(entries=[], host_health=health)
        self.assertEqual((strict_empty["status"], strict_empty["reason"]), ("setup-required", "host-health-failed"))
        self.assertEqual(strict_empty["host_health"]["status"], "setup-required")
        no_catalog = self.worker(catalog=None, host_health=health)
        self.assertEqual((no_catalog["status"], no_catalog["reason"]), ("setup-required", "empty-catalog"))
        self.assertNotIn("remediation", no_catalog)

    def test_host_health_projects_only_safe_fields_and_never_leaks_secrets(self):
        health = {**SECRETS, "live_models": LIVE, "codex_home_matches_host": True, "custom_provider": False}
        result = self.worker(host_health=health)
        self.assertEqual((result["status"], result["warnings"]), ("selected", []))
        self.assertEqual(result["host_health"], {"status": "ready", "checks": {
            "codex_model_in_live_catalog": True, "codex_effort_supported": True, "codex_home_matches_host": True,
        }})
        self.assert_no_secrets(json.dumps(result))
        warned = self.step("codex", host_health={**SECRETS, "live_models": [], "requested_id": "gpt-6.2-astra"})
        self.assertEqual(codes(warned), ["codex_model_not_in_live_catalog"])
        self.assert_no_secrets(json.dumps(warned))
        self.assert_no_secrets(json.dumps(evaluate_host_health("opencode", {**SECRETS, "custom_provider": True, "strict": True},
                                                              {"status": "ready", "missing": [], "gaps": []})))
        checked = self.cli("check", {"host": "opencode", "needs": [], "host_health": {
            **SECRETS, "custom_provider": True, "limit_context": 1000000,
        }})
        self.assertEqual((checked["status"], checked["warnings"]), ("ready", []))
        self.assert_no_secrets(json.dumps(checked))
        self.assertFalse(self.path.exists())
        saved = self.cli("setup", {"host": "opencode", "needs": ["local"], "observed": {"local": True}, "host_health": {
            **SECRETS, "custom_provider": True, "limit_context": 1000000,
        }})
        self.assertEqual(saved["status"], "ready")
        contents = self.path.read_bytes()
        self.assertIn(b'"key":["opencode","default","capability","local"],"value":true', contents)
        self.assertNotIn(b"host_health", contents)
        self.assertNotIn(b"limit_context", contents)
        self.assertNotIn(SECRET.encode(), contents)
        self.assertNotIn(b"private.internal", contents)
        blocked = self.cli("check", {"host": "codex", "needs": [], "host_health": {
            **SECRETS, "live_models": SOL_ONLY, "requested_id": "gpt-6.2-astra", "strict": True,
        }})
        self.assertEqual((blocked["status"], blocked["host_health"]["status"]), ("setup-required", "setup-required"))
        self.assert_no_secrets(json.dumps(blocked))

    def test_secret_like_values_in_identifier_fields_are_rejected_without_leaking(self):
        for host, health in (
            ("codex", {"requested_id": PRIVATE}), ("codex", {"selected_model": PRIVATE}),
            ("codex", {"effort": PRIVATE}), ("codex", {"selected_effort": PRIVATE}),
            ("codex", {"live_models": [{"slug": PRIVATE, "supported_reasoning_levels": []}]}),
            ("codex", {"live_models": [{"slug": "gpt-6.2-sol", "supported_reasoning_levels": [PRIVATE]}]}),
            ("codex", {"live_models": {PRIVATE: ["low"]}}), ("codex", {"live_models": PRIVATE}),
            ("claude", {"supported_models": [PRIVATE]}), ("claude", {"supported_models": PRIVATE}),
        ):
            with self.assertRaises(ValueError):
                run({"host": host, "needs": [], "host_health": health}, self.path)
            self.assert_no_secrets(json.dumps(self.cli("setup", {"host": host, "needs": ["local"], "observed": {"local": True},
                                                                "host_health": health}, expected_exit=2)))
        self.assertFalse(self.path.exists())

    def test_invalid_host_health_shapes_fail_closed(self):
        for health in (None, [], "ok", 1, True):
            with self.assertRaises(ValueError):
                run({"host": "codex", "needs": [], "host_health": health}, self.path)
            self.assertEqual(self.cli("setup", {"host": "codex", "needs": ["local"], "observed": {"local": True},
                                               "host_health": health}, expected_exit=2), {"status": "invalid-input-or-settings"})
        self.assertFalse(self.path.exists())
        with self.assertRaises(ValueError):
            evaluate_host_health("codex", None, {"status": "ready", "missing": [], "gaps": []})
        weird = self.step("opencode", host_health={"custom_provider": "yes", "limit_context": None, "limit_output": "32000",
                                                   "skills_paths_readable": "true", "strict": "true"})
        self.assertEqual(weird, {"status": "ready", "missing": [], "gaps": [], "warnings": [],
                                 "host_health": {"status": "ready", "checks": {}}})
        other = self.worker("cursor", host_health={"strict": True})
        self.assertEqual((other["status"], other["warnings"], other["host_health"]),
                         ("unavailable", [], {"status": "ready", "checks": {}}))

    def test_agy_alias_normalizes_to_the_antigravity_host_record(self):
        home = Path(self.temp.name)
        self.assertEqual(normalize_host("agy"), "antigravity")
        self.assertEqual(normalize_host("antigravity"), "antigravity")
        self.assertEqual({normalize_host(host) for host in ("codex", "opencode", "claude", "cursor")},
                         {"codex", "opencode", "claude", "cursor"})
        self.assertEqual((normalize_host(None), normalize_host("")), (None, ""))
        self.assertIn("antigravity", HOSTS)
        self.assertEqual(profile_path("agy", home), home / ".agents" / "shipwright-models.md")
        self.assertEqual(profile_path("antigravity", home), profile_path("opencode", home))
        for host in ("agy", "antigravity"):
            for result in (self.worker(host), self.worker(host, "speech")):
                self.assertTrue({"status", "selection", "reason"} >= set(result), result)
                for key in ("warnings", "host_health", "remediation"):
                    self.assertNotIn(key, result)
            legacy = {"status": "setup-required", "missing": ["local"], "gaps": []}
            self.assertEqual(run({"host": host, "needs": ["local"]}, self.path), legacy)
            self.assertEqual(self.cli("check", {"host": host, "needs": ["local"]}), legacy)
        for host in ("antigrav", "AGY", "Antigravity", " "):
            with self.assertRaises(ValueError):
                run({"host": host, "needs": []}, self.path)
        self.assertEqual(self.cli("check", {"host": "antigrav", "needs": []}, expected_exit=2),
                         {"status": "invalid-input-or-settings"})

    def test_antigravity_opencode_cli_and_worker_agent_checks(self):
        ready = self.step("antigravity", host_health={"opencode_cli_ready": True})
        self.assertEqual(ready, {"status": "ready", "missing": [], "gaps": [], "warnings": [],
                                 "host_health": {"status": "ready", "checks": {"opencode_cli_ready": True}}})
        missing = self.step("agy", host_health={"opencode_cli_ready": False})
        self.assertEqual(codes(missing), ["antigravity_opencode_cli_unavailable"])
        self.assertEqual(missing["status"], "ready")
        self.assertEqual(missing["host_health"], {"status": "warning", "checks": {"opencode_cli_ready": False}})
        self.assertEqual(set(missing["warnings"][0]), {"code", "message", "remediation"})
        self.assertNotIn("remediation", missing)
        self.assertIn("opencode --version", missing["warnings"][0]["remediation"])
        strict = self.step("antigravity", host_health={"opencode_cli_ready": False, "strict": True})
        self.assertEqual((strict["status"], strict["host_health"]["status"]), ("setup-required", "setup-required"))
        self.assertEqual(strict["remediation"], [strict["warnings"][0]["remediation"]])
        self.assertEqual((strict["missing"], strict["gaps"]), ([], []))
        self.assertEqual(self.step("agy", host_health={"opencode_cli_ready": False}, strict_host_health=True)["status"],
                         "setup-required")
        expected = self.step("antigravity", host_health={"worker_agent": "opencode"})
        self.assertEqual(expected["warnings"], [])
        self.assertEqual(expected["host_health"], {"status": "ready", "checks": {"opencode_worker_configured": True}})
        other = self.step("agy", host_health={"worker_agent": "claude"})
        self.assertEqual(codes(other), ["antigravity_unexpected_worker_agent"])
        self.assertIn("claude", other["warnings"][0]["message"])
        self.assertEqual(other["host_health"], {"status": "warning", "checks": {"opencode_worker_configured": False}})
        self.assertEqual(other["status"], "ready")
        both = self.step("antigravity", host_health={"opencode_cli_ready": False, "worker_agent": "claude", "strict": True})
        self.assertEqual(codes(both), ["antigravity_opencode_cli_unavailable", "antigravity_unexpected_worker_agent"])
        self.assertEqual(both["status"], "setup-required")
        self.assertEqual(self.step("antigravity", host_health={})["host_health"], {"status": "ready", "checks": {}})
        relaxed = self.step("antigravity", host_health={"opencode_cli_ready": False, "strict": False},
                            strict_host_health=False)
        self.assertEqual(relaxed["status"], "ready")

    def test_antigravity_reuses_opencode_compaction_and_skills_checks(self):
        missing = self.step("antigravity", host_health={"opencode_cli_ready": True, "custom_provider": True})
        self.assertEqual(codes(missing), ["opencode_missing_limit_context"])
        self.assertEqual(missing["host_health"], {"status": "warning", "checks": {
            "opencode_cli_ready": True, "limit_context_ok": False,
        }})
        for value in (0, -5, True, "1000000", float("nan"), None):
            result = self.step("agy", host_health={"custom_provider": True, "limit_context": value})
            self.assertEqual(codes(result), ["opencode_missing_limit_context"], value)
        healthy = self.step("antigravity", host_health={
            "opencode_cli_ready": True, "worker_agent": "opencode", "custom_provider": True,
            "limit_context": 1000000, "limit_output": 32000, "skills_paths_readable": True,
        })
        self.assertEqual((healthy["status"], healthy["warnings"]), ("ready", []))
        self.assertEqual(healthy["host_health"], {"status": "ready", "checks": {
            "opencode_cli_ready": True, "opencode_worker_configured": True, "limit_context_ok": True,
            "limit_output_ok": True, "skills_paths_readable": True,
        }})
        self.assertNotIn("remediation", healthy)
        bad_output = self.step("antigravity", host_health={
            "custom_provider": True, "limit_context": 1000000, "limit_output": 0,
        })
        self.assertEqual(codes(bad_output), ["opencode_invalid_limit_output"])
        self.assertEqual(bad_output["host_health"]["checks"]["limit_output_ok"], False)
        unreadable = self.step("agy", host_health={"skills_paths_readable": False})
        self.assertEqual(codes(unreadable), ["opencode_skills_path_unreadable"])
        self.assertEqual(unreadable["status"], "ready")
        built_in = self.step("antigravity", host_health={"custom_provider": False, "opencode_cli_ready": True})
        self.assertEqual(built_in["host_health"], {"status": "ready", "checks": {"opencode_cli_ready": True}})
        strict = self.step("antigravity", host_health={"custom_provider": True, "strict": True})
        self.assertEqual((strict["status"], codes(strict)), ("setup-required", ["opencode_missing_limit_context"]))
        direct = {"status": "ready", "missing": [], "gaps": []}
        evaluate_host_health("antigravity", {"custom_provider": True, "limit_context": 1000000}, direct)
        self.assertEqual(direct, {"status": "ready", "missing": [], "gaps": [], "warnings": [],
                                  "host_health": {"status": "ready", "checks": {"limit_context_ok": True}}})

    def test_antigravity_worker_health_blocks_only_under_strict(self):
        worker = self.worker("antigravity", "implementation", [GLM], host_health={"opencode_cli_ready": False})
        self.assertEqual(worker["status"], "selected")
        self.assertEqual(worker["selection"]["requested_id"], "glm-5.4")
        self.assertEqual(codes(worker), ["antigravity_opencode_cli_unavailable"])
        self.assertEqual(worker["host_health"]["status"], "warning")
        strict = self.worker("agy", "implementation", [GLM], host_health={"opencode_cli_ready": False, "strict": True})
        self.assertEqual((strict["status"], strict["reason"]), ("setup-required", "host-health-failed"))
        self.assertNotIn("selection", strict)
        self.assertEqual(strict["remediation"], [strict["warnings"][0]["remediation"]])
        self.assertEqual(self.worker("antigravity", "implementation", [GLM],
                                     host_health={"worker_agent": "claude"}, strict_host_health=True)["reason"],
                         "host-health-failed")
        compact = self.worker("agy", "implementation", [GLM], host_health={
            "opencode_cli_ready": True, "custom_provider": True, "strict": True,
        })
        self.assertEqual((compact["status"], compact["reason"]), ("setup-required", "host-health-failed"))
        self.assertEqual(codes(compact), ["opencode_missing_limit_context"])
        accepted = self.worker("antigravity", "implementation", [GLM], attempts=[{
            "catalog_id": "glm-5.4", "requested_id": "glm-5.4", "connection": "glm", "effort": "medium",
            "status": "accepted", "side_effects": "none", "effective_id": "glm-5.4",
        }], host_health={"opencode_cli_ready": False, "strict": True})
        self.assertEqual(accepted["status"], "accepted")
        self.assertEqual(codes(accepted), ["antigravity_opencode_cli_unavailable"])
        self.assertNotIn("remediation", accepted)

    def test_antigravity_health_projects_only_safe_fields_and_never_leaks_secrets(self):
        health = {**SECRETS, "opencode_cli_ready": True, "worker_agent": "opencode",
                  "custom_provider": True, "limit_context": 1000000}
        result = self.worker("antigravity", host_health=health)
        self.assertEqual((result["status"], result["warnings"]), ("selected", []))
        self.assertEqual(result["host_health"], {"status": "ready", "checks": {
            "opencode_cli_ready": True, "opencode_worker_configured": True, "limit_context_ok": True,
        }})
        self.assert_no_secrets(json.dumps(result))
        warned = self.cli("check", {"host": "agy", "needs": [], "host_health": {**SECRETS, "opencode_cli_ready": False}})
        self.assertEqual(codes(warned), ["antigravity_opencode_cli_unavailable"])
        self.assert_no_secrets(json.dumps(warned))
        self.assert_no_secrets(json.dumps(evaluate_host_health("antigravity", {
            **SECRETS, "opencode_cli_ready": False, "custom_provider": True, "strict": True,
        }, {"status": "ready", "missing": [], "gaps": []})))
        for bad in (PRIVATE, "", "--opencode", 42, True, ["opencode"], {"name": "opencode"}):
            with self.assertRaises(ValueError):
                run({"host": "agy", "needs": [], "host_health": {"worker_agent": bad}}, self.path)
            self.assert_no_secrets(json.dumps(self.cli("setup", {"host": "agy", "needs": ["local"], "observed": {"local": True},
                                                                 "host_health": {"worker_agent": bad}}, expected_exit=2)))
        self.assertFalse(self.path.exists())
        saved = self.cli("setup", {"host": "agy", "needs": ["local"], "observed": {"local": True}, "host_health": {
            **SECRETS, "opencode_cli_ready": True, "worker_agent": "opencode", "limit_context": 1000000,
        }})
        self.assertEqual(saved["status"], "ready")
        contents = self.path.read_bytes()
        self.assertIn(b'"key":["antigravity","default","capability","local"],"value":true', contents)
        self.assertNotIn(b'"key":["agy"', contents)
        for text in (b"host_health", b"limit_context", b"worker_agent", b"opencode_cli_ready",
                     SECRET.encode(), b"private.internal"):
            self.assertNotIn(text, contents)
        self.assertEqual(self.cli("check", {"host": "antigravity", "needs": ["local"]}), {
            "status": "ready", "missing": [], "gaps": [],
        })
        self.assertEqual(self.cli("check", {"host": "agy", "needs": ["local"]}), {
            "status": "ready", "missing": [], "gaps": [],
        })

    def test_dispatch_policy_project_override_and_ask_human_gate(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(
            "# global settings\n"
            "worker-orchestrator: native\n"
            "worker-agent: codex\n"
            "fallback-policy: auto\n"
            "implementation: gpt-6.2-sol\n",
            encoding="utf-8",
        )
        project = Path(self.temp.name) / "repo" / ".agents" / "shipwright-models.md"
        project.parent.mkdir(parents=True, exist_ok=True)
        project.write_text(
            "# project override\n"
            "worker-orchestrator: orca\n"
            "worker-agent: opencode\n"
            "fallback-policy: ask-human\n"
            "implementation: glm-5.4\n",
            encoding="utf-8",
        )
        sol = entry("gpt-6.2-sol", "native")
        req = {
            "host": "antigravity",
            "role": "implementation",
            "role_line": "implementation",
            "worker_tool": True,
            "catalog": {"status": "ok", "entries": [sol, GLM]},
        }
        selected = run(req, self.path, project_settings=project)
        self.assertEqual(selected["status"], "selected")
        self.assertEqual(selected["dispatch_policy"], {
            "worker_orchestrator": "orca",
            "worker_agent": "opencode",
            "fallback_policy": "ask-human",
        })
        # On rate-limited or timeout under ask-human, stop and ask user instead of auto-retrying or swapping
        for failure in ("rate-limited", "timeout", "unauthorized", "model-unavailable"):
            stopped = run({
                **req,
                "attempts": [{
                    "catalog_id": "gpt-6.2-sol",
                    "requested_id": "gpt-6.2-sol",
                    "connection": "native",
                    "effort": "medium",
                    "status": failure,
                    "side_effects": "none",
                    "effective_id": None,
                }],
            }, self.path, project_settings=project)
            self.assertEqual(stopped["status"], "human-decision-required", failure)
            self.assertEqual(stopped["fallback_policy"], "ask-human", failure)
            self.assertEqual(stopped["reason"], failure)
            self.assertTrue(stopped["next_candidates"], failure)

        # Side effects present still returns reconcile; accepted still returns accepted
        reconcile = run({
            **req,
            "attempts": [{
                "catalog_id": "gpt-6.2-sol",
                "requested_id": "gpt-6.2-sol",
                "connection": "native",
                "effort": "medium",
                "status": "timeout",
                "side_effects": "unknown",
                "effective_id": None,
            }],
        }, self.path, project_settings=project)
        self.assertEqual(reconcile["status"], "reconcile")

        accepted = run({
            **req,
            "attempts": [{
                "catalog_id": "gpt-6.2-sol",
                "requested_id": "gpt-6.2-sol",
                "connection": "native",
                "effort": "medium",
                "status": "accepted",
                "side_effects": "none",
                "effective_id": "gpt-6.2-sol",
            }],
        }, self.path, project_settings=project)
        self.assertEqual(accepted["status"], "accepted")

        # Under auto policy (global file without project override), transient failure retries automatically
        retried = run({
            **req,
            "attempts": [{
                "catalog_id": "gpt-6.2-sol",
                "requested_id": "gpt-6.2-sol",
                "connection": "native",
                "effort": "medium",
                "status": "rate-limited",
                "side_effects": "none",
                "effective_id": None,
            }],
        }, self.path)
        self.assertEqual(retried["status"], "retry")
        self.assertEqual(retried["dispatch_policy"]["fallback_policy"], "auto")

    def test_dispatch_policy_cli_project_settings_and_invalid_values(self):
        project = Path(self.temp.name) / "proj" / ".agents" / "shipwright-models.md"
        project.parent.mkdir(parents=True, exist_ok=True)
        project.write_text("worker-agent: opencode\nfallback-policy: ask-human\n", encoding="utf-8")
        proc = subprocess.run(
            [sys.executable, str(HELPER), "check", "--settings", str(self.path), "--project-settings", str(project)],
            input=json.dumps({"host": "codex", "needs": ["local"]}),
            text=True, capture_output=True, check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = json.loads(proc.stdout)
        self.assertEqual(data["dispatch_policy"], {"worker_agent": "opencode", "fallback_policy": "ask-human"})

        # Reject unknown fallback-policy and URLs/secrets in policy lines
        for bad_line in ("fallback-policy: silently-downgrade\n", f"worker-agent: {PRIVATE}\n"):
            project.write_text(bad_line, encoding="utf-8")
            bad_proc = subprocess.run(
                [sys.executable, str(HELPER), "check", "--settings", str(self.path), "--project-settings", str(project)],
                input=json.dumps({"host": "codex", "needs": ["local"]}),
                text=True, capture_output=True, check=False,
            )
            self.assertEqual(bad_proc.returncode, 2)
            self.assertNotIn("private.internal", bad_proc.stdout)

    def test_host_scoped_policy_explicit_model_priority_and_future_versions(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(
            "fallback-policy: ask-human\n"
            "antigravity.worker-orchestrator: orca\n"
            "antigravity.worker-agent: opencode\n"
            "antigravity.implementation: custom/glm-5.4\n"
            "codex.worker-orchestrator: native\n"
            "codex.worker-agent: codex\n",
            encoding="utf-8",
        )
        sol62 = entry("gpt-6.2-sol", "native")
        sol63 = entry("gpt-6.3-sol", "native")
        astra62 = entry("gpt-6.2-astra", "native")
        astra63 = entry("gpt-6.3-astra", "native")
        custom_glm = entry("glm-5.4", "custom", "native", catalog_id="custom/glm-5.4", requested_id="custom/glm-5.4")

        # Antigravity picks its host-scoped opencode policy AND explicit custom/glm-5.4 over gpt-6.3-sol
        agy_res = run({
            "host": "agy", "role": "implementation", "role_line": "implementation",
            "worker_tool": True, "catalog": {"status": "ok", "entries": [sol62, sol63, custom_glm]},
        }, self.path)
        self.assertEqual(agy_res["status"], "selected")
        self.assertEqual(agy_res["selection"]["catalog_id"], "custom/glm-5.4")
        self.assertEqual(agy_res["dispatch_policy"], {
            "fallback_policy": "ask-human",
            "worker_orchestrator": "orca",
            "worker_agent": "opencode",
        })

        # Codex picks its own native codex policy AND newest gpt-6.3-sol / gpt-6.3-astra dynamically
        codex_impl = run({
            "host": "codex", "role": "implementation", "role_line": "implementation",
            "worker_tool": True, "catalog": {"status": "ok", "entries": [sol62, sol63, custom_glm]},
        }, self.path)
        self.assertEqual(codex_impl["status"], "selected")
        self.assertEqual(codex_impl["selection"]["catalog_id"], "gpt-6.3-sol")
        self.assertEqual(codex_impl["dispatch_policy"], {
            "fallback_policy": "ask-human",
            "worker_orchestrator": "native",
            "worker_agent": "codex",
        })

        codex_plan = run({
            "host": "codex", "role": "planning", "worker_tool": True,
            "catalog": {"status": "ok", "entries": [astra62, astra63, sol63]},
        }, self.path)
        self.assertEqual(codex_plan["status"], "selected")
        self.assertEqual(codex_plan["selection"]["catalog_id"], "gpt-6.3-astra")

    def test_q1_model_capability_priority_and_opencode_tie_breaker(self):
        # Model capability beats agent preference: codex offering gpt-6.2-astra beats opencode offering glm-5.4 for planning
        opencode_glm = entry("glm-5.4", "custom", agent="opencode")
        codex_astra = entry("gpt-6.2-astra", "native", agent="codex")
        res = self.worker("codex", "planning", [opencode_glm, codex_astra])
        self.assertEqual(res["status"], "selected")
        self.assertEqual((res["selection"]["expected_model"], res["selection"]["agent"]), ("gpt-6.2-astra", "codex"))

        # Tie on winning model/tier: opencode wins over codex
        opencode_sol = entry("gpt-6.2-sol", "relay", agent="opencode")
        codex_sol = entry("gpt-6.2-sol", "native", agent="codex")
        tie = self.worker("codex", "implementation", [codex_sol, opencode_sol], planning_model="gpt-6.2-astra")
        self.assertEqual(tie["status"], "selected")
        self.assertEqual((tie["selection"]["expected_model"], tie["selection"]["agent"]), ("gpt-6.2-sol", "opencode"))

        # When opencode is absent, falls back cleanly to another available coding agent
        fallback = self.worker("antigravity", "implementation", [codex_sol], planning_model="gemini-3-neon")
        self.assertEqual((fallback["selection"]["expected_model"], fallback["selection"]["agent"]), ("gpt-6.2-sol", "codex"))

    def test_q2_q3_role_ranking_and_planning_not_equal_implementation(self):
        opus = entry("claude-opus-4.6", "anthropic")
        neon = entry("gemini-3-neon", "google")
        gpro = entry("gemini-2.5-pro", "google")
        astra = entry("gpt-6.3-astra", "openai")
        sol = entry("gpt-6.3-sol", "openai")
        glm = entry("glm-5.4", "glm")
        ds = entry("deepseek-flash", "ds")
        other = entry("qwen-3-coder", "other")

        # Planning priority: claude opus > gemini neon > gemini pro > gpt astra > glm > deepseek-flash > other
        self.assertEqual(self.worker("codex", "planning", [other, ds, glm, astra, gpro, neon, opus])["selection"]["expected_model"], "claude-opus-4.6")
        self.assertEqual(self.worker("codex", "planning", [other, ds, glm, astra, gpro, neon])["selection"]["expected_model"], "gemini-3-neon")
        self.assertEqual(self.worker("codex", "planning", [other, ds, glm, astra, gpro])["selection"]["expected_model"], "gemini-2.5-pro")
        self.assertEqual(self.worker("codex", "planning", [other, ds, glm, astra])["selection"]["expected_model"], "gpt-6.3-astra")
        self.assertEqual(self.worker("codex", "planning", [other, ds, glm])["selection"]["expected_model"], "glm-5.4")
        self.assertEqual(self.worker("codex", "planning", [other, ds])["selection"]["expected_model"], "deepseek-flash")
        self.assertEqual(self.worker("codex", "planning", [other])["selection"]["expected_model"], "qwen-3-coder")

        # Implementation: gpt astra is selected when planning used Claude/Gemini (never picks claude/gemini)
        impl_with_opus = self.worker("codex", "implementation", [opus, neon, astra, sol, glm])
        self.assertEqual(impl_with_opus["selection"]["expected_model"], "gpt-6.3-astra")
        self.assertNotIn("gaps", impl_with_opus)

        # Implementation with explicit planning_model=gemini-3-neon also selects gpt astra
        impl_neon_plan = self.worker("antigravity", "implementation", [astra, sol, glm], planning_model="gemini-3-neon")
        self.assertEqual(impl_neon_plan["selection"]["expected_model"], "gpt-6.3-astra")

        # Implementation skips gpt astra and steps down to gpt sol when planning used gpt astra
        impl_astra_plan = self.worker("codex", "implementation", [astra, sol, glm], planning_model="gpt-6.3-astra")
        self.assertEqual(impl_astra_plan["selection"]["expected_model"], "gpt-6.3-sol")

        # Even without explicit planning_model, if catalog has only [astra, sol, glm], planning=astra so impl=sol
        impl_inferred = self.worker("codex", "implementation", [astra, sol, glm])
        self.assertEqual(impl_inferred["selection"]["expected_model"], "gpt-6.3-sol")

        # Without gpt, normal implementation falls through glm -> deepseek-flash -> other (never claude/gemini)
        self.assertEqual(self.worker("codex", "implementation", [opus, neon, ds, glm])["selection"]["expected_model"], "glm-5.4")
        self.assertEqual(self.worker("codex", "implementation", [opus, neon, other, ds])["selection"]["expected_model"], "deepseek-flash")
        self.assertEqual(self.worker("codex", "implementation", [opus, neon, other])["selection"]["expected_model"], "qwen-3-coder")

    def test_q4_single_brand_two_tier_and_single_model_environment(self):
        # Claude-only environment: planning=opus, implementation=sonnet (fallback haiku)
        opus = entry("claude-opus-4.6")
        sonnet = entry("claude-sonnet-4.6")
        haiku = entry("claude-haiku-4.5")
        claude_impl = self.worker("claude", "implementation", [opus, sonnet, haiku])
        self.assertEqual(claude_impl["selection"]["expected_model"], "claude-sonnet-4.6")
        self.assertNotIn("gaps", claude_impl)
        claude_haiku = self.worker("claude", "implementation", [opus, haiku])
        self.assertEqual(claude_haiku["selection"]["expected_model"], "claude-haiku-4.5")

        # Gemini-only environment: planning=neon, implementation=flash (fallback flash-lite)
        neon = entry("gemini-3-neon")
        gflash = entry("gemini-3-flash")
        glite = entry("gemini-2.5-flash-lite")
        self.assertEqual(self.worker("antigravity", "implementation", [neon, gflash, glite])["selection"]["expected_model"], "gemini-3-flash")
        self.assertEqual(self.worker("antigravity", "implementation", [neon, glite])["selection"]["expected_model"], "gemini-2.5-flash-lite")

        # GLM-only environment: planning=glm-5.4 -> impl prefers glm-5.4-flash over glm-5.3
        glm54 = entry("glm-5.4")
        glm54f = entry("glm-5.4-flash")
        glm53 = entry("glm-5.3")
        self.assertEqual(
            self.worker("opencode", "implementation", [glm54, glm54f], planning_model="glm-5.4")["selection"]["expected_model"],
            "glm-5.4-flash",
        )
        self.assertEqual(
            self.worker("opencode", "implementation", [glm54, glm53], planning_model="glm-5.4")["selection"]["expected_model"],
            "glm-5.3",
        )

        # Literally only 1 feasible model in the entire environment -> reuse without deadlock + single-model-environment gap
        sole = self.worker("claude", "implementation", [opus])
        self.assertEqual(sole["status"], "selected")
        self.assertEqual(sole["selection"]["expected_model"], "claude-opus-4.6")
        self.assertEqual(sole["gaps"], ["single-model-environment"])

        sole_astra = self.worker("codex", "implementation", [ASTRA], planning_model="gpt-6.2-astra")
        self.assertEqual(sole_astra["status"], "selected")
        self.assertEqual(sole_astra["selection"]["expected_model"], "gpt-6.2-astra")
        self.assertEqual(sole_astra["gaps"], ["single-model-environment"])

    def test_q5_dynamic_model_aware_effort_mapping(self):
        astra_5tier = entry("gpt-6.3-astra", efforts=["low", "medium", "high", "xhigh", "persistent"])
        sol_4tier = entry("gpt-6.3-sol", efforts=["low", "medium", "high", "xhigh"])
        glm_3tier = entry("glm-5.4", efforts=["low", "medium", "high"])
        no_effort = entry("deepseek-flash", efforts=[])
        one_effort = entry("glm-5.3", efforts=["high"])

        # No session_effort: planning takes highest, implementation takes second-highest
        self.assertEqual(self.worker("codex", "planning", [astra_5tier])["selection"]["effort"], "persistent")
        self.assertEqual(
            self.worker("codex", "implementation", [astra_5tier], planning_model="claude-opus-4.6")["selection"]["effort"],
            "xhigh",
        )
        self.assertEqual(
            self.worker("codex", "implementation", [astra_5tier, sol_4tier])["selection"]["effort"],
            "high",
        )
        self.assertEqual(
            self.worker("opencode", "implementation", [glm_3tier], planning_model="gemini-3-neon")["selection"]["effort"],
            "medium",
        )
        self.assertEqual(
            self.worker("opencode", "implementation", [one_effort], planning_model="gemini-3-neon")["selection"]["effort"],
            "high",
        )
        self.assertIsNone(
            self.worker("opencode", "implementation", [no_effort], planning_model="gemini-3-neon")["selection"]["effort"],
        )

        # User specified session_effort: both planning and implementation honor it mapped onto target model's ladder
        self.assertEqual(
            self.worker("codex", "planning", [astra_5tier], session_effort="xhigh")["selection"]["effort"],
            "xhigh",
        )
        self.assertEqual(
            self.worker("codex", "implementation", [astra_5tier, sol_4tier], session_effort="xhigh")["selection"]["effort"],
            "xhigh",
        )
        # Cross-model mapping: session_effort="xhigh" on a model supporting only [low, medium, high] maps down to "high"
        self.assertEqual(
            self.worker("opencode", "implementation", [glm_3tier], planning_model="gemini-3-neon",
                        session_effort="xhigh")["selection"]["effort"],
            "high",
        )
        # Never emits unsupported effort when session_effort is lower than min supported
        high_only = entry("glm-5.4", efforts=["high", "xhigh"])
        self.assertEqual(
            self.worker("opencode", "implementation", [high_only], planning_model="gemini-3-neon",
                        session_effort="low")["selection"]["effort"],
            "high",
        )

    def test_q6_no_hardcoded_vendor_exclusions_and_declarative_exclude_models(self):
        grok = entry("grok-4")
        # Without exclude-models, Grok and Claude are no longer hardcoded-excluded
        self.assertEqual(self.worker("codex", "planning", [grok])["selection"]["expected_model"], "grok-4")
        self.assertEqual(self.worker("codex", "implementation", [grok], planning_model="gemini-3-neon")["selection"]["expected_model"], "grok-4")

        # User can declaratively exclude models via shipwright-models.md
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text("exclude-models: grok, claude-opus\n", encoding="utf-8")
        opus = entry("claude-opus-4.6")
        res = self.worker("codex", "planning", [opus, grok, GLM])
        self.assertEqual(res["selection"]["expected_model"], "glm-5.4")
        self.assertEqual(res["dispatch_policy"]["exclude_models"], ["grok", "claude-opus"])

        # Reject URLs/secrets in exclude-models
        self.path.write_text(f"exclude-models: {PRIVATE}\n", encoding="utf-8")
        with self.assertRaises(ValueError):
            self.worker("codex", "planning", [GLM])

    def test_orca_seats_declarative_policy_parsing_and_validation(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(
            "fallback-policy: ask-human\n"
            "orca-seats: codex gpt-6.3-astra xhigh, antigravity, opencode\n",
            encoding="utf-8",
        )
        res = self.worker("claude", "planning", [ASTRA])
        self.assertEqual(res["dispatch_policy"], {
            "fallback_policy": "ask-human",
            "orca_seats": ["codex gpt-6.3-astra xhigh", "antigravity", "opencode"],
        })

        # Space-separated alias also works, and invalid/flag/URL seats fail closed
        self.path.write_text("orca seats: codex, antigravity\n", encoding="utf-8")
        self.assertEqual(
            self.worker("claude", "planning", [ASTRA])["dispatch_policy"]["orca_seats"],
            ["codex", "antigravity"],
        )
        for bad in ("orca-seats: --bad-flag\n", "orca-seats: a b c d\n", f"orca-seats: {PRIVATE}\n"):
            self.path.write_text(bad, encoding="utf-8")
            with self.assertRaises(ValueError, msg=bad):
                self.worker("claude", "planning", [ASTRA])


if __name__ == "__main__":
    unittest.main(verbosity=2)
