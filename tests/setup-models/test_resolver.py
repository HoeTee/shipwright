import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


ROOT = Path(__file__).resolve().parents[2]
HELPER = ROOT / "skills/shipwright-setup/resolve_models.py"
sys.path.insert(0, str(HELPER.parent))
from resolve_models import profile_path, run


def entry(model, connection="native", source="native", **overrides):
    return {
        "catalog_id": model, "model": model, "connection": connection, "source": source,
        "capabilities": ["text", "tools", "worktree-read", "worktree-write"],
        "efforts": ["low", "medium", "high", "ultra"], "independent": True, "isolated_write": True,
        **overrides,
    }


ASTRA = entry("gpt-6.2-astra")
SOL = entry("gpt-6.2-sol")
RELAY = entry(
    "gpt-6.2-astra", "relay", "trusted-relay", catalog_id="Business/gpt-6.2-astra",
    requested_id="Business/gpt-6.2-astra", effective_ids=["openai/gpt-6.2-astra"],
    credential_ref="env:FIXTURE_TOKEN", secret="this-must-not-be-stored",
)
GLM = entry("glm-5.4", "glm")
CATALOG = [SOL, ASTRA, RELAY, GLM]


def receipt(model, status, effort="ultra", side_effects="none", effective_id=None):
    return {
        "catalog_id": model["catalog_id"], "requested_id": model.get("requested_id", model["catalog_id"]),
        "connection": model["connection"], "effort": effort, "status": status, "side_effects": side_effects,
        "effective_id": effective_id,
    }


