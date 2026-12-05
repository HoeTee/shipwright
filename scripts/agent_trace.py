#!/usr/bin/env python3
"""Bounded, local metadata tracing. This module never changes acceptance state."""

from __future__ import annotations

import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import threading
import time
import uuid
from datetime import datetime, timezone


SCHEMA_VERSION = 1
MAX_RECORD_BYTES = 16 * 1024
MAX_WRITER_BYTES = 256 * 1024
MAX_WRITERS = 64
MAX_EVENTS = 100_000
MAX_REFS = 32
LOCK_TIMEOUT = 5.0
TOKEN_FIELDS = (
    "input_tokens", "output_tokens", "cache_read_input_tokens", "cache_write_input_tokens",
)
USAGE_SOURCES = {"provider", "host", "gateway", "import"}
ID_FIELDS = {
    "trace_id", "event_id", "span_id", "parent_span_id", "session_id", "turn_id",
    "role", "phase", "status", "tool_call_id", "provider_request_id", "execution_id",
    "tool", "model",
}
NUMBER_FIELDS = {"generation", "duration_ms"}
METADATA_FIELDS = {
    "command_digest", "command_ref", "cwd_ref", "skill_path", "source_path", "source_version",
    "input_digest", "content_digest", "content_bytes", "exit_code", "tests_total", "tests_passed",
    "tests_failed", "tests_skipped", "outcome", "reason_code", "missing", "retry_of", "attempt",
    "budget_remaining", "coverage", "collection_error", "lost_events", "record_limit", "byte_limit",
    "provider", "request_digest", "response_digest", "task_id",
}
INPUT_REF_FIELDS = {"kind", "ref", "digest", "bytes", "first_event_id", "tool_call_id", "source_version"}
_SAFE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,95}\Z")
_EVENT = re.compile(r"[a-z][a-z0-9_.-]{0,63}\Z")
_SECRET = re.compile(
    r"(?i)(\bbearer\s+)[^\s,;]+|\b(?:sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}"
    r"|\b(?:api[_-]?key|access[_-]?token|token|secret|client[_-]?secret|password|authorization)"
    r"[\"']?\s*[:=]\s*[\"']?(?:bearer\s+)?[^\s,;\"']+"
    r"|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"
    r"|(?<=://)[^/@\s]+:[^/@\s]+@"
)
_LOCK = threading.Lock()
_WRITERS: dict[tuple[str, str, int], dict] = {}
_LOST: dict[tuple[str, str], int] = {}
_WARNED: set[tuple[str, str]] = set()


def _text(value: object, limit: int = 512) -> str:
    if not isinstance(value, str):
        raise ValueError("expected a metadata string")
    return _SECRET.sub("[REDACTED]", value.replace("\x00", ""))[:limit]


def _run_id(value: object) -> str:
    if not isinstance(value, str) or not _SAFE_ID.fullmatch(value):
        raise ValueError("run_id must be one safe path component of at most 96 characters")
    return value


def context(project: str | Path, run_id: str | None = None, session_id: str | None = None,
            turn_id: str | None = None) -> dict:
    """Return observed correlation. An unscoped call is disabled and writes nothing."""
    if os.environ.get("SHIPWRIGHT_TRACE", "1").lower() in {"0", "false", "off"}:
        return {}
    selected = _run_id(run_id) if run_id is not None else os.environ.get("SHIPWRIGHT_TRACE_RUN_ID")
    if not selected and session_id is not None and turn_id is not None:
        material = json.dumps([str(Path(project).resolve()), session_id, turn_id], ensure_ascii=False, separators=(",", ":"))
        selected = "r-" + hashlib.sha256(material.encode()).hexdigest()[:32]
    if not selected:
        return {}
    result = {"run_id": _run_id(selected), "trace_id": _run_id(selected)}
    if session_id is not None:
        result["session_id"] = _text(session_id)
    if turn_id is not None:
        result["turn_id"] = _text(turn_id)
    return result


def _safe_path(project: str | Path, run_id: str, create: bool = False) -> Path:
    project_root = Path(project).resolve(strict=True)
    current = project_root
    for part in (".shipwright", "runtime", "traces", _run_id(run_id)):
        current = current / part
        if current.is_symlink():
            raise ValueError("trace paths cannot contain symlinks")
        if create:
            current.mkdir(exist_ok=True)
        current.resolve().relative_to(project_root)
        if current.exists() and not current.is_dir():
            raise ValueError("trace path is not a directory")
    return current


