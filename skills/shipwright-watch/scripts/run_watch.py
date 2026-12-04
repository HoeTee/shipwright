#!/usr/bin/env python3
"""Run one watch check with an OS-owned repository lock and the selected host."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

HOST_ARGS = {"claude": ["-p"], "codex": ["exec"], "opencode": ["run"], "cursor-agent": ["-p"]}
PROMPT = "Use shipwright-watch. Run one check. The runner already holds the repository lock; do not acquire a second lock."


def repo_identity(repo: Path) -> tuple[Path, str]:
    done = subprocess.run(["git", "-C", str(repo), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                          capture_output=True, text=True, check=True)
    common = os.path.normcase(str(Path(done.stdout.strip()).resolve()))
    return repo.resolve(), hashlib.sha256(os.fsencode(common)).hexdigest()[:20]


@contextmanager
def repository_lock(root: Path, key: str):
    root.mkdir(parents=True, exist_ok=True)
    # Never unlink a lock file: waiters must keep locking the same inode.
    stream = (root / (key + ".lock")).open("a+b")
    try:
        stream.seek(0, os.SEEK_END)
        if stream.tell() == 0:
            stream.write(b"\0")
            stream.flush()
        stream.seek(0)
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except (BlockingIOError, OSError):
            yield False
            return
        try:
            yield True
        finally:
            stream.seek(0)
            if os.name == "nt":
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
    finally:
        stream.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--host", choices=HOST_ARGS, required=True)
    parser.add_argument("--state-dir", type=Path, default=Path.home() / ".shipwright" / "watch")
    parser.add_argument("--dry-run", action="store_true", help="print argv and repository key; do not run host or acquire lock")
    args = parser.parse_args()
    try:
        repo, key = repo_identity(args.repo)
        command = [args.host, *HOST_ARGS[args.host], PROMPT]
        if args.dry_run:
            print(json.dumps({"repo": str(repo), "key": key, "argv": command}))
            return 0
        with repository_lock(args.state_dir, key) as acquired:
            if not acquired:
                print("watch: another check holds this repository lock; skipped")
                return 0
            owner = {"pid": os.getpid(), "started": datetime.now(timezone.utc).isoformat(),
                     "repo": str(repo), "key": key, "host": args.host}
            (args.state_dir / (key + ".owner.json")).write_text(json.dumps(owner), encoding="utf-8")
            with (args.state_dir / (key + ".log")).open("a", encoding="utf-8") as log:
                log.write(json.dumps(owner) + "\n")
                log.flush()
                result = subprocess.run(command, cwd=repo, stdout=log, stderr=subprocess.STDOUT)
                log.write(f"watch: exited {result.returncode}\n")
                return result.returncode
    except (OSError, subprocess.SubprocessError) as error:
        print(f"watch: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
