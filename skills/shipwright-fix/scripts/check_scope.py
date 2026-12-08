#!/usr/bin/env python3
"""Check committed, staged, unstaged and untracked paths against an explicit scope."""
from __future__ import annotations

import argparse
import fnmatch
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

WINDOWS_GITDIR = re.compile(r"(?im)^gitdir:\s*[a-z]:[/\\]")
WSL_DRIVE_PATH = re.compile(r"^/mnt/([a-z])(/.*)?$", re.I)
GIT_EXE_FALLBACK = "/mnt/c/Program Files/Git/cmd/git.exe"


def is_wsl() -> bool:
    if os.name == "nt":
        return False
    try:
        version = Path("/proc/version").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return "microsoft" in version.lower()


def needs_windows_git(repo: Path) -> bool:
    if not is_wsl():
        return False
    pointer = repo / ".git"
    try:
        return pointer.is_file() and bool(WINDOWS_GITDIR.search(pointer.read_text(encoding="utf-8", errors="replace")))
    except OSError:
        return False


def to_windows_path(path: Path) -> str:
    text = str(path).replace("\\", "/")
    wslpath = shutil.which("wslpath")
    if wslpath:
        result = subprocess.run([wslpath, "-w", text], stdin=subprocess.DEVNULL, capture_output=True, text=True)
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout.strip()
    drive = WSL_DRIVE_PATH.match(text)
    if drive:
        return f"{drive[1].upper()}:{drive[2] or '/'}".replace("/", "\\")
    raise ValueError(f"{text} is not a Windows drive path")


def resolve_git_exe() -> str | None:
    return shutil.which("git.exe") or (GIT_EXE_FALLBACK if Path(GIT_EXE_FALLBACK).is_file() else None)


def git(repo: Path, *args: str) -> bytes:
    if needs_windows_git(repo):
        exe = resolve_git_exe()
        if not exe:
            raise ValueError("git.exe is required because the worktree .git file points at a Windows drive")
        command = [exe, "-C", to_windows_path(repo), *args]
    else:
        command = ["git", "-C", str(repo), *args]
    result = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True)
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
    return any(matches(path, pattern) for pattern in patterns)


def matches(path: str, pattern: str) -> bool:
    if pattern.endswith("/"):
        return path.startswith(pattern)
    if any(char in pattern for char in "*?["):
        return fnmatch.fnmatchcase(path, pattern)
    return path == pattern or path.startswith(pattern + "/")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--baseline", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--allow", action="append", required=True,
                        help="repo-relative file, directory (trailing / optional) or glob; repeat for each scope entry")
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