def _child(root: Path, name: str, transient: bool = False) -> Path:
    if not name or Path(name).name != name or name in {".", ".."}:
        raise ValueError("trace child must be one path component")
    if root.is_symlink() or root.resolve() != root.absolute():
        raise ValueError("trace directories cannot traverse symlinks or junctions")
    path = root / name
    if path.is_symlink():
        raise ValueError("trace files cannot be symlinks")
    # A removed Windows lock can resolve into NTFS $Deleted while another process finishes releasing it.
    if not transient:
        path.resolve().relative_to(root.resolve())
    return path


def _usage(value: object, strict: bool = False) -> dict:
    if not isinstance(value, dict):
        raise ValueError("usage must be an object")
    allowed = set(TOKEN_FIELDS) | {"observed", "source", "source_ref"}
    if set(value) - allowed:
        raise ValueError("usage contains unsupported fields")
    if value.get("observed") is not True or value.get("source") not in USAGE_SOURCES:
        raise ValueError("usage requires observed=true and a known source")
    result = {"observed": True, "source": value["source"]}
    if "source_ref" in value:
        result["source_ref"] = _text(value["source_ref"])
        if strict and not result["source_ref"].strip():
            raise ValueError("imported usage requires a nonempty source_ref")
    elif strict:
        raise ValueError("imported usage requires source_ref")
    for key in TOKEN_FIELDS:
        number = value.get(key)
        if number is not None and (type(number) is not int or number < 0):
            raise ValueError("usage token counts must be nonnegative integers or null")
        result[key] = number
    return result


def _refs(value: object, inputs: bool = False) -> list:
    if not isinstance(value, list) or len(value) > MAX_REFS:
        raise ValueError("references must be a list of at most 32 items")
    result = []
    for item in value:
        if isinstance(item, str) and not inputs:
            result.append(_text(item))
        elif isinstance(item, dict):
            allowed = INPUT_REF_FIELDS if inputs else {"path", "sha256"}
            if set(item) - allowed:
                raise ValueError("reference contains unsupported fields")
            clean = {}
            for key, val in item.items():
                if key == "bytes":
                    if type(val) is not int or val < 0:
                        raise ValueError("reference bytes must be nonnegative")
                    clean[key] = val
                else:
                    clean[key] = _text(val)
            result.append(clean)
        else:
            raise ValueError("invalid reference")
    return result


def _metadata(value: object) -> dict:
    if not isinstance(value, dict):
        raise ValueError("metadata must be an object")
    result = {}
    for key, val in value.items():
        if key not in METADATA_FIELDS:
            raise ValueError("metadata contains unsupported fields")
        if key == "budget_remaining":
            if val is not None and (type(val) not in (int, float) or val < 0 or not val < float("inf")):
                raise ValueError("budget_remaining must be finite nonnegative seconds or null")
            result[key] = val
        elif isinstance(val, str):
            result[key] = _text(val)
        elif val is None or type(val) in (int, bool):
            result[key] = val
        elif isinstance(val, list) and len(val) <= MAX_REFS and all(isinstance(x, str) for x in val):
            result[key] = [_text(x) for x in val]
        else:
            raise ValueError("unsupported metadata value")
    return result


def _record(event: str, fields: dict, correlation: dict, writer_id: str) -> dict:
    if not isinstance(event, str) or not _EVENT.fullmatch(event):
        raise ValueError("event must be a safe lowercase event name")
    record = {
        "schema_version": SCHEMA_VERSION, **correlation, "event": event,
        "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "writer_id": writer_id, "event_id": uuid.uuid4().hex, "span_id": uuid.uuid4().hex,
    }
    errors = []
    for key, value in fields.items():
        if key == "run_id":
            continue
        try:
            if key in ID_FIELDS:
                if value is not None:
                    record[key] = _text(value)
            elif key in NUMBER_FIELDS:
                if type(value) not in (int, float) or value < 0 or not value < float("inf"):
                    raise ValueError("invalid numeric metadata")
                record[key] = value
            elif key == "usage":
                record[key] = _usage(value)
            elif key in ("evidence_refs", "input_refs"):
                record[key] = _refs(value, key == "input_refs")
            elif key == "metadata":
                record[key] = _metadata(value)
            else:
                errors.append("fields_dropped")
        except (ValueError, TypeError):
            errors.append("invalid_" + key if key in {"usage", "metadata", "evidence_refs", "input_refs"} else "invalid_field")
    record["integrity"] = {"status": "partial" if errors else "complete", "errors": sorted(set(errors)), "lost_events": 0}
    return record


