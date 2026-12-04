import argparse
import hashlib
import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("dispatch", ROOT / "adapters/orca/dispatch.py")
dispatch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dispatch)
RUN = "run_fixture"
TASK = "task_orders"
OLD = "ctx_first"
NEW = "ctx_retry"
PLAYBOOK = "skills/shipwright-flow/playbooks/feature.md"


def reply(data):
    return {"exit": 0, "stdout": json.dumps({"ok": True, "result": data}), "stderr": ""}


class Runtime:
    def __init__(self, verified=True):
        self.verified = verified
        self.calls = []
        self.starts = 0
        self.request_state = "pending"
        self.finished = False

    def __call__(self, argv):
        self.calls.append(argv[1:])
        command = argv[1]
        if command == "skills":
            return {"exit": 0, "stdout": "# Orca orchestration", "stderr": ""}
        if command == "status":
            data = {"target": {"kind": "local"}, "runtime": {"reachable": True, "appVersion": "test"}}
            if self.verified:
                data["caller"] = {"orcaSessionId": "local-caller"}
            return reply(data)
        action = argv[2]
        if action == "run-current":
            return reply({"run": {"id": RUN}})
        if action == "task-create":
            return reply({"task": {"id": TASK}})
        if action == "task-list":
            return reply({"tasks": [{"id": TASK, "status": "ready"}]})
        if action == "worker-start" and "--help" in argv:
            return {"exit": 0, "stdout": "--base-branch --setup --terminal", "stderr": ""}
        if action == "worker-start":
            if "--retry-request" in argv:
                assert argv[argv.index("--retry-request") + 1] == "req_first"
                return reply({"dispatchId": OLD, "state": "failed"})
            self.starts += 1
            if self.starts == 1:
                raw = reply({"state": "outcome_unknown", "mutation": {"requestId": "req_first"},
                             "effects": [{"kind": "worktree"}]})
                return {**raw, "exit": 1}
            assert "--retry-of" in argv and OLD in argv and TASK in argv
            return reply({"dispatchId": NEW, "state": "ready"})
        if action == "request-show":
            return reply({"state": self.request_state})
        if action == "worker-show":
            active = argv[argv.index("--dispatch") + 1]
            return reply({
                "dispatch": {"id": active, "runId": RUN, "taskId": TASK, "assigneeHandle": "worker",
                             "status": "failed" if active == OLD else "completed" if self.finished else "dispatched"},
                "worker": {"dispatchId": active, "startOptions": {"agent": "codex"}},
                "observation": {"status": "exited" if active == OLD else "live"},
                "projection": {"outcome": "succeeded" if self.finished else "in_progress"},
            })
        if action == "reply":
            return reply({"messageId": "msg_reply"})
        raise AssertionError(argv)


def config(root, base, isolated):
    paths = ["skills/shipwright-flow/SKILL.md", dispatch.CONTRACT, dispatch.RESOLVER,
             dispatch.PRIVATE.relative_to(ROOT).as_posix(), "adapters/orca/dispatch.py", PLAYBOOK]
    pins = {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in paths}
    return {
        "feature": "orders", "instructions": "Implement order filtering.",
        "evidence_dir": str(isolated), "agent": "codex", "role": "implementation",
        "model_settings": str(isolated / "settings.md"),
        "model_request": {
            "host": "codex", "role": "implementation", "worker_tool": True,
            "worktree_write_verified": True, "capabilities": ["worktree-write"],
            "parent_model": "gpt-6.2-sol", "parent_connection": "native", "inherit_verified": True,
            "catalog": {"status": "ok", "entries": [
                {"catalog_id": "Business GPT-6.2 Sol", "model": "gpt-6.2-sol", "requested_id": None,
                 "source": "native", "connection": "native", "independent": True, "isolated_write": True,
                 "capabilities": ["text", "tools", "worktree-read", "worktree-write"]}
            ]},
        },
        "placement": {"mode": "new-top-level", "repo": "id:fixture", "reason": "the user named it"},
        "deps": [],
        "brief": {
            "version": 1, "goal": "Filter orders", "latest_instruction": "Use a status dropdown",
            "authorization": {"read_only": False, "operations": ["edit", "verify", "commit"],
                              "scope": ["filter.js"], "constraints": ["local only"]},
            "project": {"id": "fixture", "worktree": str(root), "baseline": base, "candidate": base},
            "bundle": {"root": str(ROOT), "files": pins},
            "route": {"playbook": PLAYBOOK, "step": "build-candidate"},
            "acceptance": {"conditions": ["Paid shows order 101"], "checks": ["node verify.cjs filter"],
                           "evidence": [], "gaps": []},
        },
    }


class DispatchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.repo = self.folder / "repo"
        subprocess.run(["git", "init", "-q", str(self.repo)], check=True)
        subprocess.run(["git", "-C", str(self.repo), "-c", "user.name=Fixture",
                        "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Fixture",
                        "--allow-empty"], check=True)
        self.base = dispatch.git(self.repo, "rev-parse", "HEAD")
        self.config = config(self.repo, self.base, self.folder)
        self.runtime = Runtime()
        self.orca = dispatch.Orca({}, self.runtime)
        mocked = patch.object(dispatch, "resolved_cli", return_value="fixture-orca")
        mocked.start()
        self.addCleanup(mocked.stop)

    def coordinate(self, action, target=None, data=None):
        path = self.folder / "input.txt"
        if data is not None:
            path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
        options = argparse.Namespace(run=RUN, target=target, input=path if data is not None else None)
        return dispatch.coordinate(self.orca, ROOT, self.config, action, self.folder, options)

    def event(self, kind, attempt, name):
        return {"type": kind, "id": name, "run_id": RUN, "from_handle": "worker",
                "payload": json.dumps({"taskId": TASK, "dispatchId": attempt, "outcome": "succeeded"})}

    def test_timeout_retains_partial_process_output(self):
        cases = (
            ("partial reply", b"partial error", "partial reply", "partial error"),
            (b"partial reply", "partial error", "partial reply", "partial error"),
            (None, None, "", ""),
        )
        argv = ["orca", "orchestration", "worker-start"]
        for stdout, stderr, expected_stdout, expected_stderr in cases:
            with self.subTest(stdout=stdout, stderr=stderr):
                timeout = subprocess.TimeoutExpired(argv, 120, output=stdout, stderr=stderr)
                with patch.object(dispatch.subprocess, "run", side_effect=timeout):
                    receipt = dispatch.invoke(argv)
                self.assertEqual(receipt, {
                    "exit": None,
                    "stdout": expected_stdout,
                    "stderr": expected_stderr,
                    "transport": "timeout",
                })

    def test_native_and_explicit_unverified(self):
        self.runtime.verified = False
        self.assertEqual(self.orca.route(), {"host": "native"})
        self.assertIn("no verified Orca", self.orca.route(explicit=True)["reason"])

    def test_verified_coordinator_and_assigned_worker(self):
        self.assertEqual(self.orca.route(expected_run=RUN)["host"], "orca")
        self.assertEqual(self.orca.route(expected_run="wrong")["host"], "blocked")
        count = len(self.runtime.calls)
        self.assertEqual(self.orca.route(worker=True, explicit=True), {"host": "worker"})
        self.assertEqual(len(self.runtime.calls), count)

    def test_cross_version_brief_and_bundle(self):
        self.assertIn(self.base, dispatch.worker_spec(self.config, ROOT))
        self.config["brief"]["version"] = 2
        with self.assertRaisesRegex(dispatch.Blocked, "version 1"):
            dispatch.worker_spec(self.config, ROOT)
        self.config["brief"]["version"] = 1
        self.config["brief"]["bundle"]["files"][PLAYBOOK] = "0" * 64
        with self.assertRaisesRegex(dispatch.Blocked, "Pinned file differs"):
            dispatch.worker_spec(self.config, ROOT)

    def test_actual_git_base_and_exclusive_workspace(self):
        self.config["placement"].update(mode="existing", path=str(self.repo))
        self.assertEqual(dispatch.worker_check(self.config, ROOT, self.repo)["starting_head"], self.base)
        subprocess.run(["git", "-C", str(self.repo), "-c", "user.name=Fixture",
                        "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Wrong base",
                        "--allow-empty"], check=True)
        with self.assertRaisesRegex(dispatch.Blocked, "Starting HEAD"):
            dispatch.worker_check(self.config, ROOT, self.repo)
        dispatch.claim_workspace(self.folder, self.repo, "filter")
        with self.assertRaisesRegex(dispatch.Blocked, "another feature"):
            dispatch.claim_workspace(self.folder, self.repo, "export")

    def test_recover_retry_questions_and_late_report(self):
        self.assertEqual(self.coordinate("create")["task"], TASK)
        start = self.coordinate("start")
        self.assertIsNone(start["dispatch"])
        self.assertEqual(self.coordinate("start"), start)
        self.assertEqual(self.runtime.starts, 1)
        with self.assertRaisesRegex(dispatch.Blocked, "pending or absent"):
            self.coordinate("recover")
        self.runtime.request_state = "completed"
        self.assertEqual(self.coordinate("recover")["dispatch"], OLD)
        with self.assertRaisesRegex(dispatch.Blocked, "authorization"):
            self.coordinate("retry", data={})
        authorization = {"authorized": True, "same_task": TASK, "cause_changed": "fixed capability",
                         "effects_reconciled": "retained checkout; process exited",
                         "placement": self.config["placement"]}
        self.assertEqual(self.coordinate("retry", data=authorization)["dispatch"], NEW)
        self.assertEqual(self.coordinate("retry", data=authorization)["dispatch"], NEW)
        self.assertEqual(self.runtime.starts, 2)
        original = self.folder / RUN / "orders" / "attempt-1" / "original.json"
        self.assertEqual(dispatch.receipt_result(dispatch.read_json(original))["effects"], [{"kind": "worktree"}])
        late = self.event("worker_done", OLD, "msg_old")
        self.assertEqual(self.coordinate("event", data=late)["status"], "stale-or-unrelated")
        question = self.event("question", NEW, "msg_question")
        self.assertEqual(self.coordinate("event", data=question)["status"], "question")
        self.assertIn("msg_reply", self.coordinate("reply", "msg_question", "Use selected rows")["receipt"]["stdout"])
        question = self.event("question", NEW, "msg_harness_question")
        question["payload"] = '{"question":"Which rows?"}'
        self.assertEqual(self.coordinate("event", data=question)["status"], "question")
        self.runtime.finished = True
        for name, expected in [("msg_new", "worker_done"), ("msg_new", "duplicate"),
                               ("msg_new_duplicate", "duplicate-settlement")]:
            event = self.event("worker_done", NEW, name)
            self.assertEqual(self.coordinate("event", data=event)["status"], expected)

    def test_uncertain_live_worker_blocks_retry(self):
        prior = {"dispatch": {"id": OLD, "status": "failed", "taskId": TASK},
                 "worker": {"dispatchId": OLD, "agentTerminalHandle": "worker"},
                 "observation": {"status": "unverifiable"}}
        with self.assertRaisesRegex(dispatch.Blocked, "proof|proven"):
            dispatch.can_retry(prior, {"authorized": True})

    def test_reuse_never_applies_launch_overrides(self):
        self.config["placement"].update(mode="reuse", terminal="term_fixture")
        self.assertEqual(dispatch.launch_flags(self.config, "--terminal"), ["--terminal", "term_fixture"])
        selection, flags = dispatch.resolve_model(self.config, ROOT, "--model")
        self.assertEqual(selection["catalog_id"], "Business GPT-6.2 Sol")
        self.assertIsNone(selection["requested_id"])
        self.assertEqual(flags, [])

    def test_callers_and_private_location(self):
        for caller in ["build", "swarm", "arena"]:
            body = (ROOT / "skills" / f"shipwright-{caller}" / "SKILL.md").read_text(encoding="utf-8")
            self.assertIn("../../adapters/dispatch.md", body)
        self.assertTrue(dispatch.PRIVATE.is_file())
        self.assertFalse((ROOT / "skills/shipwright-orca").exists())


if __name__ == "__main__":
    unittest.main()
