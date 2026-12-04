#!/usr/bin/env python3
"""Project-local Shipwright verification state, check execution, and H4 validation.

This is the one canonical implementation used by every host adapter. It uses
only the Python standard library. State and evidence live under the target
project's ``.shipwright/`` directory and are never part of the version snapshot
they describe.

Commands:
  prepare       start or resume a task record and inventory local assets
  define        define an executable check with assertions and inputs
  select        choose checks from .shipwright/reliability.md using changed paths
  run           execute a check and store objective exit/output evidence
  observe       record a shell result already produced by a host
  dispose       account for one project asset class during H3 housekeeping
  validate      run H4 checks without writing completion
  finish        validate, then mark the task complete or blocked
  status        print a compact resumable status
  continuation  record one OpenCode idle continuation attempt
  classify      correct the classification of an existing execution
  regression    add a confirmed regression case
  inventory     list detected local verification assets

State is written atomically. The ``run``/``observe`` result files are excluded
from snapshots and check input hashing, so recording a result never invalidates
the business evidence it represents.
"""

from __future__ import annotations

import argparse
import fnmatch
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from contextlib import contextmanager
from functools import wraps
from pathlib import Path, PurePosixPath

SCHEMA = 1
LIFECYCLE_VERSION = 1
SCOPE_FILE_LIMIT = 5000
SCOPE_BYTE_LIMIT = 64 * 1024 * 1024
SCOPE_FILE_BYTE_LIMIT = 16 * 1024 * 1024
TURN_PURPOSES = ("answer", "plan", "review", "edit", "verify")
_LOCKS = threading.local()
TASK_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$")
CHECK_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
ASSET_CLASSES = (
    "agents",
    "review",
    "reliability",
    "verify",
    "features",
    "harness",
    "tests",
    "regressions",
    "runtime",
    "dependencies",
)
ASSET_STATUSES = ("updated", "unchanged", "pending", "blocked")
TEST_DIRECTORIES = ("tests", "test", "spec", "specs", "e2e", "__tests__")
VERIFY_DIRECTORIES = ("skills", ".opencode/skills", ".claude/skills", ".agents/skills")
DEPENDENCY_FILES = (".gitignore", ".shipwright/.gitignore", "package.json", "package-lock.json", "pnpm-lock.yaml",
                    "yarn.lock", "pyproject.toml", "requirements.txt", "requirements-dev.txt", "uv.lock", "poetry.lock",
                    "Pipfile.lock", "Cargo.toml", "Cargo.lock", "go.mod", "go.sum", "Gemfile", "Gemfile.lock",
                    "composer.json", "composer.lock")
CHECK_KINDS = ("unit", "e2e", "property", "differential", "static", "manual", "other")
CHECK_CLASSES = (
    "passed",
    "expected_failure",
    "unexpected_success",
    "product_failure",
    "environment",
    "tool",
    "unknown",
    "no_tests",
    "insufficient_tests",
)
EXCLUDED_PARTS = {
    ".git",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
}
EXCLUDED_PREFIXES = (".shipwright/state", ".shipwright/evidence", ".shipwright/runtime", ".shipwright/cache")
EXCLUDED_PATHS = {".shipwright/.gitignore"}
ZERO_TESTS = re.compile(
    r"\b(?:ran|collected|running)\s+0\s+tests?\b"
    r"|\b0\s+tests?\s+(?:passed|run|collected|found)\b"
    r"|\bno\s+tests?\s+(?:ran|found|collected|to\s+run)\b"
    r"|\btests?:\s*0\b"
    r"|\b0\s+passing\b",
    re.I,
)
ENV_SIGNALS = (
    "connection refused",
    "econnrefused",
    "could not resolve host",
    "network is unreachable",
    "temporary failure in name resolution",
    "permission denied",
    "access is denied",
    "no space left",
    "disk quota exceeded",
    "out of memory",
    "docker daemon is not running",
    "cannot connect to the docker daemon",
    "timed out",
)
TOOL_SIGNALS = (
    "command not found",
    "is not recognized as an internal or external command",
    "no such file or directory",
    "cannot find module",
    "module not found",
    "modulenotfounderror",
    "python was not found",
    "python3: not found",
    "is not installed",
    "make: ***",
    "error: could not find",
)
LINK = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
INLINE_REF = re.compile(r"`((?:\.\.?/)[^`\s<>*{}$]+)`")


class VerificationError(Exception):
    """A deterministic user-facing error, not an internal crash."""


def trace_event(root: Path, event: str, **fields):
    """Observations cannot authorize, block, or satisfy verification."""
    filename = Path(__file__).with_name("agent_trace.py")
    if not filename.is_file():
        return None
    name = "_shipwright_trace_" + hashlib.sha256(str(filename).encode()).hexdigest()[:12]
    try:
        module = sys.modules.get(name)
        if module is None:
            spec = importlib.util.spec_from_file_location(name, filename)
            module = importlib.util.module_from_spec(spec)
            sys.modules[name] = module
            spec.loader.exec_module(module)
        metadata = dict(fields.pop("metadata", {}))
        for key in set(fields).intersection(module.METADATA_FIELDS):
            metadata[key] = fields.pop(key)
        if metadata:
            fields["metadata"] = metadata
        return module.emit(root, event, **fields)
    except Exception:
        return None


def utcnow() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def sha_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", "replace")).hexdigest()


def sha_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def task_slug(task: str) -> str:
    raw = str(task or "").strip()
    if not TASK_ID.match(raw):
        raise VerificationError(
            "task id must start with a letter or digit and contain only letters, digits, '.', '_' or '-'"
        )
    if len(raw) <= 80:
        return raw
    return raw[:70] + "-" + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:10]


def project_root(value: str) -> Path:
    root = Path(value or ".").expanduser().resolve()
    if not root.is_dir():
        raise VerificationError(f"project directory does not exist: {root}")
    return root


def state_dir(root: Path) -> Path:
    return root / ".shipwright" / "state"


def evidence_root(root: Path) -> Path:
    return root / ".shipwright" / "evidence"


def state_path(root: Path, task: str) -> Path:
    return state_dir(root) / (task_slug(task) + ".json")


def rel_posix(root: Path, path: Path) -> str:
    try:
        return path.resolve().relative_to(root).as_posix()
    except ValueError as error:
        raise VerificationError(f"path escapes project: {path}") from error


def is_excluded(rel: str) -> bool:
    parts = PurePosixPath(rel).parts
    if any(part in EXCLUDED_PARTS for part in parts):
        return True
    if rel in EXCLUDED_PATHS:
        return True
    return any(rel == prefix or rel.startswith(prefix + "/") for prefix in EXCLUDED_PREFIXES)


def internal_runtime_path(value: str) -> bool:
    return ".git" in PurePosixPath(value).parts or any(
        value == prefix or value.startswith(prefix + "/") for prefix in EXCLUDED_PREFIXES)


def safe_relative(value: str, allow_glob: bool = False) -> str:
    raw = str(value or "").strip().replace("\\", "/")
    if not raw:
        raise VerificationError("path is empty")
    if raw.startswith("/") or re.match(r"^[A-Za-z]:", raw):
        raise VerificationError(f"path must be project-relative: {value}")
    parts = PurePosixPath(raw).parts
    if ".." in parts:
        raise VerificationError(f"path must not contain '..': {value}")
    if not allow_glob and any(ch in raw for ch in "*?[]"):
        raise VerificationError(f"literal path must not contain wildcards: {value}")
    while raw.startswith("./"):
        raw = raw[2:]
    return raw


def safe_existing(root: Path, value: str) -> Path | None:
    try:
        rel = safe_relative(value)
    except VerificationError:
        return None
    path = (root / rel).resolve()
    try:
        path.relative_to(root)
    except ValueError:
        return None
    return path if path.exists() else None


@contextmanager
def state_lock(path: Path, timeout: float = 10.0):
    path.parent.mkdir(parents=True, exist_ok=True)
    key = str(path.resolve())
    held = getattr(_LOCKS, "held", None)
    if held is None:
        held = _LOCKS.held = set()
    if key in held:
        yield
        return
    lock = path.with_suffix(path.suffix + ".lock")
    deadline = time.monotonic() + timeout
    handle = None
    while time.monotonic() < deadline:
        try:
            handle = os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            break
        except FileExistsError:
            try:
                if time.time() - lock.stat().st_mtime > 60:
                    lock.unlink(missing_ok=True)
                    continue
            except OSError:
                pass
            time.sleep(0.02)
    if handle is None:
        raise VerificationError(f"could not acquire state lock: {lock}")
    try:
        os.write(handle, str(os.getpid()).encode("ascii"))
        os.close(handle)
        held.add(key)
        yield
    finally:
        held.discard(key)
        try:
            lock.unlink(missing_ok=True)
        except OSError:
            pass


