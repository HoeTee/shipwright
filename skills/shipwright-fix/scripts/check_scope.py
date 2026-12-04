#!/usr/bin/env python3
"""Check committed, staged, unstaged and untracked paths against an explicit scope."""
from __future__ import annotations

import argparse
import fnmatch
import json
import subprocess
from pathlib import Path


def git(repo: Path, *args: str) -> bytes:
    result = subprocess.run(["git", "-C", str(repo), *args], capture_output=True)
    if result.returncode:
        raise ValueError(result.stderr.decode("utf-8", "replace").strip() or "git failed")
    return result.stdout


def commit(repo: Path, ref: str) -> str:
    return git(repo, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}").decode().strip()


def changed_paths(repo: Path, baseline: str, candidate: str) -> tuple[str, str, list[str]]:
    baseline, candidate = commit(repo, baseline), commit(repo, candidate)
    if commit(repo, "HEAD") != candidate:
        raise ValueError("HEAD moved away from the pinned candidate; repin and review again")
    paths = set()
    for args in (("diff", "--name-only", "--no-renames", "-z", baseline, candidate, "--"),
                 ("diff", "--cached", "--name-only", "--no-renames", "-z", candidate, "--"),
                 ("diff", "--name-only", "--no-renames", "-z", "--"),
                 ("ls-files", "--others", "--exclude-standard", "-z")):
        paths.update(p.decode("utf-8", "surrogateescape") for p in git(repo, *args).split(b"\0") if p)
    return baseline, candidate, sorted(paths)


def allowed(path: str, patterns: list[str]) -> bool:
    return any(path.startswith(p) if p.endswith("/") else fnmatch.fnmatchcase(path, p) for p in patterns)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--baseline", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--allow", action="append", required=True,
                        help="repo-relative literal/glob, or a directory ending in /; repeat for each scope entry")
    args = parser.parse_args()
    try:
        if any(p.startswith(("/", "\\")) or ":" in p or ".." in p.split("/") for p in args.allow):
            raise ValueError("scope entries must stay relative to the repository")
        baseline, candidate, paths = changed_paths(args.repo, args.baseline, args.candidate)
        outside = [p for p in paths if not allowed(p, args.allow)]
        print(json.dumps({"baseline": baseline, "candidate": candidate, "paths": paths,
                          "outside_scope": outside}, ensure_ascii=True))
        return 1 if outside else 0
    except (OSError, ValueError) as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=True))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
