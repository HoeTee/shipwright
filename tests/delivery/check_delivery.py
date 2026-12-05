#!/usr/bin/env python3
"""Exercise the delivery and legacy config boundaries in disposable fixtures."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tomllib


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from migrate_codex_hooks import EVENTS, migrate


def run(*argv, cwd=None, code=0, data=None):
    result = subprocess.run(argv, cwd=cwd, input=data, capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == code, (argv, result.returncode, result.stdout, result.stderr)
    return result.stdout


def write(path, data):
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return path


def check_delivery(stage):
    repo = stage / "orders"
    remote = stage / "forge.git"
    run("git", "init", "--bare", "--initial-branch=main", str(remote))
    run("git", "init", "--initial-branch=main", str(repo))

    def git(*argv):
        return run("git", *argv, cwd=repo).strip()

    git("config", "user.name", "Delivery fixture")
    git("config", "user.email", "fixture@example.invalid")
    driver = repo / "check.py"
    driver.write_text("from pathlib import Path\nimport unittest\n"
                      "class Orders(unittest.TestCase):\n"
                      "    def test_status(self):\n"
                      "        self.assertEqual(Path('status.txt').read_text().strip(), 'paid')\n", encoding="utf-8")
    value = repo / "status.txt"
    value.write_text("pending\n", encoding="utf-8")
    git("add", ".")
    git("commit", "-m", "Seed order fixture")
    baseline = git("rev-parse", "HEAD")
    git("push", str(remote), "main")
    git("switch", "-c", "orders-filter")
    verification = [sys.executable, str(ROOT / "scripts/verification_state.py"), "--project", str(repo)]

    def verify(*args, **opts):
        return json.loads(run(*verification, *args, **opts))

    verify("start-turn", "--session", "fixture", "--turn", "start", "--source", "start")
    verify("turn", "--session", "fixture", "--turn", "start", "--purpose", "edit", "--work-item", "orders")
    spec = {"argv": [sys.executable, "-B", "-m", "unittest", "check"], "assertions": ["order is paid"],
            "inputs": ["status.txt"], "verifiers": ["check.py"], "min_tests": 1}
    failed = verify("check", "--task", "orders", "--spec", "-", data=json.dumps(spec), code=1)
    verify("start-turn", "--session", "fixture", "--turn", "pause", "--source", "pause")
    verify("suspend", "--task", "orders", "--source", "pause", "--reason", "User asked to pause")
    verify("start-turn", "--session", "fixture", "--turn", "pickup", "--source", "pickup")
    resumed = verify("resume", "--task", "orders", "--session", "fixture", "--source", "pickup")
    verify("turn", "--session", "fixture", "--turn", "pickup", "--purpose", "edit", "--work-item", "orders")
    value.write_text("paid\n", encoding="utf-8")
    git("add", "status.txt")
    git("commit", "-m", "Set order to paid")
    head = git("rev-parse", "HEAD")
    spec["id"] = failed["check"]
    checked = verify("check", "--task", "orders", "--id", spec["id"])
    review = {"view_ref": checked["maintenance"]["view_ref"], "reviewed_all_assets": True,
              "basis": "The fixture has a runnable behavior check and no persistent project assets to update.",
              "new_assets": "none_needed", "decisions": {}}
    completed = verify("complete", "--session", "fixture", "--task", "orders", "--review", "-",
                       data=json.dumps(review))
    assert completed["verification_passed"] is True, completed
    summary = {"verification_failed": failed, "verification_passed": checked, "resumed": resumed,
               "completion": completed}
    value.write_text("pending\n", encoding="utf-8")
    stale = verify("stop-session", "--session", "fixture", code=2)
    assert stale["verification_passed"] is False, stale
    summary["stale"] = stale
    git("restore", "status.txt")

    brief = {"version": 1, "goal": "Deliver the paid order fixture", "latest_instruction": "Keep local",
             "authorization": {"operations": [], "read_only": False, "scope": ["status.txt"], "constraints": []},
             "project": {"id": "orders", "worktree": str(repo), "baseline": baseline, "candidate": head},
             "bundle": {"root": str(ROOT), "files": {}}, "route": {"playbook": "opening-a-pr", "step": "publish"},
             "acceptance": {"conditions": [], "checks": [], "evidence": [], "gaps": []}}
    facts = {"repository": str(remote), "base": "main", "default_branch": "main", "head_branch": "orders-filter",
             "verified_head": head, "observed_remote_head": baseline, "rewrite": False, "stop_pending": False,
             "existing_pr": False}
    decisions = {}

    def gate(label, action, allowed, **overrides):
        result = run(sys.executable, str(ROOT / "scripts/delivery_gate.py"), action,
                     "--brief", str(write(stage / "brief.json", brief)),
                     "--facts", str(write(stage / "facts.json", {**facts, **overrides})),
                     code=0 if allowed else 1)
        decisions[label] = json.loads(result)
        assert decisions[label]["allowed"] is allowed

    gate("local_only", "push", False)
    brief["latest_instruction"] = "Open a fixture PR"
    brief["authorization"]["operations"] = ["open_pr"]
    gate("default_branch", "push", False, head_branch="main")
    gate("rewrite_without_grant", "push", False, rewrite=True)
    gate("opening_implies_feature_push", "push", True)
    git("push", str(remote), "HEAD:refs/heads/orders-filter")
    facts["observed_remote_head"] = git("ls-remote", str(remote), "refs/heads/orders-filter").split()[0]
    gate("ready_open", "open_pr", True)
    facts.update(existing_pr=True, pr="1", pr_state="OPEN")
    gate("pickup_reuses_existing_pr", "open_pr", False)
    gate("opening_stops_without_follow_up", "follow_up", False)
    brief["authorization"]["operations"] += ["follow_up", "merge"]
    gate("authorized_follow_up", "follow_up", True)
    gate("comment_separate_grant", "comment", False)
    facts.update(required_approvals_met=True, independent_verdict="PASS", mergeable=True,
                 required_checks_head=head, reviewed_head=head)
    gate("human_stop", "merge", False, stop_pending=True)
    gate("missing_approvals", "merge", False, required_approvals_met=False)
    gate("stale_ci", "merge", False, required_checks_head=baseline)
    gate("landing_drift", "merge", False, observed_remote_head=baseline)
    gate("authorized_exact_head_landing", "merge", True)
    git("switch", "main")
    git("merge", "--ff-only", head)
    git("push", str(remote), "main")
    assert git("ls-remote", str(remote), "refs/heads/main").split()[0] == head
    summary.update(baseline=baseline, candidate=head, gate=decisions, observed_landed_head=head)
    write(stage / "delivery-results.json", summary)
    return len(decisions)


def check_migration(stage):
    preserved = b'''[hooks.state."plugin-other:standalone"]\nenabled = true\n
[hooks.state."shipwright@shipwright-other:hooks/codex-hooks.json:stop:0:0"]\nenabled = false\n
[hooks.state."personal:stop"]\nenabled = true\n'''
    prefix = ''.join(f'[hooks.state."shipwright@shipwright-local:hooks/codex-hooks.json:{event}"]\nenabled = false\n'
                     'trusted_hash = "fixture"\ntrusted_content_hash = "fixture"\n'
                     for event in EVENTS).encode()
    original = (prefix + preserved).replace(b"\n", b"\r\n")
    config = stage / "legacy.toml"
    config.write_bytes(original)
    cli = [sys.executable, str(ROOT / "scripts/migrate_codex_hooks.py"), str(config)]
    preview = json.loads(run(*cli))
    assert config.read_bytes() == original
    first = json.loads(run(*cli, "--apply"))
    assert config.read_bytes() == preserved.replace(b"\n", b"\r\n")
    assert len(tomllib.loads(config.read_text(encoding="utf-8"))["hooks"]["state"]) == 3
    before = config.stat().st_mtime_ns
    second = json.loads(run(*cli, "--apply"))
    assert config.stat().st_mtime_ns == before
    assert preview["count"] == first["count"] == 7 and second["count"] == 0
    assert migrate(prefix, "shipwright-local")[1] == first["removed"]
    unknown = prefix.replace(b"enabled = false", b"other_field = 1", 1)
    try:
        migrate(unknown, "shipwright-local")
    except ValueError:
        pass
    else:
        raise AssertionError("unknown declaration must be left intact")
    write(stage / "migration-results.json", [preview, first, second])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path)
    stage = parser.parse_args().stage.resolve()
    stage.mkdir(parents=True, exist_ok=True)
    check_migration(stage)
    print(f"PASS: migration (7 / 7 / 0), {check_delivery(stage)} delivery decisions, canonical failure/pass/stale")