def read_json(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError as error:
        raise VerificationError(f"file not found: {path}") from error
    except ValueError as error:
        raise VerificationError(f"invalid JSON in {path}: {error}") from error
    if not isinstance(data, dict):
        raise VerificationError(f"expected a JSON object in {path}")
    return data


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(data, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    os.replace(temporary, path)


def load_state(root: Path, task: str) -> dict:
    path = state_path(root, task)
    if not path.is_file():
        raise VerificationError(f"task state does not exist: {path}")
    return read_json(path)


def save_state(root: Path, task: str, state: dict) -> None:
    state["schema"] = SCHEMA
    state["updated_utc"] = utcnow()
    with state_lock(state_path(root, task)):
        write_json(state_path(root, task), state)


def task_transaction(function):
    """Keep a read/modify/write transaction under the same process lock."""
    @wraps(function)
    def locked(root, task, *args, **kwargs):
        with state_lock(state_path(root, task)):
            return function(root, task, *args, **kwargs)
    return locked


def session_path(root: Path, session: str) -> Path:
    return state_dir(root) / "sessions" / (task_slug(session) + ".json")


def new_lifecycle() -> dict:
    return {"status": "active", "reason": None, "source_prompt_id": None,
            "updated_at": utcnow(), "generation": 0, "history": []}


def migration_ready(root: Path, state: dict) -> bool:
    migration = state.get("lifecycle_migration")
    if not migration:
        return True
    manifest = state_dir(root) / "migrations" / (task_slug(state["task"]) + ".json")
    backup = safe_existing(root, migration.get("backup", ""))
    return bool(manifest.is_file() and read_json(manifest).get("status") == "complete"
                and backup is not None and sha_file(backup) == migration.get("backup_sha256"))


def migrate_lifecycle(root: Path, task: str, state: dict) -> dict:
    """Back up bytes before the additive migration; retry safely after interruption."""
    if state.get("lifecycle_version") == LIFECYCLE_VERSION and "lifecycle" in state:
        migration = state.get("lifecycle_migration")
        if migration:
            backup = safe_existing(root, migration.get("backup", ""))
            if backup is None or sha_file(backup) != migration.get("backup_sha256"):
                raise VerificationError("lifecycle migration backup is missing or changed")
            manifest = state_dir(root) / "migrations" / (task_slug(task) + ".json")
            if not manifest.is_file() or read_json(manifest).get("status") != "complete":
                write_json(manifest, dict(migration, status="complete"))
        return state
    if state.get("schema") != SCHEMA:
        raise VerificationError("state schema is not supported")
    backup = state_dir(root) / "backups" / (task_slug(task) + ".schema1.json")
    manifest = state_dir(root) / "migrations" / (task_slug(task) + ".json")
    backup.parent.mkdir(parents=True, exist_ok=True)
    if not backup.exists():
        # The task transaction protects this immutable backup from concurrent writers.
        data = state_path(root, task).read_bytes()
        with backup.open("xb") as handle:
            handle.write(data)
    migration = {"version": LIFECYCLE_VERSION, "backup": rel_posix(root, backup),
                 "backup_sha256": sha_file(backup), "status": "prepared"}
    write_json(manifest, migration)
    state["lifecycle_version"] = LIFECYCLE_VERSION
    state["lifecycle"] = new_lifecycle()
    state["lifecycle_migration"] = dict(migration, status="complete")
    save_state(root, task, state)
    write_json(manifest, dict(migration, status="complete"))
    return state


def scope_snapshot(root: Path, assets_only: bool = False, required: list[str] | None = None) -> dict:
    """Inspect bounded project content, including projects without Git."""
    files: dict[str, dict] = {}
    errors: list[str] = []
    truncated = False
    total = 0
    excluded_dirs = EXCLUDED_PARTS | {".cache", "cache", ".venv", "venv"}
    paths = set()
    tracked_paths = set()
    inside_git = git(root, "rev-parse", "--is-inside-work-tree")
    mode = "git_candidate_files" if inside_git and inside_git.strip() == "true" else "bounded_project_files"
    if mode == "git_candidate_files":
        listed = git(root, "ls-files", "-z", "--cached")
        untracked = git(root, "ls-files", "-z", "--others", "--exclude-standard") if listed is not None else None
        if listed is None or untracked is None:
            errors.append("git_candidate_enumeration_failed")
        else:
            tracked_paths.update(item for item in listed.split("\0") if item)
            paths.update(tracked_paths)
            paths.update(item for item in untracked.split("\0") if item)
    else:
        if (root / ".git").exists():
            errors.append("git_candidate_enumeration_failed")
        def walk_error(error):
            errors.append(str(getattr(error, "filename", "scan_error")))
        for directory, dirs, names in os.walk(root, followlinks=False, onerror=walk_error):
            base = Path(directory)
            kept = []
            for name in sorted(dirs):
                child = base / name
                rel = child.relative_to(root).as_posix()
                if name in excluded_dirs or is_excluded(rel):
                    continue
                if child.is_symlink():
                    errors.append("symlink_directory_not_followed:" + rel)
                    continue
                kept.append(name)
            dirs[:] = kept
            paths.update((base / name).relative_to(root).as_posix() for name in names)
    forced_paths = set()
    for pattern in list(required or []) + (known_asset_paths(root) if assets_only else []):
        rel = safe_relative(pattern, allow_glob=True)
        if internal_runtime_path(rel):
            errors.append("verification_runtime_input:" + rel)
            continue
        force = is_excluded(rel)
        matches = list(root.glob(rel)) if any(char in rel for char in "*?[") else [root / rel]
        for match in matches:
            if match.is_dir() and not match.is_symlink():
                matched = {path.relative_to(root).as_posix() for path in match.rglob("*") if path.is_file() or path.is_symlink()}
            else:
                matched = {match.relative_to(root).as_posix()}
            paths.update(matched)
            if force:
                forced_paths.update(matched)
    for rel in sorted(paths):
        if assets_only and not asset_classes_for_path(rel):
            continue
        if (internal_runtime_path(rel) or (is_excluded(rel) and rel not in forced_paths and rel not in tracked_paths)) and not (assets_only and rel == ".shipwright/.gitignore"):
            continue
        if len(files) >= SCOPE_FILE_LIMIT:
            truncated = True
            break
        path = root / rel
        try:
            if path.is_symlink() or any(parent.is_symlink() for parent in path.parents if parent != root and root in parent.parents):
                files[rel] = {"symlink": True}
                errors.append("symlink_not_followed:" + rel)
                continue
            if not path.exists():
                files[rel] = {"deleted": True}
                continue
            size = path.stat().st_size
            if size > SCOPE_FILE_BYTE_LIMIT or total + size > SCOPE_BYTE_LIMIT:
                files[rel] = {"size": size, "unhashed": True}
                truncated = True
                continue
            files[rel] = {"size": size, "sha256": sha_file(path)}
            total += size
        except OSError:
            files[rel] = {"unreadable": True}
            errors.append("unreadable:" + rel)
    return {"files": files, "captured_utc": utcnow(), "coverage": {
        "mode": mode, "complete": not truncated and not errors,
        "truncated": truncated, "errors": errors, "scanned_files": len(files),
        "scanned_bytes": total, "file_limit": SCOPE_FILE_LIMIT,
        "byte_limit": SCOPE_BYTE_LIMIT, "excluded_directories": sorted(excluded_dirs),
        "limitations": ["external effects and files changed then restored are not observed"],
    }}


def start_turn(root: Path, session: str, turn: str | None = None,
               source_id: str | None = None, origin: str = "user") -> dict:
    task_slug(session)
    if origin not in ("user", "hook"):
        raise VerificationError("turn origin must be user or hook")
    ensure_runtime_ignore(root)
    turn = task_slug(turn or source_id or ("turn-" + uuid.uuid4().hex))
    source_id = task_slug(source_id or turn)
    path = session_path(root, session)
    with state_lock(path):
        state = read_json(path) if path.is_file() else {
            "schema": 1, "session": session, "sources": {}, "turn_events": {},
            "work_item_ids": [], "legacy_work_item_ids": [], "created_utc": utcnow()}
        events = state.setdefault("turn_events", {})
        sources = state.setdefault("sources", {})
        if turn in events or source_id in sources:
            known = events.get(turn)
            if known is None or known.get("source_prompt_id") != source_id:
                raise VerificationError("turn/source event conflicts with an existing event")
            if sources[source_id].get("origin") != origin:
                raise VerificationError("turn source origin cannot be changed")
            return {"ok": True, "session": session, "turn": turn, "source_id": source_id,
                    "deduplicated": True, "stale": state.get("current_turn", {}).get("id") != turn,
                    "current_turn": state.get("current_turn"),
                    "legacy_work_item_ids": state.get("legacy_work_item_ids", [])}
        # A session-named schema-1 task is a historical reference, never a binding.
        legacy = state_path(root, session)
        if legacy.is_file() and session not in state.get("legacy_work_item_ids", []):
            with state_lock(legacy):
                migrate_lifecycle(root, session, load_state(root, session))
            state.setdefault("legacy_work_item_ids", []).append(session)
            if session not in state["work_item_ids"]:
                state["work_item_ids"].append(session)
        current = {"id": turn, "purpose": None, "registration": "pending",
                   "work_item_ids": [], "source_prompt_id": source_id,
                   "paths": [], "baseline": None, "started_at": utcnow()}
        sources[source_id] = {"id": source_id, "origin": origin, "session": session,
                              "turn": turn, "recorded_at": utcnow()}
        events[turn] = {"source_prompt_id": source_id, "started_at": current["started_at"]}
        state["current_turn"] = current
        state["updated_at"] = utcnow()
        write_json(path, state)
        return {"ok": True, "session": session, "turn": turn, "source_id": source_id,
                "current_turn": current, "legacy_work_item_ids": state["legacy_work_item_ids"]}


def register_turn(root: Path, session: str, turn: str, purpose: str,
                  work_items: list[str], paths: list[str] | None = None) -> dict:
    if purpose not in TURN_PURPOSES:
        raise VerificationError("unknown turn purpose")
    work_items = list(dict.fromkeys(task_slug(item) for item in work_items))
    if purpose in ("edit", "verify") and not work_items:
        raise VerificationError("edit/verify requires at least one explicit work item")
    declared = [safe_relative(item).rstrip("/") for item in
                (paths if paths is not None else (["plans/"] if purpose == "plan" else []))]
    if purpose != "plan" and declared:
        raise VerificationError("declared paths are supported for plan turns only")
    if any(is_excluded(item) or item == "." for item in declared):
        raise VerificationError("plan paths must identify project documents")
    path = session_path(root, session)
    with state_lock(path):
        if not path.is_file():
            raise VerificationError("scope_registration_required: no current turn")
        state = read_json(path)
        current = state.get("current_turn", {})
        if current.get("id") != turn:
            raise VerificationError("stale_turn: registration must match the current turn")
        if current.get("registration") == "registered":
            if (current.get("purpose"), current.get("work_item_ids"), current.get("paths")) == (purpose, work_items, declared):
                return {"ok": True, "session": session, "turn": turn, "deduplicated": True, "current_turn": current}
            raise VerificationError("turn is already registered; start a new turn to change scope")
        if purpose in ("edit", "verify", "plan") and current.get("baseline") is None:
            current["baseline"] = scope_snapshot(root, required=known_asset_paths(root))
        if purpose in ("edit", "verify"):
            # Validate all existing items before preparing any new item.
            for task in work_items:
                if state_path(root, task).is_file():
                    lifecycle = load_state(root, task).get("lifecycle", new_lifecycle())
                    if lifecycle["status"] != "active":
                        raise VerificationError(f"explicit_resume_required:{task}")
            for task in work_items:
                with state_lock(state_path(root, task)):
                    prepare(root, task, mode=purpose)
                    item = load_state(root, task)
                    if item["lifecycle"]["status"] != "active":
                        raise VerificationError(f"explicit_resume_required:{task}")
                    item["scope"] = {"session_id": session, "turn_id": turn,
                                     "generation": item["lifecycle"]["generation"]}
                    save_state(root, task, item)
        current.update(purpose=purpose, registration="registered", work_item_ids=work_items, paths=declared)
        state["work_item_ids"] = list(dict.fromkeys(state.get("work_item_ids", []) + work_items))
        state["updated_at"] = utcnow()
        write_json(path, state)
        return {"ok": True, "session": session, "turn": turn, "current_turn": current}


def read_session(root: Path, session: str) -> dict:
    path = session_path(root, session)
    return read_json(path) if path.is_file() else {}


def session_context(root: Path, session: str) -> dict:
    state = read_session(root, session)
    if not state:
        return {"ok": True, "session": session, "state": "none", "current_turn": None, "work_items": {}}
    current = state.get("current_turn")
    metadata = None if current is None else {key: value for key, value in current.items() if key != "baseline"}
    items = {}
    for task in (current or {}).get("work_item_ids", []):
        item = load_state(root, task)
        items[task] = {key: item.get(key) for key in ("lifecycle", "completion")}
    return {"ok": True, "session": session, "state": "present", "current_turn": metadata,
            "legacy_work_item_ids": state.get("legacy_work_item_ids", []), "work_items": items}


def session_status(root: Path, session: str) -> dict:
    context = session_context(root, session)
    state = read_session(root, session)
    context.update(current_turn=state.get("current_turn"), sources=state.get("sources", {}))
    context["work_items"] = {task: status(root, task) for task in state.get("work_item_ids", [])}
    return context


def inspect_turn_changes(root: Path, session: str, candidate: dict | None = None) -> dict:
    state = read_session(root, session)
    current = state.get("current_turn")
    if not current:
        return {"changed_paths": [], "disallowed_paths": [],
                "coverage": {"complete": False, "limitations": ["no turn baseline"]}}
    baseline = current.get("baseline")
    if baseline is None or current.get("purpose") not in ("edit", "verify", "plan"):
        return {"changed_paths": [], "disallowed_paths": [],
                "coverage": {"complete": True, "mode": "read_only_turn", "limitations": ["project files were not inspected"]}}
    after = candidate if candidate is not None else scope_snapshot(root)
    old_files, new_files = baseline.get("files", {}), after["files"]
    changed = sorted(path for path in set(old_files) | set(new_files)
                     if old_files.get(path) != new_files.get(path))
    allowed = current.get("paths", []) if current.get("purpose") == "plan" else []
    disallowed = [path for path in changed if not any(path == item or path.startswith(item + "/") for item in allowed)]
    coverage = dict(after["coverage"])
    coverage["baseline_complete"] = bool(baseline.get("coverage", {}).get("complete"))
    coverage["complete"] = coverage["complete"] and coverage["baseline_complete"]
    return {"changed_paths": changed, "disallowed_paths": disallowed, "coverage": coverage}


def trusted_source(root: Path, source: str, session: str | None = None) -> dict:
    if not source or not str(source).strip():
        raise VerificationError("a recorded user prompt source is required")
    task_slug(source)
    folder = state_dir(root) / "sessions"
    matches = []
    candidates = [session_path(root, session)] if session else sorted(folder.glob("*.json"))
    for path in candidates:
        if not path.is_file():
            continue
        state = read_json(path)
        record = state.get("sources", {}).get(source)
        if record is not None:
            matches.append((state, record))
    if len(matches) != 1 or matches[0][1].get("origin") != "user":
        raise VerificationError("source must uniquely reference a recorded user prompt, not hook or repository text")
    state, record = matches[0]
    if state.get("current_turn", {}).get("source_prompt_id") != source:
        raise VerificationError("source refers to a stale user prompt")
    return record


@task_transaction
def _lifecycle_change(root: Path, task: str, action: str, source: str,
                     reason: str = "", session: str | None = None) -> dict:
    record = trusted_source(root, source, session)
    state = load_state(root, task)
    index = read_json(session_path(root, record["session"]))
    references = index.get("work_item_ids", []) + index.get("legacy_work_item_ids", [])
    if task not in references and state.get("scope", {}).get("session_id") != record["session"]:
        raise VerificationError("source session does not reference this work item; explicitly bind or import it first")
    state = migrate_lifecycle(root, task, state)
    lifecycle = state["lifecycle"]
    event_key = f"{action}:{source}"
    if any(item.get("event_key") == event_key for item in lifecycle["history"]):
        return {"ok": True, "task": task, "deduplicated": True, "lifecycle": lifecycle}
    old = lifecycle["status"]
    if action == "resume":
        if old == "active":
            raise VerificationError("work item is already active")
        new, outcome = "active", "resumed"
        lifecycle["generation"] += 1
        state["stage"] = "active"
        state["completion"] = {"status": "incomplete", "reasons": ["resumed generation requires new evidence"], "utc": None}
        if state.get("mode") == "edit":
            state["housekeeping"] = default_housekeeping()
        state.pop("scope", None)
    elif action == "suspend":
        if old != "active":
            raise VerificationError("only an active work item can be suspended")
        new, outcome = "suspended", "suspended"
    elif action in ("user_resolved", "cancelled"):
        if old == "closed":
            raise VerificationError("work item is already closed")
        new, outcome = "closed", action
    else:
        raise VerificationError("unknown lifecycle outcome")
    lifecycle.update(status=new, reason=outcome, source_prompt_id=source, updated_at=utcnow())
    lifecycle["history"].append({"event_key": event_key, "from": old, "to": new,
        "reason": outcome, "note": str(reason), "source_prompt_id": source,
        "session": record["session"], "turn": record["turn"],
        "generation": lifecycle["generation"], "updated_at": lifecycle["updated_at"]})
    save_state(root, task, state)
    return {"ok": True, "task": task, "lifecycle": lifecycle, "verification_passed": False}


def lifecycle_change(root: Path, task: str, action: str, source: str,
                     reason: str = "", session: str | None = None) -> dict:
    record = trusted_source(root, source, session)
    path = session_path(root, record["session"])
    # All operations that need both locks use session -> task ordering.
    with state_lock(path):
        result = _lifecycle_change(root, task, action, source, reason, session)
        index = read_json(path)
        if task not in index.setdefault("work_item_ids", []):
            index["work_item_ids"].append(task)
            index["updated_at"] = utcnow()
            write_json(path, index)
        return result


def close_task(root: Path, task: str, outcome: str, source: str, reason: str = "") -> dict:
    if outcome not in ("user_resolved", "cancelled"):
        raise VerificationError("close outcome must be user_resolved or cancelled")
    return lifecycle_change(root, task, outcome, source, reason)


def suspend_task(root: Path, task: str, source: str, reason: str = "") -> dict:
    return lifecycle_change(root, task, "suspend", source, reason)


def resume_task(root: Path, task: str, session: str, source: str) -> dict:
    return lifecycle_change(root, task, "resume", source, session=session)


def execution_context(root: Path, state: dict) -> dict:
    lifecycle = state.get("lifecycle", new_lifecycle())
    if lifecycle["status"] != "active":
        raise VerificationError("explicit_resume_required: work item is not active")
    if not migration_ready(root, state):
        raise VerificationError("lifecycle_migration_incomplete: retry prepare before execution")
    context = dict(state.get("scope", {}))
    context["generation"] = lifecycle["generation"]
    if context.get("session_id"):
        # Read atomically replaced index without taking the session lock: registration
        # holds session then task locks, so taking the reverse order would deadlock.
        path = session_path(root, context["session_id"])
        current = read_json(path).get("current_turn", {}) if path.is_file() else {}
        if (current.get("id") != context.get("turn_id") or current.get("registration") != "registered"
                or current.get("purpose") not in ("edit", "verify")
                or state.get("task") not in current.get("work_item_ids", [])):
            raise VerificationError("scope_registration_required: canonical run needs a current edit/verify binding")
    return context


def finish_session(root: Path, session: str, reviews: dict | None = None) -> dict:
    path = session_path(root, session)
    with state_lock(path):
        context = session_context(root, session)
        current = context.get("current_turn")
        if not current:
            return {"ok": False, "session": session, "state": "none", "reply_allowed": False,
                    "verification_passed": False, "reasons": ["no_session_context"], "work_items": {}}
        purpose = current.get("purpose")
        states = [load_state(root, task) for task in current.get("work_item_ids", [])]
        inspection = project_inspection(root, states) if purpose in ("edit", "verify", "plan") else None
        changes = inspect_turn_changes(root, session, inspection["candidate"] if inspection else None)
        reasons = []
        warnings = []
        if reviews:
            if purpose not in ("edit", "verify") or current.get("registration") != "registered":
                raise VerificationError("scope_registration_required: maintenance needs the current edit/verify turn")
            if set(reviews) - set(current.get("work_item_ids", [])):
                raise VerificationError("scope_registration_required: review refers to an unbound work item")
        if purpose not in ("edit", "verify") and changes["disallowed_paths"]:
            warnings.append("scope_paths_changed")
        results = {}
        active_results = []
        if purpose in ("edit", "verify"):
            for task in current.get("work_item_ids", []):
                with state_lock(state_path(root, task)):
                    item = load_state(root, task)
                    lifecycle = item.get("lifecycle", new_lifecycle())
                    if lifecycle["status"] == "active" or lifecycle.get("reason") == "verified_complete":
                        binding = item.get("scope", {})
                        if (binding.get("session_id") != session or binding.get("turn_id") != current["id"]):
                            raise VerificationError("scope_registration_required: work item belongs to another current binding")
                        judgment = (reviews or {}).get(task)
                        machine_review = resolve_maintenance_judgment(root, item, judgment, inspection) if judgment is not None else None
                        result = finish(root, task, machine_review, inspection)
                        active_results.append(result)
                        reasons.extend(f"{task}:{reason}" for reason in result["reasons"])
                    else:
                        result = {"ok": False, "task": task, "reasons": [],
                                  "verification_passed": False, "lifecycle": lifecycle,
                                  "completion": item.get("completion", {})}
                    results[task] = result
        if not changes["coverage"]["complete"]:
            if active_results:
                reasons.append("scope_snapshot_incomplete")
            else:
                warnings.append("scope_snapshot_incomplete")
        passed = bool(active_results) and len(active_results) == len(results) and all(item["ok"] for item in active_results) and not reasons
        result = {"ok": not reasons, "session": session, "turn": current["id"], "purpose": purpose,
                "reply_allowed": not reasons, "verification_passed": passed,
                "reasons": list(dict.fromkeys(reasons)), "warnings": warnings,
                "work_items": results, "changes": changes}
        trace_event(root, "session.finished", session_id=session, turn_id=current["id"],
                    status="passed" if passed else "allowed" if not reasons else "blocked",
                    reason_code=result["reasons"][0] if result["reasons"] else "none",
                    evidence_refs=[rel_posix(root, path)])
        index = read_json(path)
        index["last_completion"] = {
            "turn": current["id"], "result": result,
            "fingerprints": {task: completion_fingerprint(root, load_state(root, task), inspection)
                             for task in current.get("work_item_ids", [])} if inspection else {},
        }
        write_json(path, index)
        return result


def completion_fingerprint(root: Path, state: dict, inspection: dict) -> str:
    evidence = {}
    for execution in state.get("executions", []):
        for rel in execution.get("evidence", {}).values():
            path = safe_existing(root, rel)
            try:
                evidence[rel] = sha_file(path) if path and path.is_file() else None
            except OSError:
                evidence[rel] = None
    material = {"state": state, "candidate": inspection["candidate"], "evidence": evidence,
                "versions": {key: check_versions(root, check, inspection)
                             for key, check in state.get("checks", {}).items()}}
    material["candidate"] = {key: value for key, value in inspection["candidate"].items() if key != "captured_utc"}
    return sha_text(json.dumps(material, sort_keys=True))


def stop_session(root: Path, session: str) -> dict:
    context = session_context(root, session)
    current = context.get("current_turn") or {}
    cached = read_session(root, session).get("last_completion")
    if not cached or cached.get("turn") != current.get("id"):
        return finish_session(root, session)
    if current.get("purpose") not in ("edit", "verify"):
        return cached["result"]
    states = [load_state(root, task) for task in current.get("work_item_ids", [])]
    if states:
        inspection = project_inspection(root, states)
        fingerprints = {state["task"]: completion_fingerprint(root, state, inspection) for state in states}
        if fingerprints != cached.get("fingerprints"):
            result = dict(cached["result"], ok=False, reply_allowed=False, verification_passed=False,
                          reasons=["completion_stale"])
            with state_lock(session_path(root, session)):
                index = read_json(session_path(root, session))
                index["stop_result"] = {"turn": current.get("id"), "reasons": result["reasons"], "utc": utcnow()}
                write_json(session_path(root, session), index)
            return result
    return cached["result"]


def git(root: Path, *args: str) -> str | None:
    try:
        done = subprocess.run(
            ["git", "-C", str(root), *args],
            capture_output=True,
            text=True, encoding="utf-8", errors="replace",
            timeout=15,
            env=dict(os.environ, GIT_OPTIONAL_LOCKS="0"),
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return done.stdout if done.returncode == 0 else None


def parse_porcelain(data: str) -> list[dict]:
    entries: list[dict] = []
    atoms = data.split("\0")
    index = 0
    while index < len(atoms):
        entry = atoms[index]
        index += 1
        if not entry:
            continue
        status = entry[:2]
        path = entry[3:] if len(entry) > 3 else ""
        original = None
        if "R" in status or "C" in status:
            if index < len(atoms):
                original = atoms[index]
                index += 1
        if path:
            entries.append({"path": path.replace("\\", "/"), "status": status, "original": original})
    return entries


def current_snapshot(root: Path) -> dict:
    head = git(root, "rev-parse", "HEAD")
    status = git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all")
    dirty: list[dict] = []
    if status is not None:
        for entry in parse_porcelain(status):
            if is_excluded(entry["path"]):
                continue
            path = root / entry["path"]
            item = {
                "path": entry["path"],
                "status": entry["status"],
            }
            if entry.get("original"):
                item["original"] = entry["original"].replace("\\", "/")
            if path.is_file():
                try:
                    item["sha256"] = sha_file(path)
                    item["size"] = path.stat().st_size
                except OSError:
                    item["unreadable"] = True
            else:
                item["deleted"] = True
            dirty.append(item)
    dirty.sort(key=lambda item: item["path"])
    material = "\n".join(
        f"{item['path']}\0{item.get('sha256', '')}\0{item['status']}\0{item.get('deleted', False)}"
        for item in dirty
    )
    digest = sha_text(f"{(head or '').strip()}\n{material}")
    return {
        "git_head": (head or "").strip() or None,
        "dirty": dirty,
        "dirty_count": len(dirty),
        "digest": digest,
        "captured_utc": utcnow(),
    }


def files_under(root: Path, directory: Path, limit: int = 5000) -> list[str]:
    found: list[str] = []
    if not directory.exists():
        return found
    for path in sorted(directory.rglob("*")):
        if not path.is_file():
            continue
        rel = rel_posix(root, path)
        if is_excluded(rel):
            continue
        found.append(rel)
        if len(found) >= limit:
            break
    return found


def asset_classes_for_path(path: str) -> list[str]:
    parts = PurePosixPath(path).parts
    classes = []
    if path in ("AGENTS.md", "CLAUDE.md"):
        classes.append("agents")
    if path == "REVIEW.md":
        classes.append("review")
    if path == ".shipwright/reliability.md":
        classes.append("reliability")
    for base in VERIFY_DIRECTORIES:
        if path.startswith(base + "/") and parts[len(PurePosixPath(base).parts)].startswith("verify-"):
            classes.append("verify")
            if "features" in parts[len(PurePosixPath(base).parts) + 1:]:
                classes.append("features")
            break
    if path.startswith(".shipwright/harness/"):
        classes.append("harness")
    filename = parts[-1] if parts else ""
    if (any(part in TEST_DIRECTORIES for part in parts[:-1])
            or filename.endswith("_test.go")
            or (filename.startswith("test_") and filename.endswith(".py"))
            or re.search(r"\.(?:test|spec)\.[A-Za-z0-9]+$", filename)):
        classes.append("tests")
    if path.startswith(".shipwright/regressions/"):
        classes.append("regressions")
    if path in DEPENDENCY_FILES or filename in DEPENDENCY_FILES:
        classes.append("dependencies")
    return classes


def asset_directory(path: str) -> bool:
    return not is_excluded(path)


def known_asset_paths(root: Path) -> list[str]:
    paths = {"AGENTS.md", "CLAUDE.md", "REVIEW.md", ".shipwright/reliability.md", *DEPENDENCY_FILES,
             *TEST_DIRECTORIES, ".shipwright/harness", ".shipwright/regressions"}
    for folder in VERIFY_DIRECTORIES:
        base = root / folder
        if base.is_dir():
            paths.update(path.relative_to(root).as_posix() for path in base.glob("verify-*") if path.is_dir())
    paths.update(path.relative_to(root).as_posix() for path in root.glob("test_*.py"))
    return sorted(path for path in paths if (root / path).exists())


def project_asset_facts(root: Path, snapshot: dict | None = None) -> dict:
    snapshot = snapshot if snapshot is not None else scope_snapshot(root, assets_only=True)
    assets = {asset: {"files": {}, "complete": bool(snapshot["coverage"]["complete"])} for asset in ASSET_CLASSES}
    for path, facts in snapshot["files"].items():
        for asset in asset_classes_for_path(path):
            assets[asset]["files"][path] = facts
    runtime_ignore = root / ".shipwright/.gitignore"
    if runtime_ignore.is_file():
        assets["dependencies"]["files"][".shipwright/.gitignore"] = {
            "size": runtime_ignore.stat().st_size, "sha256": sha_file(runtime_ignore)}
    return assets


def project_inspection(root: Path, states=()) -> dict:
    required = known_asset_paths(root)
    for state in states:
        for check in state.get("checks", {}).values():
            required.extend(check.get("inputs", []))
            required.extend(verifier_patterns(root, check))
    candidate = scope_snapshot(root, required=list(dict.fromkeys(required)))
    return {"candidate": candidate, "project_assets": project_asset_facts(root, candidate),
            "versions": {}, "task_assets": {}, "worktree": None}


def inventory_project(root: Path, task: str, facts: dict | None = None) -> dict:
    facts = facts if facts is not None else project_asset_facts(root)
    inventory = {}
    for asset in ASSET_CLASSES:
        paths = sorted(facts[asset]["files"])
        if asset == "runtime":
            if state_path(root, task).exists():
                paths.append(rel_posix(root, state_path(root, task)))
            if (evidence_root(root) / task_slug(task)).is_dir():
                paths.append(rel_posix(root, evidence_root(root) / task_slug(task)) + "/")
        paths = sorted(set(paths))
        inventory[asset] = {"present": bool(paths), "count": len(paths), "paths": paths[:50],
                            "complete": facts[asset]["complete"]}
    return inventory


def ensure_runtime_ignore(root: Path) -> None:
    folder = root / ".shipwright"
    folder.mkdir(parents=True, exist_ok=True)
    ignore = folder / ".gitignore"
    if not ignore.exists():
        ignore.write_text(
            "# Shipwright runtime state and evidence (generated, do not commit)\n"
            "/.gitignore\n"
            "state/\n"
            "evidence/\n"
            "runtime/\n"
            "cache/\n"
            "plugin.log\n",
            encoding="utf-8",
        )
    else:
        existing = ignore.read_text(encoding="utf-8")
        missing = [line for line in ("runtime/", "cache/") if line not in existing.splitlines()]
        if missing:
            ignore.write_text(existing.rstrip("\n") + "\n" + "\n".join(missing) + "\n", encoding="utf-8")


def item_id(value: object, index: int) -> str:
    raw = re.sub(r"[^A-Za-z0-9._-]+", "-", str(value or "").strip()).strip("-")
    return raw[:64] or f"item-{index}"


def reliability_item(raw: dict, index: int) -> dict | None:
    if not isinstance(raw, dict):
        return None
    trigger = raw.get("trigger", raw.get("triggers", []))
    if isinstance(trigger, str):
        trigger = [part.strip() for part in trigger.split(",") if part.strip()]
    if not isinstance(trigger, list):
        return None
    trigger = [str(part).strip() for part in trigger if str(part).strip()]
    check = raw.get("check", raw.get("command"))
    if isinstance(check, list):
        check = " ".join(str(part) for part in check)
    behavior = raw.get("behavior", raw.get("behaviour"))
    pass_rule = raw.get("pass", raw.get("assertion", raw.get("assertions")))
    if isinstance(pass_rule, list):
        pass_rule = "; ".join(str(part) for part in pass_rule if str(part).strip())
    kind = raw.get("kind", "unit")
    if kind not in CHECK_KINDS:
        kind = "other"
    inputs = raw.get("inputs", raw.get("input", []))
    if isinstance(inputs, str):
        inputs = [inputs]
    if not isinstance(inputs, list):
        inputs = []
    verifiers = raw.get("verifiers", raw.get("verifier", []))
    if isinstance(verifiers, str):
        verifiers = [verifiers]
    if not isinstance(verifiers, list):
        verifiers = []
    return {
        "id": item_id(raw.get("id"), index),
        "trigger": trigger,
        "behavior": str(behavior or "").strip(),
        "check": str(check or "").strip(),
        "pass": str(pass_rule or "").strip(),
        "source": str(raw.get("source", "")).strip(),
        "kind": kind,
        "inputs": [str(part) for part in inputs if str(part).strip()],
        "verifiers": [str(part) for part in verifiers if str(part).strip()],
        "required": bool(raw.get("required", True)),
    }


def parse_reliability(root: Path) -> tuple[list[dict], str | None]:
    path = root / ".shipwright" / "reliability.md"
    if not path.is_file():
        return [], None
    text = path.read_text(encoding="utf-8", errors="replace")
    items: list[dict] = []
    for block in re.findall(r"```json\s*(.*?)```", text, re.S):
        try:
            data = json.loads(block)
        except ValueError:
            continue
        raw_items = data.get("items") if isinstance(data, dict) else data
        if not isinstance(raw_items, list):
            continue
        for index, raw in enumerate(raw_items):
            item = reliability_item(raw, index)
            if item:
                items.append(item)
    if not items:
        for section in re.split(r"(?m)^##\s+", text)[1:]:
            heading, _, body = section.partition("\n")
            data: dict = {"id": heading.strip()}
            for line in body.splitlines():
                match = re.match(r"\s*[-*]\s*([A-Za-z_]+)\s*:\s*(.+)", line)
                if match:
                    data[match.group(1).lower()] = match.group(2).strip()
            item = reliability_item(data, len(items))
            if item and item["trigger"] and item["check"]:
                items.append(item)
    seen: dict[str, int] = {}
    for item in items:
        seen[item["id"]] = seen.get(item["id"], 0) + 1
    return items, hashlib.sha256(text.encode("utf-8", "replace")).hexdigest()


def item_digest(item: dict) -> str:
    material = json.dumps(
        {
            "id": item["id"],
            "trigger": item["trigger"],
            "behavior": item["behavior"],
            "check": item["check"],
            "pass": item["pass"],
            "source": item["source"],
            "kind": item["kind"],
            "inputs": item["inputs"],
            "verifiers": item["verifiers"],
            "required": item["required"],
        },
        sort_keys=True,
    )
    return sha_text(material)


def trigger_match(pattern: str, path: str) -> bool:
    pattern = str(pattern).replace("\\", "/")
    while pattern.startswith("./"):
        pattern = pattern[2:]
    path = str(path).replace("\\", "/")
    if not pattern:
        return False
    if pattern.endswith("/**"):
        prefix = pattern[:-3]
        return path == prefix or path.startswith(prefix + "/")
    if "/" not in pattern:
        return fnmatch.fnmatchcase(path.rsplit("/", 1)[-1], pattern)
    try:
        return PurePosixPath(path).match(pattern)
    except ValueError:
        return fnmatch.fnmatchcase(path, pattern)


def collect_paths(root: Path, patterns: list[str]) -> tuple[list[dict], list[str]]:
    found: dict[str, dict] = {}
    missing: list[str] = []
    for pattern in patterns:
        try:
            rel = safe_relative(pattern, allow_glob=True)
        except VerificationError:
            missing.append(str(pattern))
            continue
        if internal_runtime_path(rel):
            missing.append("verification_runtime_input:" + rel)
            continue
        force = is_excluded(rel)
        base = root / rel
        matches: list[Path] = []
        if any(ch in rel for ch in "*?[]"):
            matches = sorted(root.glob(rel))
        elif base.is_file():
            matches = [base]
        elif base.is_dir():
            matches = sorted(base.rglob("*"))
        else:
            missing.append(rel)
            continue
        for path in matches:
            if not path.is_file():
                continue
            item_rel = rel_posix(root, path)
            if item_rel in found or internal_runtime_path(item_rel) or (is_excluded(item_rel) and not force):
                continue
            try:
                found[item_rel] = {
                    "path": item_rel,
                    "sha256": sha_file(path),
                    "size": path.stat().st_size,
                }
            except OSError:
                missing.append(item_rel)
    return [found[key] for key in sorted(found)], sorted(set(missing))


def verify_skill_paths(root: Path) -> list[str]:
    found: list[str] = []
    for base in ("skills", ".opencode/skills", ".claude/skills", ".agents/skills"):
        folder = root / base
        if not folder.is_dir():
            continue
        for path in sorted(folder.glob("verify-*/SKILL.md")):
            found.append(rel_posix(root, path))
    return found


def verifier_patterns(root: Path, check: dict) -> list[str]:
    patterns = list(check.get("verifiers") or [])
    harness = root / ".shipwright" / "harness"
    if harness.is_dir():
        patterns.append(".shipwright/harness/**")
    for skill in verify_skill_paths(root):
        patterns.append(str(PurePosixPath(skill).parent) + "/**")
    return patterns


def compute_versions(root: Path, check: dict, inspection: dict | None = None) -> dict:
    key = json.dumps(check, sort_keys=True)
    if inspection is not None and key in inspection["versions"]:
        return inspection["versions"][key]
    inputs, input_missing = collect_paths(root, list(check.get("inputs") or []))
    verifiers, verifier_missing = collect_paths(root, verifier_patterns(root, check))
    definition = ({key: check.get(key) for key in (
        "argv", "cwd", "kind", "required", "expect", "assertions", "inputs", "verifiers", "min_tests")}
        if "argv" in check else {
            "command": check.get("command"),
            "cwd": check.get("cwd", "."),
            "kind": check.get("kind"),
            "expect": check.get("expect", "success"),
            "min_tests": check.get("min_tests"),
        })
    input_material = json.dumps(
        {**definition, "files": inputs,
         **({"environment": environment_version(root, check)} if check.get("environment_tracking") else {})},
        sort_keys=True,
    )
    verifier_material = json.dumps(verifiers, sort_keys=True)
    result = {
        "input_version": sha_text(input_material),
        "verifier_version": sha_text(verifier_material),
        "inputs": inputs,
        "verifiers": verifiers,
        "input_missing": input_missing,
        "verifier_missing": verifier_missing,
    }
    if inspection is not None:
        inspection["versions"][key] = result
    return result


def check_versions(root: Path, check: dict, inspection: dict | None = None) -> dict:
    if inspection is None:
        return compute_versions(root, check)
    key = json.dumps(check, sort_keys=True)
    if key not in inspection["versions"]:
        inspection["versions"][key] = compute_versions(root, check)
    return inspection["versions"][key]


def environment_version(root: Path, check: dict) -> str:
    keys = ("PATH", "PYTHONPATH", "VIRTUAL_ENV", "NODE_OPTIONS", "NODE_ENV", "GOFLAGS",
            "GOMOD", "GOWORK", "GOOS", "GOARCH", "RUSTFLAGS", "JAVA_HOME", "TMPDIR", "GOCACHE")
    command = (check.get("argv") or [sys.executable])[0]
    workdir = (root / check.get("cwd", ".")).resolve()
    resolution_error = None
    try:
        _, tools = runner_plan(check.get("argv") or [command], workdir)
    except VerificationError as error:
        tools, resolution_error = [], str(error)
    paths = [Path(sys.executable), *tools]
    material = {
        "platform": sys.platform, "python": sys.version,
        "variables": {key: sha_text(os.environ.get(key, "")) for key in keys},
        "tools": {str(path): sha_file(path) if path.is_file() else None for path in paths},
        "resolution_error": resolution_error,
        "dependencies": {name: sha_file(root / name) for name in DEPENDENCY_FILES
                         if name not in (".gitignore", ".shipwright/.gitignore") and (root / name).is_file()},
    }
    return sha_text(json.dumps(material, sort_keys=True))


def normalize_check(item: dict) -> dict:
    return {
        "id": item["id"],
        "command": item["check"],
        "cwd": ".",
        "kind": item["kind"],
        "required": item["required"],
        "expect": "success",
        "assertions": [item["pass"] or item["behavior"]],
        "inputs": item["inputs"],
        "verifiers": item["verifiers"],
        "source": item["source"] or "reliability",
    }


def select_from_reliability(root: Path, state: dict, items: list[dict], snapshot: dict | None = None) -> dict:
    snapshot = snapshot or current_snapshot(root)
    changed = [entry["path"] for entry in snapshot.get("dirty", [])]
    selected: list[dict] = []
    skipped: list[dict] = []
    for item in items:
        matched = [path for path in changed if any(trigger_match(trigger, path) for trigger in item["trigger"])]
        if not matched:
            skipped.append({"id": item["id"], "reason": "no changed path matched trigger"})
            continue
        if not item["check"]:
            skipped.append({"id": item["id"], "reason": "no executable check command"})
            continue
        if not item["pass"]:
            skipped.append({"id": item["id"], "reason": "no pass criterion or assertion"})
            continue
        check = state["checks"].get(item["id"])
        if check is None:
            check = normalize_check(item)
            state["checks"][item["id"]] = check
        selected.append({"id": item["id"], "matched": matched, "trigger": item["trigger"], "source": item["source"]})
    return {"changed": changed, "selected": selected, "skipped": skipped, "selected_utc": utcnow()}


def default_housekeeping() -> dict:
    return {asset: {"status": "pending"} for asset in ASSET_CLASSES}


def trusted_execution_output(root: Path, execution: dict) -> str | None:
    evidence = execution.get("evidence", {})
    paths = {key: safe_existing(root, evidence.get(key, "")) for key in ("stdout", "stderr", "record")}
    if any(path is None or not path.is_file() for path in paths.values()):
        return None
    try:
        record = read_json(paths["record"])
        output = paths["stdout"].read_text(encoding="utf-8") + "\n" + paths["stderr"].read_text(encoding="utf-8")
    except (OSError, UnicodeError, VerificationError):
        return None
    if (record.get("check") != execution.get("check") or record.get("exit_code") != execution.get("exit_code")
            or record.get("input_version") != execution.get("input_version")
            or record.get("verifier_version") != execution.get("verifier_version")
            or record.get("output_digest") != sha_text(output)):
        return None
    return output


def maintenance_asset_facts(root: Path, state: dict, inspection: dict | None = None) -> dict:
    if inspection is not None and state["task"] in inspection["task_assets"]:
        return inspection["task_assets"][state["task"]]
    assets = project_asset_facts(root) if inspection is None else {
        key: {"files": dict(value["files"]), "complete": value["complete"]}
        for key, value in inspection["project_assets"].items()}
    runtime = assets["runtime"] = {"files": {}, "complete": True}
    generation = state.get("lifecycle", {}).get("generation", 0)
    for execution in state.get("executions", []):
        check = state.get("checks", {}).get(execution.get("check"))
        if (not check or execution.get("generation", 0) != generation or execution.get("late")
                or execution.get("source", "runner") != "runner" or execution.get("class") != "passed"):
            continue
        versions = check_versions(root, check, inspection)
        if (execution.get("input_version") != versions["input_version"]
                or execution.get("verifier_version") != versions["verifier_version"]):
            continue
        output = trusted_execution_output(root, execution)
        if output is None or minimum_reason(check, executed_test_count(output)[0]):
            continue
        record_path = execution.get("evidence", {}).get("record")
        runtime["files"][record_path] = {"sha256": sha_file(root / record_path), "index": execution.get("index")}
    if inspection is not None:
        inspection["task_assets"][state["task"]] = assets
    if inspection is not None:
        inspection["task_assets"][state["task"]] = assets
    return assets


def maintenance_summary(root: Path, state: dict, current: dict | None = None, inspection: dict | None = None) -> dict:
    current = current if current is not None else maintenance_asset_facts(root, state, inspection)
    baseline = state.get("baseline", {}).get("maintenance_assets", {})
    assets = {}
    for asset in ASSET_CLASSES:
        old, new = baseline.get(asset), current[asset]
        complete = bool(old and old.get("complete") and new["complete"])
        status = ("unknown" if not complete else "changed" if old.get("files") != new["files"]
                  else "unchanged" if new["files"] else "absent")
        assets[asset] = {"status": status, "complete": complete, "count": len(new["files"])}
    digest = sha_text(json.dumps({"generation": state.get("lifecycle", {}).get("generation", 0),
                                 "baseline": baseline, "current": current}, sort_keys=True))
    review = state.get("maintenance_review", {})
    return {"snapshot": digest, "complete": all(row["complete"] for row in assets.values()),
            "assets": assets, "review_required": review.get("snapshot") != digest}


def maintenance_view(root: Path, state: dict, current: dict | None = None, inspection: dict | None = None) -> dict:
    inspection = inspection if inspection is not None else project_inspection(root, [state])
    current = current if current is not None else maintenance_asset_facts(root, state, inspection)
    summary = maintenance_summary(root, state, current)
    candidate = inspection["candidate"]
    complete = bool(candidate["coverage"]["complete"])
    material = {
        "project": str(root.resolve()), "task": state["task"],
        "generation": state.get("lifecycle", {}).get("generation", 0),
        "scope": state.get("scope", {}), "candidate": candidate["files"],
        "maintenance": summary["snapshot"],
        "checks": {key: check_versions(root, check, inspection) for key, check in state.get("checks", {}).items()},
        "definitions": {key: {name: value for name, value in check.items() if name != "defined_utc"}
                        for key, check in state.get("checks", {}).items()},
    }
    view_ref = "view-" + sha_text(json.dumps(material, sort_keys=True)) if complete else None
    return {
        "view_ref": view_ref, "coverage_complete": complete,
        "review_required": (summary["review_required"] or view_ref is None
                            or state.get("maintenance_review", {}).get("view_ref") != view_ref),
        "assets": summary["assets"],
        "needs_decisions": [asset for asset, facts in summary["assets"].items()
                            if asset != "runtime" and facts["status"] in ("changed", "unknown")],
        "new_assets": "Consider whether this task needs new rules, regressions or verification assets.",
        **({"limitations": candidate["coverage"]} if not complete else {}),
    }


def resolve_maintenance_judgment(root: Path, state: dict, review: dict, inspection: dict | None = None) -> dict:
    allowed = {"view_ref", "reviewed_all_assets", "basis", "new_assets", "decisions"}
    if not isinstance(review, dict) or set(review) - allowed:
        raise VerificationError("complete review accepts view_ref, reviewed_all_assets, basis, new_assets and decisions")
    execution_scope = state.get("scope", {})
    if not execution_scope.get("session_id"):
        raise VerificationError("scope_registration_required: complete needs a bound current session")
    current = maintenance_asset_facts(root, state, inspection)
    view = maintenance_view(root, state, current, inspection)
    if not view["view_ref"] or review.get("view_ref") != view["view_ref"]:
        error = VerificationError("maintenance view is stale or incomplete; inspect current status and reassess")
        error.maintenance = view
        raise error
    if review.get("reviewed_all_assets") is not True:
        raise VerificationError("reviewed_all_assets must be true, including the need for new assets")
    basis = review.get("basis")
    if not isinstance(basis, str) or not basis.strip():
        raise VerificationError("a basis for the all-assets and new-knowledge judgment is required")
    new_assets = review.get("new_assets")
    if new_assets not in ("none_needed", "addressed", "blocked"):
        raise VerificationError("new_assets must be none_needed, addressed or blocked")
    decisions = review.get("decisions", {})
    if not isinstance(decisions, dict) or set(decisions) - set(ASSET_CLASSES):
        raise VerificationError("decisions must map known asset classes")
    if "runtime" in decisions:
        raise VerificationError("runtime is derived from canonical executions; do not submit a runtime decision")
    if new_assets == "blocked":
        raise VerificationError("new_assets_unresolved: finish the required assets before completion")
    if new_assets == "addressed" and not any(
        isinstance(row, dict) and row.get("status") == "updated" for row in decisions.values()
    ):
        raise VerificationError("new_assets addressed requires an explicit updated asset decision")
    machine_decisions = {}
    for asset, decision in decisions.items():
        if not isinstance(decision, dict) or set(decision) - {"status", "note"}:
            raise VerificationError(f"{asset} accepts status and note; evidence references are generated")
        status, note = decision.get("status"), decision.get("note", "")
        if status not in ("updated", "unchanged", "blocked") or not isinstance(note, str) or not note.strip():
            raise VerificationError(f"{asset} needs updated|unchanged|blocked and a concrete note")
        machine_decisions[asset] = {
            "status": status, "note": note,
            "evidence": sorted(current[asset]["files"]) or ["snapshot"],
        }
    return {"snapshot": maintenance_summary(root, state, current)["snapshot"], "view_ref": view["view_ref"],
            "reviewed_all_assets": True, "basis": basis, "decisions": machine_decisions}


def public_complete(root: Path, session: str, task: str | None = None, review: dict | None = None) -> dict:
    reviews = None
    if review is not None:
        if task:
            reviews = {task: review}
        elif isinstance(review, dict) and set(review) == {"reviews"} and isinstance(review["reviews"], dict):
            reviews = review["reviews"]
        else:
            raise VerificationError("complete --review needs --task, or a reviews object keyed by task")
    if task:
        current = (session_context(root, session).get("current_turn") or {})
        if (current.get("purpose") not in ("edit", "verify")
                or current.get("registration") != "registered"
                or task not in current.get("work_item_ids", [])):
            raise VerificationError("scope_registration_required: complete does not grant edit authority")
    return finish_session(root, session, reviews)


def public_check(root: Path, task: str, payload: dict | None = None, check_id: str | None = None) -> dict:
    definition = None
    if payload is not None:
        if not isinstance(payload, dict):
            raise VerificationError("check input must be an object")
        raw = dict(payload)
        raw.setdefault("schema", 1)
        raw.setdefault("id", "check-" + sha_text(json.dumps(payload, sort_keys=True))[:20])
        if raw.get("kind", "unit") in ("unit", "property", "differential", "e2e"):
            raw.setdefault("min_tests", 1)
        definition = parse_check_spec(root, raw)
        if not definition["inputs"]:
            raise VerificationError("check needs the real source/config input paths; they cannot be empty")
        definition["source"] = "public"
        definition["environment_tracking"] = 1
        check_id = definition["id"]
    if not check_id:
        raise VerificationError("check needs --spec or --id")
    result = execute_check(root, task, check_id, definition)
    state = load_state(root, task)
    own_execution = next((row for row in state.get("executions", [])
                          if row.get("evidence") == result["evidence"]), {})
    return {key: value for key, value in {
        "ok": bool(result["ok"] and not result["late"]), "task": task, "check": check_id,
        "class": result["class"], "late": result["late"], "exit_code": result["exit_code"],
        "actual_tests": result["actual_tests"], "test_count_basis": result["test_count_basis"],
        "duration_ms": result["duration_ms"], "evidence": result["evidence"],
        "output_tail": own_execution.get("output_tail", ""), "maintenance": maintenance_view(root, state),
    }.items()}


def apply_maintenance_review(root: Path, state: dict, review: dict, inspection: dict | None = None) -> dict:
    if set(review) - {"snapshot", "view_ref", "reviewed_all_assets", "basis", "decisions"}:
        raise VerificationError("unknown maintenance review fields")
    if review.get("reviewed_all_assets") is not True:
        raise VerificationError("reviewed_all_assets must be true and include the need for new knowledge or assets")
    if not isinstance(review.get("basis"), str) or not review["basis"].strip():
        raise VerificationError("maintenance review needs a basis considering the need for new knowledge or assets")
    current = maintenance_asset_facts(root, state, inspection)
    summary = maintenance_summary(root, state, current)
    if not isinstance(review.get("snapshot"), str) or review["snapshot"] != summary["snapshot"]:
        raise VerificationError("maintenance review snapshot is stale; inspect current maintenance and review again")
    view = maintenance_view(root, state, current, inspection)
    if not view["view_ref"] or ("view_ref" in review and review["view_ref"] != view["view_ref"]):
        raise VerificationError("maintenance view is stale or incomplete; inspect current status and reassess")
    decisions = review.get("decisions", {})
    if not isinstance(decisions, dict) or set(decisions) - set(ASSET_CLASSES):
        raise VerificationError("decisions must map known asset classes to review decisions")
    rows = {}
    for asset, decision in decisions.items():
        if not isinstance(decision, dict) or set(decision) - {"status", "evidence", "note"}:
            raise VerificationError(f"invalid maintenance decision: {asset}")
        status = decision.get("status")
        evidence = string_list(decision.get("evidence", []), f"{asset}.evidence")
        note = decision.get("note", "")
        if status not in ASSET_STATUSES or not isinstance(note, str):
            raise VerificationError(f"invalid maintenance status/note: {asset}")
        if status in ("updated", "unchanged") and not evidence:
            raise VerificationError(f"explicit maintenance decision for {asset} needs evidence")
        if status == "blocked" and not note.strip():
            raise VerificationError(f"blocked maintenance decision for {asset} needs a note")
        if any(not evidence_valid(root, state, item) for item in evidence):
            raise VerificationError(f"maintenance evidence does not resolve: {asset}")
        rows[asset] = {"status": status, "evidence": evidence, "note": note,
                       "review_snapshot": summary["snapshot"], "utc": utcnow()}
    housekeeping = state.setdefault("housekeeping", default_housekeeping())
    runtime = current["runtime"]["files"]
    for asset, facts in summary["assets"].items():
        if asset in rows:
            housekeeping[asset] = rows[asset]
        elif housekeeping.get(asset, {}).get("status") == "blocked":
            continue
        elif asset == "runtime" and runtime:
            housekeeping[asset] = {"status": "updated", "evidence": sorted(runtime),
                "note": "canonical current-generation execution evidence reviewed", "review_snapshot": summary["snapshot"]}
        elif facts["complete"] and facts["status"] in ("unchanged", "absent"):
            housekeeping[asset] = {"status": "unchanged", "evidence": ["snapshot"],
                "note": review["basis"], "review_snapshot": summary["snapshot"]}
        else:
            housekeeping[asset] = {"status": "pending", "review_snapshot": summary["snapshot"]}
    state["maintenance_review"] = {"snapshot": summary["snapshot"], "view_ref": view["view_ref"], "basis": review["basis"],
                                   "reviewed_all_assets": True, "utc": utcnow()}
    return dict(summary, review_required=False)


def read_payload(value: str, label: str) -> dict:
    if value != "-":
        return read_json(Path(value).expanduser().resolve())
    try:
        data = json.loads(sys.stdin.read())
    except ValueError as error:
        raise VerificationError(f"{label} input is not valid JSON: {error}") from error
    if not isinstance(data, dict):
        raise VerificationError(f"{label} must be a JSON object")
    return data


def string_list(value: object, name: str, nonempty: bool = False) -> list[str]:
    if not isinstance(value, list) or any(not isinstance(item, str) or not item.strip() or "\0" in item for item in value):
        raise VerificationError(f"{name} must be an array of nonempty strings")
    if nonempty and not value:
        raise VerificationError(f"{name} must not be empty")
    return list(value)


def parse_check_spec(root: Path, raw: dict) -> dict:
    fields = {"schema", "id", "argv", "assertions", "inputs", "verifiers", "kind", "cwd", "required", "expect", "min_tests"}
    unknown = set(raw) - fields
    if unknown:
        raise VerificationError("unknown check fields: " + ", ".join(sorted(unknown)))
    if type(raw.get("schema")) is not int or raw["schema"] != 1:
        raise VerificationError("check schema must be 1")
    check_id = raw.get("id")
    if not isinstance(check_id, str) or not CHECK_ID.fullmatch(check_id):
        raise VerificationError("check id must be 1-64 letters, digits, '.', '_' or '-'")
    argv = raw.get("argv")
    if (not isinstance(argv, list) or not argv or any(not isinstance(item, str) or "\0" in item for item in argv)
            or not argv[0].strip()):
        raise VerificationError("argv must be a nonempty array of strings with a nonempty executable")
    assertions = string_list(raw.get("assertions"), "assertions", nonempty=True)
    inputs = [safe_relative(item, allow_glob=True) for item in string_list(raw.get("inputs"), "inputs")]
    verifiers = [safe_relative(item, allow_glob=True) for item in string_list(raw.get("verifiers"), "verifiers")]
    kind, expect, required = raw.get("kind", "unit"), raw.get("expect", "success"), raw.get("required", True)
    if kind not in CHECK_KINDS or expect not in ("success", "failure") or type(required) is not bool:
        raise VerificationError("kind/expect/required must be a supported kind, success|failure, and boolean")
    cwd = raw.get("cwd", ".")
    if not isinstance(cwd, str) or not cwd.strip() or "\0" in cwd:
        raise VerificationError("cwd must be a nonempty project-relative string")
    cwd = safe_relative(cwd)
    if safe_existing(root, cwd) is None or not (root / cwd).is_dir():
        raise VerificationError("cwd must resolve to a project directory")
    minimum = raw.get("min_tests")
    if "min_tests" in raw and (type(minimum) is not int or minimum <= 0):
        raise VerificationError("min_tests must be a positive integer")
    return {"id": check_id, "argv": list(argv), "command": json.dumps(argv, ensure_ascii=False),
            "assertions": assertions, "inputs": inputs, "verifiers": verifiers, "cwd": cwd,
            "kind": kind, "required": required, "expect": expect, "min_tests": minimum,
            "source": "structured", "defined_utc": utcnow()}


@task_transaction
def prepare(root: Path, task: str, mode: str = "edit", baseline: str | None = None, select: bool = True) -> dict:
    if mode not in ("edit", "review", "verify"):
        raise VerificationError("mode must be edit, review, or verify")
    task_slug(task)
    ensure_runtime_ignore(root)
    state_dir(root).mkdir(parents=True, exist_ok=True)
    snapshot = current_snapshot(root)
    if baseline:
        snapshot["baseline_ref"] = baseline
    existing = state_path(root, task).is_file()
    items, reliability_digest = parse_reliability(root)
    if existing:
        state = load_state(root, task)
        if state.get("schema") != SCHEMA:
            raise VerificationError("state schema is not supported; start a new task")
        state = migrate_lifecycle(root, task, state)
        if state["lifecycle"]["status"] != "active":
            return {"ok": True, "task": task, "mode": state["mode"], "stage": state["stage"],
                    "resumed": False, "explicit_resume_required": True,
                    "lifecycle": state["lifecycle"], "checks": sorted(state["checks"])}
        for asset in ASSET_CLASSES:
            state.setdefault("housekeeping", {}).setdefault(asset, {"status": "pending"})
    else:
        state = {
            "schema": SCHEMA,
            "lifecycle_version": LIFECYCLE_VERSION,
            "lifecycle": new_lifecycle(),
            "task": task,
            "project": str(root),
            "mode": mode,
            "stage": "active",
            "created_utc": utcnow(),
            "baseline": snapshot,
            "checks": {},
            "executions": [],
            "observations": [],
            "selection": {"changed": [], "selected": [], "skipped": []},
            "housekeeping": default_housekeeping(),
            "attempts": {"continuations": 0},
            "limits": {"doc_bytes": 262144, "snapshot_files": 5000},
            "completion": {"status": "incomplete", "reasons": ["task not finished"], "utc": None},
        }
    asset_facts = maintenance_asset_facts(root, state)
    state["inventory"] = inventory_project(root, task, asset_facts)
    if not existing:
        state["baseline"]["maintenance_assets"] = asset_facts
    state["baseline"].setdefault("trusted_reliability", {item["id"]: item_digest(item) for item in items})
    state["baseline"].setdefault("reliability_digest", reliability_digest)
    state["baseline"].setdefault("trusted_rules", {
        rel: (sha_file(root / rel) if (root / rel).is_file() else None)
        for rel in ("AGENTS.md", "CLAUDE.md", "REVIEW.md")
    })
    if select and mode == "edit":
        state["selection"] = select_from_reliability(root, state, items, snapshot)
    if state.get("mode") == "review" and mode == "edit":
        state["mode"] = "edit"
    save_state(root, task, state)
    return {
        "ok": True,
        "task": task,
        "mode": state["mode"],
        "stage": state["stage"],
        "resumed": existing,
        "baseline": {
            "git_head": state["baseline"].get("git_head"),
            "dirty_count": state["baseline"].get("dirty_count"),
            "digest": state["baseline"].get("digest"),
        },
        "inventory": state["inventory"],
        "selection": state["selection"],
        "checks": sorted(state["checks"]),
        "maintenance": maintenance_summary(root, state, asset_facts),
    }


@task_transaction
def define_check(
    root: Path,
    task: str,
    check_id: str,
    command: str,
    kind: str = "unit",
    assertions: list[str] | None = None,
    inputs: list[str] | None = None,
    verifiers: list[str] | None = None,
    cwd: str = ".",
    required: bool = True,
    expect: str = "success",
    source: str = "agent",
    min_tests: int | None = None,
) -> dict:
    if not CHECK_ID.match(check_id or ""):
        raise VerificationError("check id must be 1-64 characters: letters, digits, '.', '_' or '-'")
    if kind not in CHECK_KINDS:
        raise VerificationError(f"kind must be one of: {', '.join(CHECK_KINDS)}")
    if expect not in ("success", "failure"):
        raise VerificationError("expect must be success or failure")
    if min_tests is not None and (type(min_tests) is not int or min_tests <= 0):
        raise VerificationError("min_tests must be a positive integer")
    command = str(command or "").strip()
    if not command:
        raise VerificationError("check command is empty")
    assertions = [str(value).strip() for value in (assertions or []) if str(value).strip()]
    if not assertions:
        raise VerificationError("at least one assertion is required; a check without an assertion is not proof")
    inputs = [safe_relative(value, allow_glob=True) for value in (inputs or [])]
    verifiers = [safe_relative(value, allow_glob=True) for value in (verifiers or [])]
    cwd = safe_relative(cwd or ".")
    state = load_state(root, task)
    previous = state["checks"].get(check_id)
    state["checks"][check_id] = {
        "id": check_id,
        "command": command,
        "cwd": cwd,
        "kind": kind,
        "required": bool(required),
        "expect": expect,
        "assertions": assertions,
        "inputs": inputs,
        "verifiers": verifiers,
        "source": source,
        "min_tests": min_tests,
        "defined_utc": utcnow(),
    }
    save_state(root, task, state)
    versions = compute_versions(root, state["checks"][check_id])
    return {
        "ok": True,
        "task": task,
        "check": check_id,
        "replaced": previous is not None,
        "input_version": versions["input_version"],
        "verifier_version": versions["verifier_version"],
        "input_missing": versions["input_missing"],
        "verifier_missing": versions["verifier_missing"],
    }


@task_transaction
def select_checks(root: Path, task: str) -> dict:
    state = load_state(root, task)
    items, _ = parse_reliability(root)
    snapshot = current_snapshot(root)
    selection = select_from_reliability(root, state, items, snapshot)
    state["selection"] = selection
    save_state(root, task, state)
    return {
        "ok": True,
        "task": task,
        "changed": selection["changed"],
        "selected": selection["selected"],
        "skipped": selection["skipped"],
        "checks": sorted(state["checks"]),
    }


def detect_zero_tests(output: str) -> bool:
    return bool(ZERO_TESTS.search(output or ""))


def executed_test_count(output: str) -> tuple[int | None, str]:
    text = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", output or "")
    summaries = []
    unittest_runs = []
    mocha = []
    go = []
    for raw in text.splitlines():
        line = raw.strip().strip("=").strip()
        match = re.fullmatch(r"Ran (\d+) tests? in .+", line)
        if match:
            unittest_runs.append(int(match[1]))
            continue
        match = re.match(r"test result: .+?\. (\d+) passed; (\d+) failed;", line)
        if match:
            summaries.append((int(match[1]) + int(match[2]), "Rust executed summary"))
            continue
        if line.startswith("Tests:"):
            counts = re.findall(r"(\d+)\s+(passed|failed|skipped|todo|total)\b", line)
            if counts and any(label != "total" for _, label in counts):
                summaries.append((sum(int(n) for n, label in counts if label in ("passed", "failed")),
                                  "Jest executed summary excluding skipped/todo"))
            continue
        match = re.fullmatch(r"Tests\s+(.+)", line)
        if match:
            counts = re.findall(r"(\d+)\s+(passed|failed|skipped|todo)\b", match[1])
            total = re.search(r"\((\d+)\)\s*$", match[1])
            if counts:
                if total and sum(int(n) for n, _ in counts) != int(total[1]):
                    return None, "inconsistent Vitest terminal counts"
                summaries.append((sum(int(n) for n, label in counts if label in ("passed", "failed")),
                                  "Vitest executed summary excluding skipped/todo"))
                continue
        if re.search(r"\bin\s+\d[\d.]*s\s*$", line):
            counts = re.findall(r"(\d+)\s+(passed|failed|errors?|xfailed|xpassed|skipped|deselected)\b", line)
            if counts:
                summaries.append((sum(int(n) for n, label in counts if label not in ("skipped", "deselected")),
                                  "pytest executed summary excluding skipped/deselected"))
                continue
        if re.fullmatch(r"no tests ran in [\d.]+s", line):
            summaries.append((0, "pytest zero executed summary"))
            continue
        match = re.fullmatch(r"(\d+)\s+(passing|failing)(?:\s+\(.+\))?", line)
        if match:
            mocha.append((int(match[1]), match[2]))
        if re.match(r"^--- (?:PASS|FAIL): \S+", raw):
            go.append(raw)
    if unittest_runs:
        if len(unittest_runs) != 1:
            return None, "ambiguous multiple unittest executed summaries"
        actual = unittest_runs[0]
        statuses = re.findall(r"^(?:OK|FAILED)\b[^\n]*$", text, re.M)
        if len(statuses) > 1:
            return None, "ambiguous unittest terminal statuses"
        if re.search(r"^[ \t]+\S.*\.\.\. skipped\b", text, re.M):
            return None, "unittest skipped subtests make executed count uncertain"
        if statuses:
            status = re.fullmatch(r"(OK|FAILED)(?:\s+\((.*)\))?", statuses[0].strip())
            counts = {}
            if status is None:
                return None, "unrecognized unittest terminal status"
            for item in (status[2] or "").split(",") if status[2] else []:
                count = re.fullmatch(r"\s*(skipped|errors|failures|expected failures|unexpected successes)=(\d+)\s*", item)
                if count is None or count[1] in counts:
                    return None, "unrecognized unittest terminal counts"
                counts[count[1]] = int(count[2])
            failed = sum(counts.get(key, 0) for key in ("errors", "failures", "unexpected successes"))
            if (sum(counts.values()) > actual or (status[1] == "OK" and failed)
                    or (status[1] == "FAILED" and not failed)):
                return None, "inconsistent unittest terminal counts"
            actual -= counts.get("skipped", 0)
        elif re.search(r"\.\.\. skipped\b", text):
            return None, "unittest skips lack a terminal count"
        summaries.append((actual, "unittest executed summary excluding skipped tests"))
    if mocha:
        if len({label for _, label in mocha}) != len(mocha):
            return None, "ambiguous multiple Mocha executed summaries"
        summaries.append((sum(count for count, _ in mocha), "Mocha passing/failing summary"))
    if go and re.search(r"^(?:PASS|FAIL)\s*$", text, re.M):
        summaries.append((len(go), "Go completed top-level test results"))
    if len(summaries) == 1:
        return summaries[0]
    if len(summaries) > 1:
        return None, "ambiguous multiple executed summaries"
    return None, "no recognized executed test summary"


def minimum_reason(check: dict, actual: int | None) -> str | None:
    minimum = check.get("min_tests")
    if minimum is None:
        return None
    if type(minimum) is not int or minimum <= 0:
        return "invalid_min_tests"
    if actual is None:
        return "unknown_test_count"
    return f"{actual}<{minimum}" if actual < minimum else None


def classify(check: dict, exit_code: int | None, output: str) -> str:
    expect = check.get("expect", "success")
    if expect == "failure":
        if exit_code is None:
            return "unknown"
        return "expected_failure" if exit_code != 0 else "unexpected_success"
    if exit_code is None:
        return "unknown"
    if reported_test_failure(output):
        return "product_failure"
    if exit_code == 0:
        actual, _ = executed_test_count(output)
        if minimum_reason(check, actual):
            return "no_tests" if actual == 0 else "unknown" if actual is None else "insufficient_tests"
        return "no_tests" if detect_zero_tests(output) else "passed"
    lowered = (output or "").lower()
    if any(signal in lowered for signal in ENV_SIGNALS):
        return "environment"
    if any(signal in lowered for signal in TOOL_SIGNALS):
        return "tool"
    return "unknown"


def reported_test_failure(output: str) -> bool:
    text = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", output or "")
    for raw in text.splitlines():
        line = raw.strip().strip("=").strip()
        if re.match(r"FAILED(?:\s+\(|$)", line) or re.match(r"--- FAIL: ", line):
            return True
        if re.match(r"FAIL(?:\s|$)", line):
            return True
        if re.match(r"Tests:|Tests\s+|Test Files\s+", line) and re.search(r"\b[1-9]\d*\s+failed\b", line):
            return True
        if re.fullmatch(r"[1-9]\d*\s+failing(?:\s+\(.+\))?", line):
            return True
        if re.search(r"\bin\s+\d[\d.]*s\s*$", line) and re.search(r"\b[1-9]\d*\s+(?:failed|errors?)\b", line):
            return True
        if re.match(r"test result: ", line) and re.search(r"\b[1-9]\d*\s+failed;", line):
            return True
    return False


def evidence_dir(root: Path, task: str, state: dict) -> Path:
    version = str(state.get("baseline", {}).get("digest") or "nosnapshot")[:12]
    folder = evidence_root(root) / task_slug(task) / version
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def write_evidence(folder: Path, index: int, check_id: str, stdout: str, stderr: str, record: dict) -> dict:
    stem = f"{index:03d}-{re.sub(r'[^A-Za-z0-9._-]+', '-', check_id)}"
    stdout_path = folder / f"{stem}.stdout.txt"
    stderr_path = folder / f"{stem}.stderr.txt"
    record_path = folder / f"{stem}.json"
    stdout_path.write_text(stdout or "", encoding="utf-8", errors="replace")
    stderr_path.write_text(stderr or "", encoding="utf-8", errors="replace")
    record_path.write_text(
        json.dumps(record, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return {"stdout": stdout_path, "stderr": stderr_path, "record": record_path}


def runner_plan(argv: list[str], workdir: Path) -> tuple[list[str], list[Path]]:
    requested = argv[0]
    if "/" in requested or "\\" in requested:
        executable = Path(requested)
        if not executable.is_absolute():
            executable = workdir / executable
        resolved = str(executable.resolve())
    else:
        resolved = shutil.which(requested)
    if os.name == "nt" and resolved is None and requested.lower() in ("npm", "npx", "npm.cmd", "npx.cmd"):
        raise VerificationError(f"Windows literal argv cannot find {requested}; use the node.exe interpreter and its npm/npx CLI script")
    executable = Path(resolved or requested)
    tool = executable if executable.is_absolute() else workdir / executable
    if os.name != "nt":
        return list(argv), [tool.resolve()]
    if executable.suffix.lower() not in (".cmd", ".bat"):
        return [str(executable), *argv[1:]], [tool.resolve()]
    if executable.name.lower() in ("npm.cmd", "npx.cmd"):
        script = executable.parent / "node_modules/npm/bin" / f"{executable.stem.lower()}-cli.js"
        node = executable.parent / "node.exe"
        if not node.is_file():
            node = Path(shutil.which("node.exe") or "")
        if script.is_file() and node.is_file():
            return [str(node), str(script), *argv[1:]], [
                tool.resolve(), node.resolve(), script.resolve(), script.parent.parent / "package.json",
            ]
        raise VerificationError(f"Windows literal argv needs a real node.exe interpreter and {script}; provide their explicit paths")
    raise VerificationError(f"Windows literal argv cannot launch batch script {executable}; use its real interpreter and script directly")


def execute_check(root: Path, task: str, check_id: str, definition: dict | None = None) -> dict:
    with state_lock(state_path(root, task)):
        state = load_state(root, task)
        context = execution_context(root, state)
        if definition is not None:
            state["checks"][check_id] = definition
            save_state(root, task, state)
        check = state["checks"].get(check_id)
        if not check:
            raise VerificationError(f"check is not defined: {check_id}")
        versions = compute_versions(root, check)
    workdir = (root / check.get("cwd", ".")).resolve()
    if not workdir.is_dir():
        raise VerificationError(f"check cwd does not exist: {workdir}")
    executed_argv = runner_plan(check["argv"], workdir)[0] if "argv" in check else None
    started = utcnow()
    before = time.monotonic()
    span = uuid.uuid4().hex
    trace_event(root, "check.started", span_id=span, task_id=task, session_id=context.get("session_id"),
                       turn_id=context.get("turn_id"), generation=context["generation"],
                       command_digest=sha_text(check["command"]), command_ref="check:" + check_id)
    timed_out = False
    try:
        done = subprocess.run(
            executed_argv if executed_argv is not None else check["command"],
            cwd=str(workdir),
            shell="argv" not in check,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=float(check.get("timeout") or 600),
        )
        exit_code = done.returncode
        stdout, stderr = done.stdout, done.stderr
    except subprocess.TimeoutExpired as error:
        timed_out = True
        exit_code = 124
        stdout = (error.stdout or "") if isinstance(error.stdout, str) else ""
        stderr = ((error.stderr or "") if isinstance(error.stderr, str) else "") + "\ncheck timed out"
    except OSError as error:
        exit_code, stdout, stderr = 127, "", str(error)
    duration_ms = int((time.monotonic() - before) * 1000)
    output = (stdout or "") + "\n" + (stderr or "")
    classification = "environment" if timed_out else classify(check, exit_code, output)
    actual_tests, count_basis = executed_test_count(output)
    record = {
        **context,
        "task": task,
        "check": check_id,
        "command": check["command"],
        "cwd": check.get("cwd", "."),
        "started_utc": started,
        "finished_utc": utcnow(),
        "exit_code": exit_code,
        "timed_out": timed_out,
        "duration_ms": duration_ms,
        "class": classification,
        "actual_tests": actual_tests,
        "test_count_basis": count_basis,
        "assertions": check.get("assertions", []),
        "input_version": versions["input_version"],
        "verifier_version": versions["verifier_version"],
        "inputs": versions["inputs"],
        "verifiers": versions["verifiers"],
        "input_missing": versions["input_missing"],
        "verifier_missing": versions["verifier_missing"],
        "output_digest": sha_text(output),
    }
    if "argv" in check:
        record["argv"] = check["argv"]
        record["executed_argv"] = executed_argv
    with state_lock(state_path(root, task)):
        # A close, resume, check redefinition, or another run may have committed
        # while the subprocess was running. Append to that state, never its old copy.
        state = load_state(root, task)
        lifecycle = state.get("lifecycle", new_lifecycle())
        current_check = state["checks"].get(check_id, {})
        late = (lifecycle["status"] != "active" or lifecycle["generation"] != context["generation"]
                or any(check.get(key) != current_check.get(key) for key in (
                    "command", "argv", "cwd", "kind", "required", "expect", "assertions",
                    "inputs", "verifiers", "min_tests", "timeout", "environment_tracking")))
        record["late"] = late
        index = len(state["executions"]) + 1
        paths = write_evidence(evidence_dir(root, task, state), index, check_id, stdout or "", stderr or "", record)
        execution = dict(record)
        execution.update({"index": index, "check": check_id, "kind": check.get("kind"),
            "expect": check.get("expect", "success"), "source": "runner", "trusted_exit": True,
            "evidence": {key: rel_posix(root, value) for key, value in paths.items()},
            "output_tail": output[-4000:]})
        state["executions"].append(execution)
        if not late:
            if state.get("mode") == "edit":
                state["stage"] = "awaiting_housekeeping"
            elif state.get("mode") == "verify":
                state["stage"] = "verified"
            state["completion"] = {"status": "incomplete", "reasons": ["task not finished"], "utc": None}
        save_state(root, task, state)
    trace_event(root, "check.finished", span_id=span, task_id=task, session_id=context.get("session_id"),
                turn_id=context.get("turn_id"), generation=context["generation"],
                command_ref="check:" + check_id, status="late" if late else classification,
                execution_id=f"{task}/{index}", evidence_refs=list(execution["evidence"].values()),
                exit_code=exit_code, tests_total=actual_tests, duration_ms=duration_ms)
    return {
        "ok": classification == "passed",
        "task": task,
        "check": check_id,
        "generation": context["generation"],
        "late": late,
        "class": classification,
        "exit_code": exit_code,
        "duration_ms": duration_ms,
        "evidence": execution["evidence"],
        "input_version": versions["input_version"],
        "verifier_version": versions["verifier_version"],
        "input_missing": versions["input_missing"],
        "verifier_missing": versions["verifier_missing"],
        "actual_tests": actual_tests,
        "test_count_basis": count_basis,
        "maintenance": maintenance_summary(root, state),
    }


@task_transaction
def observe(root: Path, task: str, payload: dict) -> dict:
    if not state_path(root, task).is_file():
        prepare(root, task, mode="edit", select=False)
    state = load_state(root, task)
    lifecycle = state.get("lifecycle", new_lifecycle())
    context = {key: payload.get(key, state.get("scope", {}).get(key))
               for key in ("session_id", "turn_id")}
    context["generation"] = payload.get("generation", lifecycle["generation"])
    late = lifecycle["status"] != "active" or context["generation"] != lifecycle["generation"]
    command = str(payload.get("command") or "").strip()
    output = str(payload.get("output") or "")
    cwd = str(payload.get("cwd") or ".")
    event_id = str(payload.get("event_id") or "").strip()
    raw_exit = payload.get("exit_code")
    exit_code = int(raw_exit) if isinstance(raw_exit, (int, float)) or (isinstance(raw_exit, str) and raw_exit.strip().lstrip("-").isdigit()) else None
    exit_trusted = bool(payload.get("exit_trusted", exit_code is not None))
    normalized = " ".join(command.split())
    check = None
    for candidate in state["checks"].values():
        if " ".join(candidate.get("command", "").split()) == normalized:
            check = candidate
            break
    output_digest = sha_text(output)
    if event_id:
        for existing in state.get("observations", []) + state.get("executions", []):
            if existing.get("event_id") == event_id:
                return {"ok": True, "task": task, "deduplicated": True, "event_id": event_id}
    for existing in state.get("observations", [])[-5:] + state.get("executions", [])[-5:]:
        if (
            existing.get("command") == command
            and existing.get("exit_code") == exit_code
            and existing.get("output_digest") == output_digest
        ):
            return {"ok": True, "task": task, "deduplicated": True}
    if check is not None:
        versions = compute_versions(root, check)
        folder = evidence_dir(root, task, state)
        index = len(state["executions"]) + 1
        classification = classify(check, exit_code, output)
        record = {
            **context,
            "late": late,
            "task": task,
            "check": check["id"],
            "command": command,
            "cwd": cwd,
            "started_utc": None,
            "finished_utc": utcnow(),
            "exit_code": exit_code,
            "timed_out": False,
            "duration_ms": None,
            "class": classification,
            "assertions": check.get("assertions", []),
            "input_version": versions["input_version"],
            "verifier_version": versions["verifier_version"],
            "inputs": versions["inputs"],
            "verifiers": versions["verifiers"],
            "input_missing": versions["input_missing"],
            "verifier_missing": versions["verifier_missing"],
            "output_digest": output_digest,
            "source": "host-observation",
            "trusted_exit": exit_trusted,
            "event_id": event_id or None,
        }
        paths = write_evidence(folder, index, check["id"], output, "", record)
        execution = dict(record)
        execution.update(
            {
                "index": index,
                "check": check["id"],
                "kind": check.get("kind"),
                "expect": check.get("expect", "success"),
                "source": "host-observation",
                "trusted_exit": exit_trusted,
                "evidence": {
                    "stdout": rel_posix(root, paths["stdout"]),
                    "stderr": rel_posix(root, paths["stderr"]),
                    "record": rel_posix(root, paths["record"]),
                },
                "output_tail": output[-4000:],
            }
        )
        state["executions"].append(execution)
        if not late:
            if state.get("mode") == "edit":
                state["stage"] = "awaiting_housekeeping"
            state["completion"] = {"status": "incomplete", "reasons": ["task not finished"], "utc": None}
        save_state(root, task, state)
        return {
            "ok": True,
            "task": task,
            "check": check["id"],
            "class": classification,
            "execution": index,
            "evidence": execution["evidence"],
        }
    observation = {
        **context,
        "late": late,
        "command": command,
        "cwd": cwd,
        "exit_code": exit_code,
        "class": classify({"expect": "success"}, exit_code, output),
        "output_digest": output_digest,
        "output_tail": output[-2000:],
        "event_id": event_id or None,
        "source": "host-observation",
        "trusted_exit": exit_trusted,
        "observed_utc": utcnow(),
    }
    observations = list(state.get("observations", []))
    observations.append(observation)
    state["observations"] = observations[-50:]
    save_state(root, task, state)
    return {"ok": True, "task": task, "observed": True, "class": observation["class"]}


def evidence_valid(root: Path, state: dict, value: str) -> bool:
    text = str(value or "")
    if text.startswith("check:"):
        return text.split(":", 1)[1] in state.get("checks", {})
    if text.startswith("run:"):
        try:
            index = int(text.split(":", 1)[1])
        except ValueError:
            return False
        return 1 <= index <= len(state.get("executions", []))
    if text == "snapshot":
        return bool(state.get("baseline", {}).get("digest"))
    return safe_existing(root, text) is not None


@task_transaction
def dispose(root: Path, task: str, asset: str, status: str, evidence: list[str], note: str = "") -> dict:
    if asset not in ASSET_CLASSES:
        raise VerificationError(f"asset must be one of: {', '.join(ASSET_CLASSES)}")
    if status not in ASSET_STATUSES:
        raise VerificationError(f"status must be one of: {', '.join(ASSET_STATUSES)}")
    state = load_state(root, task)
    state.setdefault("housekeeping", default_housekeeping())
    evidence = [str(value).strip() for value in evidence if str(value).strip()]
    record = state["housekeeping"].get(asset, {})
    if status in ("updated", "unchanged") and not evidence:
        inventory = state.get("inventory", {}).get(asset, {})
        if inventory.get("count", 0) == 0:
            evidence = [rel_posix(root, state_path(root, task))]
            note = (note + "; " if note else "") + "asset class absent at dispose time"
        else:
            raise VerificationError(f"status {status} for {asset} needs --evidence")
    if status == "blocked" and not note:
        raise VerificationError("blocked status needs --note with the concrete blocker")
    for item in evidence:
        if not evidence_valid(root, state, item):
            raise VerificationError(f"evidence does not resolve: {item}")
    if (
        record.get("status") == status
        and record.get("note", "") == note
        and record.get("evidence", []) == evidence
    ):
        return {"ok": True, "task": task, "asset": asset, "status": status, "unchanged": True}
    state["housekeeping"][asset] = {
        "status": status,
        "evidence": evidence,
        "note": note,
        "utc": utcnow(),
    }
    if state.get("mode") == "edit":
        state["stage"] = "awaiting_housekeeping"
    save_state(root, task, state)
    return {"ok": True, "task": task, "asset": asset, "status": status, "evidence": evidence}


def local_refs(path: Path) -> list[str]:
    text = path.read_text(encoding="utf-8", errors="replace")
    refs: list[str] = []
    for target in LINK.findall(text):
        target = target.strip()
        if target.startswith(("http://", "https://", "mailto:", "#", "/")):
            continue
        target = target.split("#", 1)[0].strip()
        if target:
            refs.append(target)
    for target in INLINE_REF.findall(text):
        if "<" in target or ">" in target:
            continue
        refs.append(target)
    return refs


def validate_state(root: Path, state: dict, maintenance: dict | None = None, inspection: dict | None = None) -> dict:
    inspection = inspection if inspection is not None else project_inspection(root, [state])
    reasons: list[str] = []
    mode = state.get("mode")
    checks = state.get("checks", {})
    executions = state.get("executions", [])
    lifecycle = state.get("lifecycle", new_lifecycle())
    if not migration_ready(root, state):
        reasons.append("lifecycle_migration_incomplete")
    if lifecycle["status"] != "active" and lifecycle.get("reason") != "verified_complete":
        reasons.append("lifecycle_" + lifecycle["status"] + ":" + str(lifecycle.get("reason")))
    if state.get("schema") != SCHEMA:
        reasons.append("unsupported_schema")
    if mode not in ("edit", "review", "verify"):
        reasons.append("unknown_mode")
    if not state.get("baseline", {}).get("digest"):
        reasons.append("missing_baseline_snapshot")
    latest: dict[str, dict] = {}
    trusted_latest: dict[str, dict] = {}
    for execution in executions:
        if execution.get("generation", 0) != lifecycle["generation"] or execution.get("late"):
            continue
        check_id = execution.get("check", "")
        latest[check_id] = execution
        # Only the canonical runner can prove a required check. Host observations
        # are signals/evidence, never an authoritative exit override.
        if execution.get("source", "runner") == "runner":
            trusted_latest[check_id] = execution
    check_summary: dict[str, dict] = {}
    for check_id, check in checks.items():
        if not check.get("assertions"):
            reasons.append(f"no_assertions:{check_id}")
        versions = compute_versions(root, check, inspection)
        for missing in versions["input_missing"]:
            reasons.append(f"missing_input:{check_id}:{missing}")
        for missing in versions["verifier_missing"]:
            reasons.append(f"missing_verifier:{check_id}:{missing}")
        execution = trusted_latest.get(check_id)
        latest_execution = latest.get(check_id)
        check_summary[check_id] = {
            "required": bool(check.get("required", True)),
            "kind": check.get("kind"),
            "latest_class": latest_execution.get("class") if latest_execution else None,
            "trusted_class": execution.get("class") if execution else None,
            "execution_index": execution.get("index") if execution else None,
            "input_version": versions["input_version"],
            "verifier_version": versions["verifier_version"],
        }
        if check.get("min_tests") is not None and execution is not None:
            output = trusted_execution_output(root, execution)
            actual, basis = executed_test_count(output) if output is not None else (None, "untrusted or missing execution output")
            check_summary[check_id].update(actual_tests=actual, test_count_basis=basis, min_tests=check["min_tests"])
            minimum = minimum_reason(check, actual)
            if check.get("required", True) and minimum:
                reasons.append(f"min_tests:{check_id}:{minimum}")
        if not check.get("required", True):
            continue
        if execution is None:
            if latest_execution is not None:
                reasons.append(f"untrusted_execution:{check_id}")
            else:
                reasons.append(f"missing_execution:{check_id}")
            continue
        if execution.get("class") != "passed":
            reasons.append(f"check_{execution.get('class', 'unknown')}:{check_id}")
        if execution.get("input_version") != versions["input_version"]:
            reasons.append(f"stale_input:{check_id}")
        if execution.get("verifier_version") != versions["verifier_version"]:
            reasons.append(f"stale_verifier:{check_id}")
        evidence = execution.get("evidence", {})
        for key in ("stdout", "stderr", "record"):
            value = evidence.get(key)
            if not value:
                reasons.append(f"missing_evidence:{check_id}:{key}")
            elif safe_existing(root, value) is None:
                reasons.append(f"bad_evidence:{check_id}:{key}")
    if mode in ("edit", "verify") and not checks:
        reasons.append("no_checks_defined")
    if mode in ("edit", "verify") and checks and not any(
        check.get("required", True) for check in checks.values()
    ):
        reasons.append("no_required_checks")
    housekeeping = state.get("housekeeping", {})
    maintenance = maintenance if maintenance is not None else maintenance_summary(root, state, inspection=inspection)
    if mode in ("edit", "verify") and "maintenance_review" in state:
        view = maintenance_view(root, state, inspection=inspection)
        if view["review_required"]:
            reasons.append("housekeeping_review_stale")
    if mode == "edit":
        if any(row.get("review_snapshot") and row["review_snapshot"] != maintenance["snapshot"]
               for row in housekeeping.values()):
            reasons.append("housekeeping_review_stale")
        for asset in ASSET_CLASSES:
            record = housekeeping.get(asset)
            status = (record or {}).get("status")
            if not record or status in (None, "pending"):
                reasons.append(f"housekeeping_pending:{asset}")
                continue
            if status == "blocked":
                reasons.append(f"housekeeping_blocked:{asset}")
            elif status not in ("updated", "unchanged"):
                reasons.append(f"housekeeping_invalid:{asset}")
            evidence = record.get("evidence", [])
            if status in ("updated", "unchanged") and not evidence:
                reasons.append(f"housekeeping_no_evidence:{asset}")
            for item in evidence:
                if not evidence_valid(root, state, item):
                    reasons.append(f"housekeeping_bad_evidence:{asset}:{item}")
    limit = int(state.get("limits", {}).get("doc_bytes", 262144))
    for rel in ("AGENTS.md", "CLAUDE.md", "REVIEW.md", ".shipwright/reliability.md"):
        path = root / rel
        if not path.is_file():
            continue
        size = path.stat().st_size
        if size > limit:
            reasons.append(f"oversize:{rel}:{size}>{limit}")
        try:
            refs = local_refs(path)
        except OSError:
            reasons.append(f"unreadable:{rel}")
            continue
        for target in refs:
            resolved = (path.parent / target).resolve()
            try:
                resolved.relative_to(root)
            except ValueError:
                reasons.append(f"bad_link:{rel}:{target}")
                continue
            if not resolved.exists():
                reasons.append(f"bad_link:{rel}:{target}")
    if mode in ("edit", "verify"):
        items, _ = parse_reliability(root)
        current: dict[str, str] = {}
        for item in items:
            if item["id"] in current:
                reasons.append(f"duplicate_reliability_id:{item['id']}")
            current[item["id"]] = item_digest(item)
        trusted = state.get("baseline", {}).get("trusted_reliability", {})
        for rule_id, digest in trusted.items():
            if rule_id not in current:
                reasons.append(f"trusted_rule_removed:{rule_id}")
            elif current[rule_id] != digest:
                reasons.append(f"trusted_rule_changed:{rule_id}")
        if inspection["worktree"] is None:
            inspection["worktree"] = current_snapshot(root)
        changed = [entry["path"] for entry in inspection["worktree"].get("dirty", [])]
        for item in items:
            if not item["check"] or not item["pass"]:
                continue
            if item["id"] in checks:
                continue
            if any(trigger_match(trigger, path) for trigger in item["trigger"] for path in changed):
                reasons.append(f"reliability_refresh_required:{item['id']}")
    ordered = list(dict.fromkeys(reasons))
    return {
        "ok": not ordered,
        "status": "passed" if not ordered else "blocked",
        "reasons": ordered,
        "mode": mode,
        "checks": check_summary,
        "executions": [
            {
                "index": execution.get("index"),
                "check": execution.get("check"),
                "class": execution.get("class"),
                "exit_code": execution.get("exit_code"),
                "source": execution.get("source"),
                "trusted_exit": execution.get("trusted_exit"),
                "evidence": execution.get("evidence", {}),
            }
            for execution in executions
        ],
        "housekeeping": {
            asset: (housekeeping.get(asset) or {}).get("status", "pending")
            for asset in ASSET_CLASSES
        },
        "maintenance": maintenance,
    }


def validate(root: Path, task: str) -> dict:
    state = load_state(root, task)
    result = validate_state(root, state)
    result["task"] = task
    result["stage"] = state.get("stage")
    result["completion"] = state.get("completion", {})
    return result


@task_transaction
def finish(root: Path, task: str, review: dict | None = None, inspection: dict | None = None) -> dict:
    state = load_state(root, task)
    inspection = inspection if inspection is not None else project_inspection(root, [state])
    maintenance = None
    if review is not None:
        maintenance = apply_maintenance_review(root, state, review, inspection)
    result = validate_state(root, state, maintenance, inspection)
    trace_event(root, "task.validated", task_id=task, status="passed" if result["ok"] else "blocked",
                generation=state.get("lifecycle", {}).get("generation", 0),
                session_id=state.get("scope", {}).get("session_id"),
                turn_id=state.get("scope", {}).get("turn_id"),
                reason_code=result["reasons"][0] if result["reasons"] else "none",
                evidence_refs=[rel_posix(root, state_path(root, task))])
    lifecycle = state.get("lifecycle", new_lifecycle())
    if lifecycle["status"] != "active" and lifecycle.get("reason") != "verified_complete":
        result.update(task=task, stage=state.get("stage"), completion=state.get("completion", {}),
                      lifecycle=lifecycle, verification_passed=False)
        return result
    if result["ok"]:
        state["stage"] = "complete"
        state["completion"] = {"status": "passed", "reasons": [], "utc": utcnow()}
        if "lifecycle" in state and state["lifecycle"].get("reason") != "verified_complete":
            lifecycle.update(status="closed", reason="verified_complete", updated_at=utcnow())
            lifecycle["history"].append({"from": "active", "to": "closed", "reason": "verified_complete",
                "source_prompt_id": None, "generation": lifecycle["generation"], "updated_at": lifecycle["updated_at"]})
        save_state(root, task, state)
        result.update({"task": task, "stage": "complete", "completion": state["completion"]})
        return result
    pending = any(reason.startswith(("housekeeping_pending:", "housekeeping_blocked:")) for reason in result["reasons"])
    state["stage"] = "awaiting_housekeeping" if pending else "blocked"
    state["completion"] = {"status": "blocked", "reasons": result["reasons"], "utc": utcnow()}
    save_state(root, task, state)
    result.update({"task": task, "stage": state["stage"], "completion": state["completion"]})
    return result


def status(root: Path, task: str) -> dict:
    path = state_path(root, task)
    if not path.is_file():
        return {"ok": True, "task": task, "state": "none", "stage": "none", "completion": "incomplete"}
    try:
        state = load_state(root, task)
    except VerificationError as error:
        return {"ok": False, "task": task, "state": "corrupt", "error": str(error)}
    inspection = project_inspection(root, [state])
    result = validate_state(root, state, inspection=inspection)
    raw_completion = state.get("completion", {}).get("status", "incomplete")
    lifecycle = state.get("lifecycle", new_lifecycle())
    if result["ok"] and raw_completion == "passed":
        effective = "passed"
    elif raw_completion == "blocked" and not result["ok"]:
        effective = "blocked"
    else:
        effective = "incomplete"
    return {
        "ok": True,
        "task": task,
        "state": "present",
        "mode": state.get("mode"),
        "stage": state.get("stage"),
        "completion": effective,
        "verification_passed": effective == "passed",
        "lifecycle": lifecycle,
        "scope": state.get("scope"),
        "attempts": state.get("attempts", {}),
        "checks": sorted(state.get("checks", {})),
        "executions": len(state.get("executions", [])),
        "observations": len(state.get("observations", [])),
        "reasons": result["reasons"],
        "housekeeping": result["housekeeping"],
        "maintenance": {**result["maintenance"], **maintenance_view(root, state, inspection=inspection)},
    }


@task_transaction
def continuation(root: Path, task: str) -> dict:
    state = load_state(root, task)
    execution_context(root, state)
    attempts = state.setdefault("attempts", {})
    attempts["continuations"] = int(attempts.get("continuations", 0)) + 1
    attempts["last_continuation_utc"] = utcnow()
    save_state(root, task, state)
    return {"ok": True, "task": task, "attempts": attempts}


@task_transaction
def classify_execution(root: Path, task: str, check_id: str, classification: str, note: str = "") -> dict:
    allowed = ("product_failure", "environment", "tool", "unknown")
    if classification not in allowed:
        raise VerificationError(
            "only product_failure, environment, tool or unknown may be recorded manually; "
            "passed and expected_failure come from execution results"
        )
    state = load_state(root, task)
    for execution in reversed(state.get("executions", [])):
        if execution.get("check") == check_id:
            execution["class"] = classification
            execution["classification_note"] = note
            execution["classified_utc"] = utcnow()
            state["completion"] = {"status": "incomplete", "reasons": ["classification changed"], "utc": None}
            if state.get("mode") == "edit":
                state["stage"] = "awaiting_housekeeping"
            save_state(root, task, state)
            return {"ok": True, "task": task, "check": check_id, "class": classification}
    raise VerificationError(f"no execution for check: {check_id}")


def add_regression(
    root: Path,
    case_id: str,
    title: str,
    source: str,
    old_version: str,
    confirmed: bool,
    check: str,
    evidence: list[str],
    note: str = "",
) -> dict:
    if not confirmed:
        raise VerificationError("a regression requires --confirmed: a confirmed problem, not a guess")
    if not source.strip() or not old_version.strip():
        raise VerificationError("a regression needs --source and --old-version as its old-result basis")
    if not CHECK_ID.match(case_id or ""):
        raise VerificationError("regression id must be a short kebab-case identifier")
    folder = root / ".shipwright" / "regressions"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / (case_id + ".md")
    if path.exists():
        raise VerificationError(f"regression case already exists: {path}")
    lines = [
        f"# Regression: {title or case_id}",
        "",
        f"- id: {case_id}",
        "- confirmed: true",
        f"- old-version: {old_version}",
        f"- source: {source}",
        f"- check: {check}",
    ]
    for item in evidence:
        lines.append(f"- evidence: {item}")
    lines.extend(["", note or "Confirmed problem recorded for replay.", ""])
    path.write_text("\n".join(lines), encoding="utf-8")
    return {"ok": True, "task": None, "regression": rel_posix(root, path)}


def inventory_command(root: Path, task: str) -> dict:
    return {"ok": True, "project": str(root), "inventory": inventory_project(root, task)}


def emit(payload: dict) -> None:
    print(json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False))


def compact_projection(value):
    if isinstance(value, dict):
        return {key: ({"count": len(item), "latest": compact_projection(item[-1]) if item else None}
                      if key == "executions" and isinstance(item, list) else compact_projection(item))
                for key, item in value.items()
                if key not in ("baseline", "sources", "history", "turn_events")}
    if isinstance(value, list):
        return [compact_projection(item) for item in value]
    return value


def add_project_option(parser: argparse.ArgumentParser, suppress: bool = False) -> None:
    parser.add_argument(
        "--project",
        default=argparse.SUPPRESS if suppress else None,
        help="target project directory (default: current directory)",
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Project-local Shipwright verification state, checks, housekeeping, and H4 validation.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "Typical use:\n"
            "  verification_state.py --project DIR prepare --task T --mode edit\n"
            "  verification_state.py --project DIR define --task T --id unit --command \"python -m unittest\" --assertion \"suite exits 0\" --input tests\n"
            "  verification_state.py --project DIR run --task T --id unit\n"
            "  verification_state.py --project DIR dispose --task T --asset tests --status updated --evidence tests\n"
            "  verification_state.py --project DIR finish --task T"
        ),
    )
    add_project_option(parser)
    sub = parser.add_subparsers(dest="action", required=True)

    def command(name: str, help_text: str) -> argparse.ArgumentParser:
        item = sub.add_parser(name, help=help_text)
        add_project_option(item, suppress=True)
        item.add_argument("--json", action="store_true", help="accepted for scripting symmetry")
        item.add_argument("--verbose", action="store_true", help="include full API detail such as baselines and history")
        return item

    prepare = command("prepare", "start or resume a task; capture snapshot and inventory")
    prepare.add_argument("--task", required=True)
    prepare.add_argument("--mode", choices=("edit", "review", "verify"), default="edit")
    prepare.add_argument("--baseline", default=None, help="optional baseline revision label")
    prepare.add_argument("--no-select", action="store_true", help="do not auto-select reliability checks")

    start = command("start-turn", "record a host prompt without preparing a work item")
    start.add_argument("--session", required=True)
    start.add_argument("--turn")
    start.add_argument("--source")
    start.add_argument("--origin", choices=("user", "hook"), default="user")

    turn = command("turn", "register the purpose and work items of the current turn")
    turn.add_argument("--session", required=True)
    turn.add_argument("--turn", required=True)
    turn.add_argument("--purpose", choices=TURN_PURPOSES, required=True)
    turn.add_argument("--work-item", action="append", default=[])
    turn.add_argument("--path", action="append", default=None)

    scoped_finish = command("finish-session", "decide reply permission independently of work-item verification")
    scoped_finish.add_argument("--session", required=True)

    close = command("close", "close a work item on recorded user instruction, preserving evidence")
    close.add_argument("--task", required=True)
    close.add_argument("--outcome", choices=("user_resolved", "cancelled"), required=True)
    close.add_argument("--source", required=True)
    close.add_argument("--reason", required=True)

    suspend = command("suspend", "suspend an active work item on recorded user instruction")
    suspend.add_argument("--task", required=True)
    suspend.add_argument("--source", required=True)
    suspend.add_argument("--reason", required=True)

    resume = command("resume", "explicitly resume a work item into a new evidence generation")
    resume.add_argument("--task", required=True)
    resume.add_argument("--session", required=True)
    resume.add_argument("--source", required=True)

    define = command("define", "define an executable check with assertions and inputs")
    define.add_argument("--task", required=True)
    define.add_argument("--id", required=True)
    define.add_argument("--command", required=True)
    define.add_argument("--kind", choices=CHECK_KINDS, default="unit")
    define.add_argument("--assertion", action="append", default=[], help="what the check proves (repeatable)")
    define.add_argument("--input", action="append", default=[], help="project-relative input path or glob (repeatable)")
    define.add_argument("--verifier", action="append", default=[], help="project-relative driver/assertion asset (repeatable)")
    define.add_argument("--cwd", default=".")
    define.add_argument("--optional", action="store_true", help="not required for completion")
    define.add_argument("--expect", choices=("success", "failure"), default="success")
    define.add_argument("--source", default="agent")
    define.add_argument("--min-tests", type=int, default=None)

    select = command("select", "select reliability checks using current changed paths")
    select.add_argument("--task", required=True)

    run = command("run", "execute one check and record evidence")
    run.add_argument("--task", required=True)
    run_target = run.add_mutually_exclusive_group(required=True)
    run_target.add_argument("--id")
    run_target.add_argument("--spec", help="define and execute one schema-1 argv check from JSON path or '-' for stdin")

    check = command("check", "execute one real check; generate storage fields and return a maintenance view")
    check.add_argument("--task", required=True)
    check_target = check.add_mutually_exclusive_group(required=True)
    check_target.add_argument("--id", help="rerun an existing check")
    check_target.add_argument("--spec", help="semantic JSON with argv/assertions/inputs/verifiers; '-' reads stdin")

    complete = command("complete", "apply a semantic maintenance judgment and run the existing session gate")
    complete.add_argument("--session", required=True)
    complete.add_argument("--task")
    complete.add_argument("--review", help="view-bound semantic judgment JSON; '-' reads stdin")

    observe = command("observe", "record a shell result already produced by a host")
    observe.add_argument("--task", required=True)
    observe.add_argument("--input-json", action="store_true", help="read a JSON object from stdin")
    observe.add_argument("--command", default="")
    observe.add_argument("--exit-code", type=int, default=None)
    observe.add_argument("--output", default="")
    observe.add_argument("--cwd", default=".")
    observe.add_argument("--event-id", default="")

    dispose = command("dispose", "account for one project asset class during H3")
    dispose.add_argument("--task", required=True)
    dispose.add_argument("--asset", required=True, choices=ASSET_CLASSES)
    dispose.add_argument("--status", required=True, choices=ASSET_STATUSES)
    dispose.add_argument("--evidence", action="append", default=[], help="path, check:<id>, run:<n> or snapshot")
    dispose.add_argument("--note", default="")

    for name, help_text in (
        ("validate", "run H4 checks without changing completion"),
        ("finish", "validate and mark the task complete or blocked"),
        ("continuation", "record an OpenCode idle continuation attempt"),
    ):
        item = command(name, help_text)
        item.add_argument("--task", required=True)
        if name == "finish":
            item.add_argument("--review", help="snapshot-bound all-assets maintenance review JSON path or '-' for stdin")

    item = command("status", "print work-item or session status")
    target = item.add_mutually_exclusive_group(required=True)
    target.add_argument("--task")
    target.add_argument("--session")

    classify = command("classify", "correct the classification of an existing execution")
    classify.add_argument("--task", required=True)
    classify.add_argument("--check", required=True)
    classify.add_argument("--class", dest="classification", required=True,
                          choices=("product_failure", "environment", "tool", "unknown"))
    classify.add_argument("--note", default="")

    regression = command("regression", "add a confirmed regression case")
    regression.add_argument("--id", required=True)
    regression.add_argument("--title", default="")
    regression.add_argument("--source", default="")
    regression.add_argument("--old-version", default="")
    regression.add_argument("--confirmed", action="store_true")
    regression.add_argument("--check", default="")
    regression.add_argument("--evidence", action="append", default=[])
    regression.add_argument("--note", default="")

    inventory = command("inventory", "list detected local verification assets")
    inventory.add_argument("--task", default="inventory")

    context = command("context", "read session metadata without project validation")
    context.add_argument("--session", required=True)
    stop = command("stop-session", "reuse completion after checking candidate freshness")
    stop.add_argument("--session", required=True)
    return parser


def dispatch(args: argparse.Namespace) -> tuple[dict, int]:
    root = project_root(getattr(args, "project", None) or ".")
    command = args.action
    if command == "start-turn":
        return start_turn(root, args.session, args.turn, args.source, args.origin), 0
    if command == "turn":
        return register_turn(root, args.session, args.turn, args.purpose, args.work_item, args.path), 0
    if command == "context":
        return session_context(root, args.session), 0
    if command == "stop-session":
        result = stop_session(root, args.session)
        return result, 0 if result["reply_allowed"] else 2
    if command == "finish-session":
        result = finish_session(root, args.session)
        return result, 0 if result["reply_allowed"] else 2
    if command == "complete":
        result = public_complete(root, args.session, args.task,
                                 read_payload(args.review, "complete review") if args.review else None)
        return result, 0 if result["reply_allowed"] else 2
    if command == "close":
        return close_task(root, args.task, args.outcome, args.source, args.reason), 0
    if command == "suspend":
        return suspend_task(root, args.task, args.source, args.reason), 0
    if command == "resume":
        return resume_task(root, args.task, args.session, args.source), 0
    if command == "prepare":
        return prepare(root, args.task, args.mode, args.baseline, not args.no_select), 0
    if command == "define":
        return define_check(
            root,
            args.task,
            args.id,
            args.command,
            kind=args.kind,
            assertions=args.assertion,
            inputs=args.input,
            verifiers=args.verifier,
            cwd=args.cwd,
            required=not args.optional,
            expect=args.expect,
            source=args.source,
            min_tests=args.min_tests,
        ), 0
    if command == "select":
        return select_checks(root, args.task), 0
    if command == "run":
        definition = parse_check_spec(root, read_payload(args.spec, "check")) if args.spec else None
        result = execute_check(root, args.task, definition["id"] if definition else args.id, definition)
        return result, 0 if result["class"] == "passed" else 1
    if command == "check":
        result = public_check(root, args.task,
                              read_payload(args.spec, "check") if args.spec else None, args.id)
        return result, 0 if result["ok"] else 1
    if command == "observe":
        if args.input_json:
            try:
                payload = json.loads(sys.stdin.read() or "{}")
            except ValueError as error:
                raise VerificationError(f"observe input is not valid JSON: {error}") from error
            if not isinstance(payload, dict):
                raise VerificationError("observe input must be a JSON object")
        else:
            payload = {
                "command": args.command,
                "exit_code": args.exit_code,
                "output": args.output,
                "cwd": args.cwd,
                "event_id": args.event_id,
            }
        result = observe(root, args.task, payload)
        return result, 0
    if command == "dispose":
        return dispose(root, args.task, args.asset, args.status, args.evidence, args.note), 0
    if command == "validate":
        result = validate(root, args.task)
        return result, 0 if result["ok"] else 2
    if command == "finish":
        result = finish(root, args.task, read_payload(args.review, "review") if args.review else None)
        return result, 0 if result["ok"] else 2
    if command == "status":
        result = session_status(root, args.session) if args.session else status(root, args.task)
        return result, 0 if result.get("ok", False) else 1
    if command == "continuation":
        return continuation(root, args.task), 0
    if command == "classify":
        return classify_execution(root, args.task, args.check, args.classification, args.note), 0
    if command == "regression":
        return add_regression(
            root,
            args.id,
            args.title,
            args.source,
            args.old_version,
            args.confirmed,
            args.check,
            args.evidence,
            args.note,
        ), 0
    if command == "inventory":
        return inventory_command(root, args.task), 0
    raise VerificationError(f"unknown command: {command}")


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        payload, code = dispatch(args)
        if not args.verbose:
            payload = compact_projection(payload)
    except VerificationError as error:
        emit({"ok": False, "error": str(error),
              **({"maintenance": error.maintenance} if hasattr(error, "maintenance") else {})})
        print(f"verification_state: {error}", file=sys.stderr)
        return 1
    except Exception as error:  # keep host hooks fail-visible, never a traceback-only crash
        emit({"ok": False, "error": f"{type(error).__name__}: {error}"})
        print(f"verification_state: unexpected {type(error).__name__}: {error}", file=sys.stderr)
        return 1
    emit(payload)
    return code


if __name__ == "__main__":
    sys.exit(main())