def _encode(record: dict) -> bytes:
    return (json.dumps(record, ensure_ascii=True, separators=(",", ":"), allow_nan=False) + "\n").encode()


def _process_alive(pid: int) -> bool:
    if os.name == "nt":
        import ctypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [ctypes.c_ulong, ctypes.c_int, ctypes.c_ulong]
        kernel.OpenProcess.restype = ctypes.c_void_p
        kernel.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
        kernel.CloseHandle.argtypes = [ctypes.c_void_p]
        handle = kernel.OpenProcess(0x00100000, False, pid)
        if not handle:
            return ctypes.get_last_error() != 87
        try:
            return kernel.WaitForSingleObject(handle, 0) != 0
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _lock_owner(path: Path) -> tuple[dict, os.stat_result]:
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_size > 256:
        raise ValueError("unsafe trace lock")
    # Reading a contested lock with a Windows CRT handle can prevent its owner from releasing it.
    for candidate in path.parent.glob(".append-*.owner"):
        match = re.fullmatch(r"\.append-([1-9][0-9]*)-([a-f0-9]{32})\.owner", candidate.name)
        if not match:
            continue
        try:
            owner_info = candidate.lstat()
        except FileNotFoundError:
            continue
        if (stat.S_ISREG(owner_info.st_mode)
                and (owner_info.st_dev, owner_info.st_ino) == (info.st_dev, info.st_ino)):
            return {"pid": int(match[1]), "token": match[2]}, info
    raise FileNotFoundError("trace lock owner changed")


def _remove_dead_lock(lock: Path) -> None:
    guard = _child(lock.parent, ".append-recovery", transient=True)
    try:
        guard.mkdir()
    except (FileExistsError, PermissionError):
        return
    try:
        try:
            owner, identity = _lock_owner(lock)
        except FileNotFoundError:
            return
        if not _process_alive(owner["pid"]):
            lock.unlink()
            abandoned = _child(lock.parent, f".append-{owner['pid']}-{owner['token']}.owner", transient=True)
            try:
                info = abandoned.lstat()
                if (info.st_dev, info.st_ino) == (identity.st_dev, identity.st_ino):
                    abandoned.unlink()
            except FileNotFoundError:
                pass
    finally:
        guard.rmdir()


@contextmanager
def _writer_lock(root: Path):
    lock = _child(root, ".append.lock", transient=True)
    token = uuid.uuid4().hex
    owner = _child(root, f".append-{os.getpid()}-{token}.owner", transient=True)
    flags = os.O_CREAT | os.O_EXCL | os.O_WRONLY
    fd = os.open(owner, flags, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="ascii") as stream:
            json.dump({"pid": os.getpid(), "token": token}, stream)
        deadline = time.monotonic() + LOCK_TIMEOUT
        acquired = False
        while not acquired:
            try:
                os.link(owner, lock)
                acquired = True
            except FileExistsError:
                _remove_dead_lock(lock)
                if time.monotonic() >= deadline:
                    if (root / ".append-recovery").exists():
                        raise TimeoutError("trace recovery guard present")
                    raise TimeoutError("trace lock timeout")
                time.sleep(0.01)
        try:
            yield
        finally:
            current, _ = _lock_owner(lock)
            if current == {"pid": os.getpid(), "token": token}:
                lock.unlink()
    finally:
        owner.unlink(missing_ok=True)


