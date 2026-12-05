#!/usr/bin/env python3
"""Check one proposed delivery action against a Flow v1 brief and current facts."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys


OPERATIONS = {
    "push": ("open_pr", "push"),
    "open_pr": ("open_pr",),
    "follow_up": ("follow_up",),
    "comment": ("comment",),
    "request_review": ("request_review",),
    "merge": ("merge",),
}
SHA = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")


def check(brief: dict, action: str, facts: dict) -> dict:
    """Return a decision for an action. The caller supplies live forge facts."""
    auth = brief["authorization"]
    project = brief["project"]
    head = project["candidate"]
    if brief["version"] != 1 or not isinstance(head, str) or not SHA.fullmatch(head):
        return {"allowed": False, "reason": "invalid_candidate_pin"}
    ops = auth["operations"]
    if not isinstance(ops, list) or not all(isinstance(op, str) for op in ops):
        return {"allowed": False, "reason": "invalid_operation_grants"}
    if auth["read_only"] is not False or not any(op in ops for op in OPERATIONS[action]):
        return {"allowed": False, "reason": "missing_operation_grant"}
    if facts.get("stop_pending") is not False:
        return {"allowed": False, "reason": "stop_pending"}
    if facts.get("verified_head") != head:
        return {"allowed": False, "reason": "candidate_not_verified"}
    if not facts.get("repository") or not facts.get("base") or not facts.get("head_branch"):
        return {"allowed": False, "reason": "missing_destination"}
    if facts["head_branch"] in (facts.get("default_branch"), facts["base"]) or not facts.get("default_branch"):
        return {"allowed": False, "reason": "unsafe_feature_branch"}
    if action == "push":
        if facts.get("local_branch") != facts["head_branch"]:
            return {"allowed": False, "reason": "feature_branch_mismatch"}
        if facts.get("rewrite") is not False:
            expected = facts.get("observed_remote_head")
            if ("rewrite" not in ops or not isinstance(expected, str) or not SHA.fullmatch(expected)
                    or facts.get("lease") != f"refs/heads/{facts['head_branch']}:{expected}"):
                return {"allowed": False, "reason": "rewrite_without_exact_lease"}
    elif facts.get("observed_remote_head") != head:
        return {"allowed": False, "reason": "remote_head_mismatch"}
    if action == "open_pr" and facts.get("existing_pr") is not False:
        return {"allowed": False, "reason": "reconcile_existing_pr"}
    if action in ("follow_up", "comment", "request_review", "merge"):
        if facts.get("pr_state") != "OPEN" or not facts.get("pr"):
            return {"allowed": False, "reason": "pr_not_open"}
    if action == "merge":
        if (facts.get("reviewed_head") != head or facts.get("required_checks_head") != head
                or facts.get("required_approvals_met") is not True
                or facts.get("independent_verdict") not in ("PASS", "PASS+NOTES")
                or facts.get("mergeable") is not True):
            return {"allowed": False, "reason": "landing_requirements_pending"}
    return {"allowed": True, "action": action, "candidate": head,
            "repository": facts["repository"], "base": facts["base"],
            "head_branch": facts["head_branch"], "pr": facts.get("pr")}


def git(worktree: Path, *args: str) -> str:
    return subprocess.check_output(["git", "-C", str(worktree), *args], text=True).strip()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=OPERATIONS)
    parser.add_argument("--brief", type=Path, required=True)
    parser.add_argument("--facts", type=Path, required=True)
    args = parser.parse_args()
    try:
        brief = json.loads(args.brief.read_text(encoding="utf-8-sig"))
        facts = json.loads(args.facts.read_text(encoding="utf-8-sig"))
        worktree = Path(brief["project"]["worktree"]).resolve(strict=True)
        if Path(git(worktree, "rev-parse", "--show-toplevel")).resolve() != worktree:
            raise ValueError("brief must name the actual worktree root")
        candidate = brief["project"]["candidate"]
        if candidate != git(worktree, "rev-parse", "HEAD"):
            result = {"allowed": False, "reason": "local_head_mismatch"}
        else:
            if args.action == "push":
                facts["local_branch"] = git(worktree, "branch", "--show-current")
            result = check(brief, args.action, facts)
    except (KeyError, TypeError, ValueError, OSError, subprocess.CalledProcessError):
        result = {"allowed": False, "reason": "invalid_delivery_input"}
    print(json.dumps(result))
    return 0 if result["allowed"] else 1


if __name__ == "__main__":
    sys.exit(main())
