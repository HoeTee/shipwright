#!/usr/bin/env python3
"""Run the Shipwright statechart engine and record its model and candidate inputs."""

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys


def file_hash(path):
    if path.is_symlink():
        return sha256(os.fsencode(os.readlink(path))).hexdigest()
    with path.open("rb") as source:
        digest = sha256()
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def git(worktree, *args):
    return subprocess.check_output(
        ["git", "-C", str(worktree), *args],
        env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"},
    )


def candidate(worktree):
    head = git(worktree, "rev-parse", "HEAD").decode("ascii").strip()
    diff = ("diff", "--binary", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none")
    untracked = git(worktree, "ls-files", "--others", "--exclude-standard", "-z")
    file_hashes = {
        os.fsdecode(name): file_hash(worktree / os.fsdecode(name))
        for name in untracked.split(b"\0") if name
    }
    tracked = {
        "index": sha256(git(worktree, *diff, "--cached", "HEAD", "--")).hexdigest(),
        "worktree": sha256(git(worktree, *diff, "--")).hexdigest(),
    }
    contents = json.dumps([tracked, file_hashes], sort_keys=True).encode()
    return {"worktree": str(worktree), "head": head, "changes_sha256": sha256(contents).hexdigest()}


def run(args):
    worktree = Path(os.fsdecode(git(args.worktree, "rev-parse", "--show-toplevel").rstrip(b"\r\n"))).resolve()
    out = args.out.resolve()
    if out.is_relative_to(worktree) or out.exists():
        raise ValueError("Use a new evidence directory outside the target worktree.")

    spec = args.spec.resolve(strict=True)
    config = (args.config or spec.with_suffix(".cfg")).resolve(strict=True)
    view = args.view.resolve(strict=True) if args.view else None
    inputs = [spec, config, *args.input]
    if view:
        inputs.append(view)
    inputs = {path.resolve(strict=True) for path in inputs}
    source = {str(path): file_hash(path) for path in sorted(inputs)}
    before = candidate(worktree)

    engine = Path(__file__).resolve().parents[2] / "shipwright-prove-create/scripts/statechart/statechart.ts"
    command = ["node", "--disable-warning=ExperimentalWarning", str(engine),
               str(spec), "--config", str(config), "--out", str(out)]
    if view:
        command.extend(["--view", str(view)])
    version = subprocess.check_output(["node", "--version"], text=True).strip()
    result = subprocess.run(command, cwd=worktree, check=False)
    if result.returncode not in (0, 1):
        return result.returncode if result.returncode > 0 else 2

    if before != candidate(worktree) or any(file_hash(Path(path)) != digest for path, digest in source.items()):
        raise ValueError("Candidate or model input changed. The engine artifacts are unbound; rerun on a stable candidate.")
    if not (out / "report.md").is_file() or not (out / "tlc.out").is_file():
        raise ValueError("The engine did not produce the expected report and TLC log.")

    receipt = {
        "candidate": before,
        "scope": args.scope,
        "inputs": source,
        "model": str(spec),
        "command": command,
        "node": version,
        "result": "counterexample" if result.returncode == 1 else "model check completed",
        "exit_code": result.returncode,
        "artifacts": {path.name: file_hash(path) for path in sorted(out.iterdir()) if path.is_file()},
    }
    with (out / "candidate.json").open("x", encoding="utf-8") as manifest:
        json.dump(receipt, manifest, indent=2)
        manifest.write("\n")
    return result.returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("spec", type=Path)
    parser.add_argument("--worktree", type=Path, required=True)
    parser.add_argument("--scope", required=True, help="Checked property and bounds")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--config", type=Path)
    parser.add_argument("--view", type=Path)
    parser.add_argument("--input", type=Path, action="append", default=[])
    try:
        return run(parser.parse_args())
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"statechart: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