def _open_writer(root: Path, key: tuple, payload_bytes: int = 0, reserve: int = 2048) -> dict:
    writers = _child(root, "writers")
    writers.mkdir(exist_ok=True)
    if not writers.is_dir():
        raise ValueError("writers path is not a directory")
    for index in range(MAX_WRITERS):
        path = _child(writers, f"writer-{index:02d}.jsonl")
        try:
            info = path.lstat()
        except FileNotFoundError:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            try:
                info = os.fstat(fd)
            finally:
                os.close(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("trace writer is not a privately owned regular file")
        if info.st_size:
            fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
            try:
                actual = os.fstat(fd)
                if (actual.st_dev, actual.st_ino) != (info.st_dev, info.st_ino):
                    raise ValueError("trace writer identity changed")
                os.lseek(fd, -1, os.SEEK_END)
                if os.read(fd, 1) != b"\n":
                    continue
            finally:
                os.close(fd)
        if info.st_size + payload_bytes <= MAX_WRITER_BYTES - reserve:
            producer = _WRITERS.setdefault(key, {"id": f"python-{os.getpid()}-{uuid.uuid4().hex}"})
            return {"path": path, "id": producer["id"], "identity": (info.st_dev, info.st_ino)}
    raise OSError("trace writer capacity reached")


def _append(writer: dict, payload: bytes) -> None:
    path = writer["path"]
    _child(path.parent, path.name)
    flags = os.O_WRONLY | os.O_APPEND | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("trace writer is not a privately owned regular file")
        if (info.st_dev, info.st_ino) != writer["identity"]:
            raise ValueError("trace writer identity changed")
        if info.st_size + len(payload) > MAX_WRITER_BYTES:
            raise OSError("trace writer byte capacity reached")
        view = memoryview(payload)
        while view:
            written = os.write(fd, view)
            if not written:
                raise OSError("trace append did not write data")
            view = view[written:]
    finally:
        os.close(fd)


def _lost(project: str | Path, run_id: str, reason: str = "io_error") -> None:
    key = (str(Path(project).absolute()), run_id)
    _LOST[key] = _LOST.get(key, 0) + 1
    if key not in _WARNED:
        _WARNED.add(key)
        try:
            location = f"; inspect .shipwright/runtime/traces/{run_id}/.append-recovery" if reason == "recovery_guard_present" else ""
            print(f"shipwright trace incomplete: collection failed ({reason}); verification is unchanged{location}", file=sys.stderr)
        except Exception:
            pass


def emit(project: str | Path, event: str, **fields) -> str | None:
    """Append allowlisted metadata. Collection errors never fail verification."""
    selected = fields.get("run_id") or os.environ.get("SHIPWRIGHT_TRACE_RUN_ID") or "unknown"
    with _LOCK:
        try:
            correlation = context(project, fields.get("run_id"), fields.get("session_id"), fields.get("turn_id"))
            if not correlation:
                return None
            selected = correlation["run_id"]
            root = _safe_path(project, selected, create=True)
            key = (str(Path(project).resolve()), selected, os.getpid())
            producer = _WRITERS.setdefault(key, {"id": f"python-{os.getpid()}-{uuid.uuid4().hex}"})
            record = _record(event, fields, correlation, producer["id"])
            lost_key = (str(Path(project).absolute()), selected)
            pending = _LOST.get(lost_key, 0)
            if pending:
                record["integrity"] = {"status": "partial", "errors": sorted(set(record["integrity"]["errors"]) | {"collection_lost"}), "lost_events": pending}
            payload = _encode(record)
            with _writer_lock(root):
                try:
                    if len(payload) > MAX_RECORD_BYTES:
                        raise OSError("trace record capacity reached")
                    writer = _open_writer(root, key, len(payload))
                    _append(writer, payload)
                except OSError as error:
                    if "capacity reached" not in str(error):
                        raise
                    marker = _record("trace.incomplete", {"metadata": {"reason_code": "capacity", "lost_events": 1}}, correlation, producer["id"])
                    marker["integrity"] = {"status": "partial", "errors": ["capacity"], "lost_events": 1}
                    marker_payload = _encode(marker)
                    writer = _open_writer(root, key, len(marker_payload), reserve=0)
                    _append(writer, marker_payload)
                    _lost(project, selected, "capacity")
                    return None
            _LOST.pop(lost_key, None)
            return record["event_id"]
        except Exception as error:
            reason = ("recovery_guard_present" if str(error) == "trace recovery guard present" else
                      "lock_timeout" if isinstance(error, TimeoutError) else
                      "unsafe_path" if isinstance(error, ValueError) else
                      "capacity" if "capacity reached" in str(error) else "io_error")
            _lost(project, str(selected), reason)
            return None


def _valid_record(value: object, run_id: str) -> bool:
    if not isinstance(value, dict):
        return False
    required = {"schema_version", "run_id", "trace_id", "event_id", "span_id", "event", "timestamp", "writer_id", "integrity"}
    allowed = required | ID_FIELDS | NUMBER_FIELDS | {"usage", "metadata", "evidence_refs", "input_refs"}
    if not required <= set(value) or set(value) - allowed:
        return False
    if type(value["schema_version"]) is not int or value["schema_version"] != 1 or value["run_id"] != run_id or not isinstance(value["event"], str) or not _EVENT.fullmatch(value["event"]):
        return False
    try:
        for key in ID_FIELDS | {"writer_id", "timestamp"}:
            if key in value and _text(value[key]) != value[key]:
                return False
        if not value["timestamp"].endswith("Z"):
            return False
        datetime.fromisoformat(value["timestamp"].replace("Z", "+00:00"))
        for key in NUMBER_FIELDS:
            if key in value and (type(value[key]) not in (int, float) or value[key] < 0 or not value[key] < float("inf")):
                return False
        if "usage" in value:
            usage = _usage(value["usage"])
            if any(usage[k] != v for k, v in value["usage"].items()):
                return False
        if "metadata" in value:
            if _metadata(value["metadata"]) != value["metadata"]:
                return False
        for key in ("evidence_refs", "input_refs"):
            if key in value:
                if _refs(value[key], key == "input_refs") != value[key]:
                    return False
        integrity = value["integrity"]
        if not isinstance(integrity, dict) or set(integrity) != {"status", "errors", "lost_events"}:
            return False
        if integrity["status"] not in {"complete", "partial"} or not isinstance(integrity["errors"], list):
            return False
        if any(not isinstance(x, str) or not _EVENT.fullmatch(x) for x in integrity["errors"]):
            return False
        if type(integrity["lost_events"]) is not int or integrity["lost_events"] < 0:
            return False
    except (ValueError, TypeError, KeyError):
        return False
    return True


def _read_events(project: str | Path, run_id: str) -> tuple[list[dict], set[str], int]:
    events = []
    flags = set()
    root = _safe_path(project, run_id)
    writers = _child(root, "writers")
    if not writers.exists():
        return [], {"no_events"}, 0
    if not writers.is_dir():
        return [], {"unreadable_writer_directory"}, 0
    paths = sorted(writers.glob("*.jsonl"))
    if len(paths) > MAX_WRITERS:
        flags.add("writer_capacity_exceeded")
    if len(paths) == MAX_WRITERS:
        flags.add("writer_capacity_reached")
    for path in paths[:MAX_WRITERS]:
        try:
            _child(writers, path.name)
            info = path.stat()
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise ValueError("unsafe writer")
            if info.st_size == 0:
                flags.add("empty_writer")
            if info.st_size > MAX_WRITER_BYTES:
                flags.add("writer_capacity_exceeded")
            with path.open("rb") as stream:
                consumed = 0
                while consumed < MAX_WRITER_BYTES:
                    line = stream.readline(MAX_RECORD_BYTES + 1)
                    if not line:
                        break
                    consumed += len(line)
                    if len(line) > MAX_RECORD_BYTES:
                        flags.add("record_capacity_exceeded")
                        break
                    if not line.endswith(b"\n"):
                        flags.add("truncated_record")
                        continue
                    try:
                        event = json.loads(line)
                    except (ValueError, UnicodeDecodeError):
                        flags.add("corrupt_record")
                        continue
                    if not _valid_record(event, run_id):
                        flags.add("invalid_record")
                        continue
                    events.append(event)
                    if len(events) >= MAX_EVENTS:
                        flags.add("event_capacity_exceeded")
                        return events, flags, len(paths)
        except (OSError, ValueError):
            flags.add("unreadable_writer")
    return events, flags, len(paths)


def _summary(project: str | Path, run_id: str) -> tuple[dict, list[dict]]:
    run_id = _run_id(run_id)
    events, flags, writer_count = _read_events(project, run_id)
    unique = {}
    duplicate_events = 0
    for event in events:
        old = unique.get(event["event_id"])
        if old is not None:
            duplicate_events += 1
            if old != event:
                flags.add("conflicting_event_id")
            continue
        unique[event["event_id"]] = event
    events = list(unique.values())
    spans = {e["span_id"] for e in events}
    missing_parents = sorted({e["parent_span_id"] for e in events if e.get("parent_span_id") and e["parent_span_id"] not in spans})
    if missing_parents:
        flags.add("missing_parents")
    requests: dict[str, dict] = {}
    duplicate_usage = 0
    unlinked = 0
    for event in events:
        integrity = event["integrity"]
        if integrity["status"] != "complete" or integrity["lost_events"]:
            flags.add("collection_incomplete")
            flags.update(integrity["errors"])
        if event["event"] == "trace.incomplete":
            flags.add("collection_incomplete")
        if event["event"] in {"run.error", "run.failed"}:
            flags.add("run_failed")
        if event["event"].startswith("model.") or "usage" in event:
            request_id = event.get("provider_request_id")
            if not request_id:
                unlinked += 1
                flags.add("uncorrelated_model_events")
                continue
            request = requests.setdefault(request_id, {"usage": {}, "sources": set(), "conflicts": set(), "roles": set()})
            if event.get("role"):
                request["roles"].add(event["role"])
            usage = event.get("usage")
            if not usage:
                continue
            if request["sources"]:
                duplicate_usage += 1
            request["sources"].add(usage["source"])
            for field in TOKEN_FIELDS:
                number = usage.get(field)
                if number is None:
                    continue
                old = request["usage"].get(field)
                if old is not None and old != number:
                    request["conflicts"].add(field)
                    flags.add("conflicting_usage")
                request["usage"][field] = number
    totals = {}
    subtotals = {}
    for field in TOKEN_FIELDS:
        values = [r["usage"][field] for r in requests.values() if field in r["usage"] and field not in r["conflicts"]]
        subtotals[field] = sum(values) if values else None
        totals[field] = sum(values) if requests and len(values) == len(requests) and not unlinked else None
    if totals["input_tokens"] is None or totals["output_tokens"] is None:
        flags.add("usage_unknown")
    if any(totals[field] is None for field in TOKEN_FIELDS[2:]):
        flags.add("cache_usage_unknown")
    total_tokens = totals["input_tokens"] + totals["output_tokens"] if totals["input_tokens"] is not None and totals["output_tokens"] is not None else None
    if not any(e["event"] == "run.start" for e in events):
        flags.add("run_start_missing")
    if not any(e["event"] == "run.end" for e in events):
        flags.add("run_end_missing")
    lost = _LOST.get((str(Path(project).absolute()), run_id), 0)
    if lost:
        flags.add("collection_lost")
    starts = [e["timestamp"] for e in events if e["event"] == "run.start"]
    ends = [e["timestamp"] for e in events if e["event"] == "run.end"]
    by_role = {}
    for request in requests.values():
        roles = request["roles"]
        role = next(iter(roles)) if len(roles) == 1 else "unknown"
        if len(roles) > 1:
            flags.add("conflicting_role_attribution")
        by_role.setdefault(role, []).append(request)
    role_usage = {}
    for role, rows in sorted(by_role.items()):
        values = {}
        for field in TOKEN_FIELDS:
            counts = [r["usage"][field] for r in rows if field in r["usage"] and field not in r["conflicts"]]
            values[field] = sum(counts) if len(counts) == len(rows) else None
        role_usage[role] = {"requests": len(rows), **values}
        role_usage[role]["total_tokens"] = values["input_tokens"] + values["output_tokens"] if values["input_tokens"] is not None and values["output_tokens"] is not None else None
    end_events = [e for e in events if e["event"] == "run.end"]
    end_events.sort(key=lambda e: e["timestamp"])
    outcome = end_events[-1].get("status", end_events[-1].get("metadata", {}).get("outcome", "unknown")) if end_events else "unknown"
    if outcome in {"failed", "error"}:
        flags.add("run_failed")
    summary = {
        "schema_version": 1, "run_id": run_id, "event_count": len(events), "writer_count": writer_count,
        "complete": not (flags - {"run_failed"}), "flags": sorted(flags), "missing_parent_span_ids": missing_parents,
        "run_outcome": outcome,
        "duplicate_events": duplicate_events, "duplicate_usage_observations": duplicate_usage,
        "lost_events_observed_in_process": lost, "started_at": min(starts) if starts else None,
        "ended_at": max(ends) if ends else None,
        "usage": {"requests": len(requests), "observed_requests": sum(bool(r["sources"]) for r in requests.values()),
                  **totals, "total_tokens": total_tokens, "known_subtotals": subtotals,
                  "sources": sorted({s for r in requests.values() for s in r["sources"]}), "by_role": role_usage,
                  "status": "observed" if total_tokens is not None and "conflicting_usage" not in flags else "unknown"},
        "ordering": "timestamps are display order, not inferred causality",
    }
    events.sort(key=lambda e: (e["timestamp"], e["writer_id"], e["event_id"]))
    return summary, events


def summarize(project: str | Path, run_id: str) -> dict:
    """Read producer files without mutating trace or verification state."""
    return _summary(project, run_id)[0]


def _write_view(root: Path, name: str, payload: bytes) -> None:
    target = _child(root, name)
    temporary = _child(root, "." + name + "-" + uuid.uuid4().hex)
    try:
        with temporary.open("xb") as stream:
            stream.write(payload)
        _child(root, name)
        os.replace(temporary, target)
    finally:
        if temporary.exists():
            temporary.unlink()


def ingest(project: str | Path, run_id: str, record: dict) -> str | None:
    """Import normalized observed usage metadata. Provider payloads are rejected."""
    allowed = {"schema_version", "provider_request_id", "model", "role", "session_id", "turn_id",
               "span_id", "parent_span_id", "usage", "evidence_refs"}
    if not isinstance(record, dict) or set(record) - allowed or type(record.get("schema_version")) is not int or record.get("schema_version") != 1:
        raise ValueError("ingest accepts only the normalized usage envelope")
    if not record.get("provider_request_id") or not record.get("model"):
        raise ValueError("ingest requires provider_request_id and model")
    _run_id(run_id)
    normalized = {k: v for k, v in record.items() if k != "schema_version"}
    normalized["usage"] = _usage(record.get("usage"), strict=True)
    for key, value in normalized.items():
        if key in ID_FIELDS:
            _text(value)
    if "evidence_refs" in normalized:
        _refs(normalized["evidence_refs"])
    return emit(project, "model.usage", run_id=run_id, **normalized)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    report = commands.add_parser("report", help="summarize local observable metadata")
    report.add_argument("--project", default=".")
    report.add_argument("--run-id", required=True)
    report.add_argument("--write", action="store_true", help="write derived events.jsonl and summary.json")
    report.add_argument("--require-complete", action="store_true")
    importer = commands.add_parser("ingest", help="import normalized usage metadata without provider calls")
    importer.add_argument("--project", default=".")
    importer.add_argument("--run-id", required=True)
    importer.add_argument("--file", default="-", help="normalized metadata JSON file, or stdin")
    args = parser.parse_args(argv)
    try:
        if args.command == "report":
            summary, events = _summary(args.project, args.run_id)
            if args.write:
                root = _safe_path(args.project, args.run_id, create=True)
                _write_view(root, "events.jsonl", b"".join(_encode(e) for e in events))
                _write_view(root, "summary.json", (json.dumps(summary, indent=2) + "\n").encode())
            print(json.dumps(summary, indent=2))
            return 1 if args.require_complete and not summary["complete"] else 0
        if args.file == "-":
            payload = sys.stdin.buffer.read(MAX_RECORD_BYTES + 1)
        else:
            with Path(args.file).open("rb") as stream:
                payload = stream.read(MAX_RECORD_BYTES + 1)
        if len(payload) > MAX_RECORD_BYTES:
            raise ValueError("ingest metadata exceeds record capacity")
        event_id = ingest(args.project, args.run_id, json.loads(payload))
        print(json.dumps({"recorded": event_id is not None, "event_id": event_id}))
        return 0 if event_id else 1
    except (OSError, ValueError, TypeError) as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