class ResolverTest(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name)
        self.path = profile_path("codex", self.home)

    def cli(self, action, request, expected_exit=0):
        process = subprocess.run(
            [sys.executable, str(HELPER), action, "--settings", str(self.path)],
            input=json.dumps(request), text=True, capture_output=True, check=False,
        )
        self.assertEqual(process.returncode, expected_exit, process.stderr)
        return json.loads(process.stdout)

    def worker(self, role="planning", entries=CATALOG, **overrides):
        return run({
            "host": "codex", "role": role, "worker_tool": True,
            "catalog": {"status": "ok", "entries": entries}, **overrides,
        }, self.path)

    def test_first_step_setup_and_unchanged_second_invocation(self):
        request = {"host": "codex", "profile": "normal", "needs": ["local"]}
        self.assertEqual(self.cli("check", request), {
            "status": "setup-required", "missing": ["local"], "gaps": [],
        })
        self.assertFalse(self.path.exists())
        self.assertEqual(self.cli("setup", {**request, "observed": {"local": True, "worker": True}})["status"], "ready")
        state = (self.path.read_bytes(), self.path.stat().st_mtime_ns)
        self.assertEqual(self.cli("check", request)["status"], "ready")
        self.cli("setup", {**request, "observed": {"local": True}})
        self.assertEqual((self.path.read_bytes(), self.path.stat().st_mtime_ns), state)
        self.assertEqual(self.cli("check", {**request, "host": "opencode"})["missing"], ["local"])
        self.assertEqual(self.cli("check", {**request, "profile": "different"})["missing"], ["local"])
        self.assertEqual(self.cli("check", {**request, "needs": ["local", "git:login:github"]})["missing"], ["git:login:github"])
        self.assertEqual(self.cli("check", {**request, "refresh": ["local"]})["missing"], ["local"])

    def test_legacy_markdown_and_shared_paths(self):
        self.assertEqual(self.path, profile_path("opencode", self.home))
        self.path.parent.mkdir()
        legacy = b"\xef\xbb\xbf# budget: large (xhigh)\r\n# user note\r\n" b"bug-fix: auto\r\nother: grok-4.7\r\n"
        self.path.write_bytes(legacy)
        request = {
            "host": "codex", "role": "implementation", "role_line": "bug-fix", "worker_tool": True,
            "catalog": {"status": "ok", "entries": CATALOG}, "parent_model": "gpt-6.2-sol",
            "parent_connection": "native", "inherit_verified": True,
        }
        self.assertIsNone(self.cli("setup", request)["selection"]["requested_id"])
        self.assertTrue(self.path.read_bytes().startswith(legacy))
        self.assertNotIn(b"this-must-not-be-stored", self.path.read_bytes())
        self.assertIn(b"env:FIXTURE_TOKEN", self.path.read_bytes())
        self.assertEqual(self.cli("check", {k: v for k, v in request.items() if k != "catalog"})["status"], "selected")
        claude_path = profile_path("claude", self.home)
        claude_request = {**request, "host": "claude"}
        self.assertIsNone(run(claude_request, claude_path, write=True)["selection"]["requested_id"])
        self.assertIsNone(run(claude_request, claude_path)["selection"]["requested_id"])

    def test_role_order_and_actual_worker_capabilities(self):
        picked = self.worker()["selection"]
        self.assertEqual((picked["catalog_id"], picked["requested_id"], picked["effort"]), (
            "Business/gpt-6.2-astra", "Business/gpt-6.2-astra", "ultra",
        ))
        self.assertEqual(self.worker("implementation")["selection"]["effort"], "high")
        self.assertEqual(self.worker("implementation", session_effort="medium")["selection"]["effort"], "medium")
        self.assertEqual(self.worker("implementation", complex=True)["selection"]["effort"], "ultra")
        self.assertEqual(self.worker("review", worker_tool=False)["reason"], "no-verified-worker-tool")
        self.assertEqual(self.worker("implementation", capabilities=["worktree-write"])["status"], "unavailable")
        http = entry("gpt-6.2-sol", independent=False, capabilities=["text"])
        self.assertEqual(self.worker("implementation", [http, GLM], capabilities=["worktree-write"],
                                     worktree_write_verified=True)["selection"]["catalog_id"], "glm-5.4")
        self.assertEqual(self.worker("review", cross_family=True, comparison_models=["gpt-6.2-astra", "gpt-6.2-sol"])[
            "selection"]["catalog_id"], "glm-5.4")
        self.assertEqual(self.worker("review", cross_family=True)["status"], "unavailable")
        # Declarative exclude_models replaces hardcoded vendor exclusions; feasibility still gates all candidates
        self.assertEqual(
            self.worker("implementation", [entry("cursor-grok-4")], exclude_models=["grok"])["status"],
            "unavailable",
        )
        self.assertEqual(
            self.worker("implementation", [entry("foo", independent=False)])["status"],
            "unavailable",
        )
        # Claude/Gemini are not selected for normal implementation when a feasible execution model exists
        self.assertEqual(
            self.worker("implementation", [entry("claude-opus"), SOL])["selection"]["expected_model"],
            "gpt-6.2-sol",
        )
        # GPT Astra is eligible for implementation when planning used a different model, and skipped when planning used Astra
        self.assertEqual(
            self.worker("implementation", [ASTRA, SOL], planning_model="claude-opus")["selection"]["expected_model"],
            "gpt-6.2-astra",
        )
        self.assertEqual(
            self.worker("implementation", [ASTRA, SOL], planning_model="gpt-6.2-astra")["selection"]["expected_model"],
            "gpt-6.2-sol",
        )
        lower = entry("gpt-6.2-astra", "relay", "trusted-relay", efforts=["high"])
        self.assertEqual(self.worker(entries=[lower, ASTRA])["selection"]["connection"], "native")

    def test_catalog_status_and_verified_alternative(self):
        for status, result in [(200, "invalid-directory"), (401, "unauthorized"), (503, "unavailable")]:
            self.assertEqual(self.cli("directory", {"http_status": status, "body": {"data": []}})["status"], result)
        body = {"data": [{"id": "Business/gpt-6.2-astra"}, {"id": "Business/gpt-6.2-astra"}]}
        self.assertEqual(self.cli("directory", {"http_status": 200, "body": body})["ids"], ["Business/gpt-6.2-astra"])
        self.assertEqual(self.worker(entries=[])["reason"], "empty-catalog")
        for status in ("unavailable", "invalid-directory", "unauthorized"):
            response = self.worker(catalog={
                "status": status, "connection": "relay", "verified_entries": [ASTRA],
            })
            self.assertEqual(response["selection"]["connection"], "native")
        denied = self.worker(catalog={"status": "unauthorized", "connection": "relay", "verified_entries": [RELAY]})
        self.assertEqual(denied["status"], "unavailable")

    def test_cursor_and_media_have_narrow_fallbacks(self):
        self.assertEqual(self.worker(host="cursor")["status"], "unavailable")
        default = entry("gpt-6.2-sol", requested_id=None)
        cursor = {"host": "cursor", "inherit_verified": True, "parent_model": "gpt-6.2-sol", "parent_connection": "native"}
        self.assertIsNone(self.worker("implementation", [default], **cursor)["selection"]["requested_id"])
        self.assertEqual(self.worker("implementation", [default], capabilities=["worktree-write"], **cursor)["status"],
                         "unavailable")
        for capability in ("speech", "embedding", "video", "image"):
            volc = entry("my-plan-model", "my-relay", "volcengine", capabilities=[capability], independent=False)
            other = entry("my-plan-model", "other", "volcengine", capabilities=[capability])
            required = {"plan_model": {"connection": "my-relay", "model": "my-plan-model"}}
            self.assertEqual(self.worker(capability, [other, volc], **required)["selection"]["connection"], "my-relay")
            self.assertEqual(self.worker(capability, [other], **required)["status"], "unavailable")

    def test_receipts_and_recovery_before_fallback(self):
        unauthorized = receipt(RELAY, "unauthorized")
        self.assertEqual(self.worker(attempts=[unauthorized])["selection"]["connection"], "native")
        effort = receipt(RELAY, "effort-unavailable")
        self.assertEqual(self.worker(entries=[RELAY], attempts=[effort])["selection"]["effort"], "high")
        timeout = receipt(RELAY, "timeout")
        self.assertEqual(self.worker(attempts=[timeout])["status"], "retry")
        self.assertEqual(self.worker(attempts=[timeout, timeout])["selection"]["connection"], "native")
        for status in ("empty-output", "rejected-output", "timeout"):
            self.assertEqual(self.worker(attempts=[receipt(RELAY, status, side_effects="present")])["status"], "reconcile")
            self.assertEqual(self.worker(attempts=[receipt(RELAY, status, side_effects="unknown")])["status"], "reconcile")
        self.assertEqual(self.worker(attempts=[receipt(RELAY, "empty-output")])["selection"]["connection"], "native")
        self.assertEqual(self.worker(attempts=[receipt(RELAY, "rejected-output")])["selection"]["connection"], "native")
        accepted = receipt(RELAY, "accepted", effective_id="openai/gpt-6.2-astra")
        self.assertEqual(self.worker(attempts=[accepted])["receipt"]["effective_id"], "openai/gpt-6.2-astra")
        wrong = {**accepted, "effective_id": "claude-opus", "side_effects": "unknown"}
        self.assertEqual(self.worker(attempts=[wrong])["reason"], "unverified-effective-model")
        self.assertEqual(self.worker(entries=[], attempts=[{**timeout, "side_effects": "present"}])["status"], "reconcile")

    def test_bad_input_cannot_write_a_settings_file(self):
        for request in (None, {}, {"host": ""}, {"host": "codex", "needs": None}):
            self.assertEqual(self.cli("setup", request, expected_exit=2)["status"], "invalid-input-or-settings")
        self.assertFalse(self.path.exists())

    def test_windows_powershell_json_pipeline_bom(self):
        request = json.dumps({"host": "codex", "needs": ["local"]}).encode("utf-8-sig") + b"\r\n"
        result = subprocess.check_output(
            [sys.executable, str(HELPER), "check", "--settings", str(self.path)], input=request,
        )
        self.assertEqual(json.loads(result)["status"], "setup-required")


if __name__ == "__main__":
    unittest.main(verbosity=2)
