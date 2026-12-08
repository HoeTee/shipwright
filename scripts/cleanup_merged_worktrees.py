#!/usr/bin/env python3
"""Remove task-created worker worktrees that a verified local landing already merged."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time


SHA = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")
WINDOWS_GITDIR = re.compile(r"(?im)^gitdir:\s*[a-z]:[/\\]")
WSL_DRIVE_PATH = re.compile(r"^/mnt/([a-z])(/.*)?$", re.I)
WINDOWS_DRIVE_PATH = re.compile(r"^([a-z]):(/.*)?$", re.I)
GIT_EXE_FALLBACK = "/mnt/c/Program Files/Git/cmd/git.exe"
TRANSIENT_LOCK = re.compile(r"permission denied|access is denied|being used by another process|used by another process"
                            r"|open in another program|resource busy|sharing violation|device or resource busy"
                            r"|directory not empty", re.I)
RETRY_SECONDS = 0.5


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
        if pointer.is_file():
            return bool(WINDOWS_GITDIR.search(pointer.read_text(encoding="utf-8", errors="replace")))
        targets = [gitdir.read_text(encoding="utf-8", errors="replace") for gitdir in (pointer / "worktrees").glob("*/gitdir")]
    except OSError:
        return False
    return any(WINDOWS_DRIVE_PATH.match(text.strip().replace("\\", "/")) for text in targets)


def to_windows_path(path) -> str:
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


def path_key(text: str) -> str:
    try:
        key = os.path.normcase(os.path.realpath(os.path.abspath(text)))
    except (OSError, ValueError):
        key = os.path.normcase(os.path.abspath(text))
    return key.lower() if WSL_DRIVE_PATH.match(key) and is_wsl() else key


def parse_worktrees(text: str) -> list:
    entries, current = [], None
    for line in text.splitlines():
        if line.startswith("worktree "):
            current = {"path": line[len("worktree "):], "head": "", "branch": "", "locked": False, "prunable": False}
            entries.append(current)
        elif current is None:
            continue
        elif not line.strip():
            current = None
        elif line.startswith("HEAD "):
            current["head"] = line[len("HEAD "):].strip()
        elif line.startswith("branch "):
            current["branch"] = line[len("branch "):].strip()
        elif line.startswith("locked"):
            current["locked"] = True
        elif line.startswith("prunable"):
            current["prunable"] = True
    return entries


def cleanup(destination: Path, branch: str, landed: str, requested, dry_run=False):
    requested = list(dict.fromkeys(requested))
    landed = landed.strip()
    result = {"ok": False, "destination": str(destination), "branch": branch, "landed": landed, "dry_run": dry_run,
              "deleted": [], "skipped": [], "would_delete": [], "pruned": False}
    errors = []

    def skip(path, reason):
        result["skipped"].append({"path": path, "reason": reason})

    def fail(reason):
        result["reason"] = reason
        for path in requested:
            skip(os.path.abspath(path), "destination_validation_failed")
        return result

    if not destination.is_absolute() or not branch:
        return fail("explicit_destination_required")
    if not SHA.fullmatch(landed):
        return fail("full_commit_pins_required")
    if not destination.is_dir():
        return fail("destination_not_found")
    destination = destination.resolve(strict=True)
    result["destination"] = str(destination)
    cross_host = is_wsl() and (needs_windows_git(destination) or any(needs_windows_git(Path(p)) for p in requested))
    if cross_host:
        exe = resolve_git_exe()
        if not exe:
            return fail("git_exe_required")
        home = to_windows_path(destination)
    else:
        exe, home = "git", str(destination)

    def git(cwd, *args):
        return subprocess.run([exe, "--no-optional-locks", "-C", cwd, *args], stdin=subprocess.DEVNULL, capture_output=True,
                              text=True, encoding="utf-8", errors="replace")

    def local(text):
        return from_windows_path(text) if cross_host else text

    root = git(home, "rev-parse", "--show-toplevel")
    if root.returncode != 0 or path_key(local(root.stdout.rstrip("\r\n"))) != path_key(str(destination)):
        return fail("destination_is_not_worktree_root")
    live_branch = git(home, "branch", "--show-current")
    if live_branch.returncode != 0 or live_branch.stdout.rstrip("\r\n") != branch:
        return fail("destination_branch_mismatch")
    head = git(home, "rev-parse", "HEAD")
    if head.returncode != 0 or head.stdout.strip().lower() != landed.lower():
        return fail("destination_head_mismatch")
    listing = git(home, "worktree", "list", "--porcelain")
    if listing.returncode != 0:
        return fail("worktree_list_failed")

    def registered_keys():
        listed = git(home, "worktree", "list", "--porcelain")
        return None if listed.returncode != 0 else {path_key(local(e["path"])) for e in parse_worktrees(listed.stdout)}

    entries = parse_worktrees(listing.stdout)
    by_key = {path_key(local(entry["path"])): entry for entry in entries}
    main_key = path_key(local(entries[0]["path"])) if entries else None
    dest_key = path_key(str(destination))

    for raw in requested:
        display = os.path.abspath(raw)
        wanted = path_key(raw)
        entry = by_key.get(wanted)
        if wanted == dest_key or wanted == main_key:
            skip(display, "destination_or_main_worktree")
            continue
        if entry is None:
            skip(display, "not_a_registered_worktree")
            continue
        if entry["locked"]:
            skip(display, "worktree_locked")
            continue
        if entry["prunable"]:
            skip(display, "worktree_prunable")
            continue
        if not entry["branch"]:
            skip(display, "detached_head")
            continue
        if not SHA.fullmatch(entry["head"]) or set(entry["head"]) == {"0"}:
            skip(display, "not_merged_into_landed")
            continue
        ancestry = git(home, "merge-base", "--is-ancestor", entry["head"], landed)
        if ancestry.returncode != 0:
            skip(display, "not_merged_into_landed" if ancestry.returncode == 1 else "ancestry_check_failed")
            continue
        status = git(entry["path"], "status", "--porcelain", "--untracked-files=all")
        if status.returncode != 0:
            skip(display, "status_check_failed")
            continue
        if status.stdout.strip():
            skip(display, "dirty_or_untracked_files")
            continue
        if dry_run:
            result["would_delete"].append(display)
            continue
        removal, detail = None, None
        for attempt in range(2):
            removal = git(home, "worktree", "remove", "--force", entry["path"])
            if removal.returncode == 0:
                break
            detail = removal.stderr.strip() or removal.stdout.strip() or f"git worktree remove exited {removal.returncode}"
            if attempt == 0 and TRANSIENT_LOCK.search(detail):
                time.sleep(RETRY_SECONDS)
            else:
                break
        leftover = Path(local(entry["path"]))
        if os.path.lexists(leftover):
            try:
                os.rmdir(leftover)
            except OSError:
                pass
        keys = registered_keys() if removal.returncode != 0 else set()
        if removal.returncode != 0 and (keys is None or wanted in keys):
            errors.append({"path": display, "error": "worktree_remove_failed", "detail": detail})
        elif os.path.lexists(leftover):
            errors.append({"path": display, "error": "directory_left_behind"})
        else:
            result["deleted"].append(display)

    if not dry_run and result["deleted"]:
        pruned = git(home, "worktree", "prune")
        result["pruned"] = pruned.returncode == 0
        if pruned.returncode != 0:
            errors.append({"path": str(destination), "error": "worktree_prune_failed", "detail": pruned.stderr.strip()})
    if errors:
        result["errors"] = errors
    else:
        result["ok"] = True
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--destination", type=Path, required=True)
    parser.add_argument("--branch", required=True)
    parser.add_argument("--landed", required=True)
    parser.add_argument("--worktree", action="append", required=True, metavar="PATH",
                        help="Absolute path of a task-created worker worktree. Repeat for each worktree.")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    try:
        result = cleanup(args.destination, args.branch, args.landed, args.worktree, args.dry_run)
    except (OSError, ValueError) as exc:
        result = {"ok": False, "destination": str(args.destination), "branch": args.branch, "landed": args.landed,
                  "dry_run": args.dry_run, "deleted": [], "would_delete": [], "pruned": False, "reason": "cleanup_failed",
                  "skipped": [{"path": os.path.abspath(p), "reason": "cleanup_failed"} for p in args.worktree],
                  "errors": [{"error": str(exc)}]}
    print(json.dumps(result))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
