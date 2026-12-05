#!/usr/bin/env python3
"""Verify the checked-out result of a local landing without changing Git state."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys


SHA = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")


def check(destination, branch, before, candidate, landed, required_commits=()):
    if not destination.is_absolute() or not branch:
        return {"verified": False, "reason": "explicit_destination_required"}
    required_commits = list(dict.fromkeys(required_commits))
    if not all(SHA.fullmatch(pin) for pin in (before, candidate, landed, *required_commits)):
        return {"verified": False, "reason": "full_commit_pins_required"}
    destination = destination.resolve(strict=True)

    def git(*args):
        return subprocess.check_output(
            ["git", "--no-optional-locks", "-C", str(destination), *args], stderr=subprocess.PIPE
        )

    def paths(*args):
        return {os.fsdecode(entry) for entry in git(*args).split(b"\0") if entry}

    root = Path(git("rev-parse", "--show-toplevel").decode("utf-8").rstrip("\r\n")).resolve()
    if root != destination:
        return {"verified": False, "reason": "destination_is_not_worktree_root"}
    if git("branch", "--show-current").decode("utf-8").rstrip("\r\n") != branch:
        return {"verified": False, "reason": "destination_branch_mismatch"}
    head = git("rev-parse", "HEAD").decode("ascii").strip()
    if head != landed:
        return {"verified": False, "reason": "destination_head_mismatch", "head": head}
    try:
        git("merge-base", "--is-ancestor", before, head)
        git("merge-base", "--is-ancestor", candidate, head)
    except subprocess.CalledProcessError:
        return {"verified": False, "reason": "destination_lineage_mismatch", "head": head}

    missing = []
    for commit in required_commits:
        try:
            git("merge-base", "--is-ancestor", commit, head)
        except subprocess.CalledProcessError:
            missing.append(commit)
    if missing:
        return {"verified": False, "reason": "required_commits_missing", "head": head, "missing_commits": missing}

    common_base = git("merge-base", before, candidate).decode("ascii").strip()
    changed = paths("diff", "--no-renames", "--name-only", "-z", before, head)
    changed |= paths("diff", "--no-renames", "--name-only", "-z", common_base, candidate)
    dirty = paths("diff", "--no-renames", "--name-only", "-z")
    dirty |= paths("diff", "--cached", "--no-renames", "--name-only", "-z", head)
    tracked = paths("ls-tree", "-r", "-t", "--name-only", "-z", head)
    directory_names = {}

    def on_disk(path):
        if not os.path.lexists(destination / path):
            return False
        parent = destination
        for name in Path(path).parts:
            if parent not in directory_names:
                directory_names[parent] = set(os.listdir(parent))
            if name not in directory_names[parent]:
                return False
            parent /= name
        return True

    mismatches = changed & dirty
    mismatches |= {path for path in changed if on_disk(path) != (path in tracked)}
    hidden = paths("ls-files", "-v", "-z")
    mismatches |= changed & {entry[2:] for entry in hidden if entry[0].islower() or entry[0] == "S"}
    if mismatches:
        return {"verified": False, "reason": "destination_files_mismatch", "paths": sorted(mismatches)}
    return {"verified": True, "worktree": str(destination), "branch": branch, "before": before,
            "candidate": candidate, "head": head, "checked_paths": len(changed), "required_commits": required_commits}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--destination", type=Path, required=True)
    parser.add_argument("--branch", required=True)
    parser.add_argument("--before", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--landed", help="Independently verified merge result when it differs from candidate")
    parser.add_argument("--require-ancestor", action="append", default=[], metavar="SHA",
                        help="Full SHA of an expected delivered commit. Repeat for each commit.")
    args = parser.parse_args()
    try:
        result = check(args.destination, args.branch, args.before, args.candidate,
                       args.landed or args.candidate, args.require_ancestor)
    except (OSError, ValueError, subprocess.CalledProcessError):
        result = {"verified": False, "reason": "destination_could_not_be_checked"}
    print(json.dumps(result))
    return 0 if result["verified"] else 1


if __name__ == "__main__":
    sys.exit(main())
