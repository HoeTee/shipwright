#!/usr/bin/env python3
"""Verify the checked-out result of a local landing without changing Git state."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys


SHA = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")
WINDOWS_GITDIR = re.compile(r"(?im)^gitdir:\s*[a-z]:[/\\]")
WSL_DRIVE_PATH = re.compile(r"^/mnt/([a-z])(/.*)?$", re.I)
WINDOWS_DRIVE_PATH = re.compile(r"^([a-z]):(/.*)?$", re.I)
GIT_EXE_FALLBACK = "/mnt/c/Program Files/Git/cmd/git.exe"


def is_wsl() -> bool:
    if os.name == "nt":
        return False
    try:
        version = Path("/proc/version").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return "microsoft" in version.lower()


def needs_windows_git(worktree: Path) -> bool:
    if not is_wsl():
        return False
    pointer = worktree / ".git"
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


def from_windows_path(text: str) -> str:
    drive = WINDOWS_DRIVE_PATH.match(text.strip().replace("\\", "/"))
    if not drive:
        raise ValueError(f"{text} is not a Windows drive path")
    return "/mnt/" + drive[1].lower() + (drive[2] or "/")


def resolve_git_exe() -> str | None:
    return shutil.which("git.exe") or (GIT_EXE_FALLBACK if Path(GIT_EXE_FALLBACK).is_file() else None)


def check(destination, branch, before, candidate, landed, required_commits=()):
    if not destination.is_absolute() or not branch:
        return {"verified": False, "reason": "explicit_destination_required"}
    required_commits = list(dict.fromkeys(required_commits))
    if not all(SHA.fullmatch(pin) for pin in (before, candidate, landed, *required_commits)):
        return {"verified": False, "reason": "full_commit_pins_required"}
    destination = destination.resolve(strict=True)
    cross_host = needs_windows_git(destination)
    if cross_host:
        exe = resolve_git_exe()
        if not exe:
            raise ValueError("git.exe is required because the worktree .git file points at a Windows drive")
        worktree = to_windows_path(destination)
    else:
        exe, worktree = "git", str(destination)

    def git(*args):
        return subprocess.check_output([exe, "--no-optional-locks", "-C", worktree, *args],
                                       stdin=subprocess.DEVNULL, stderr=subprocess.PIPE)

    def paths(*args):
        return {os.fsdecode(entry) for entry in git(*args).split(b"\0") if entry}

    root_text = git("rev-parse", "--show-toplevel").decode("utf-8").rstrip("\r\n")
    if cross_host:
        root_text = from_windows_path(root_text)
    root = Path(root_text).resolve()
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
