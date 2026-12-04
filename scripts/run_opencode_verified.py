#!/usr/bin/env python3
"""Run OpenCode noninteractively and require Shipwright H4 completion.

The wrapper is the enforceable completion contract for `opencode run`: OpenCode
1.19.x has no native blocking Stop hook, so a normal run can exit before the
idle continuation does anything. This wrapper:

* starts OpenCode with JSON events and captures the real session id;
* lets the installed plugin perform H1/H2 in the child process;
* calls the canonical `finish` validator after the process returns;
* bounded-resumes the exact captured session when validation is blocked;
* returns nonzero for process failure, absent plugin/state, or blocked upkeep.

It never accepts a hand-written passed flag. It writes edit-run logs under
``.shipwright/state/opencode-runs/<task>/`` and review logs in the system temp
directory so a read-only task does not create project files.

Exit codes:
  0 validated, or read-only run with no project mutation
  2 invalid wrapper arguments
  3 no plugin/state was created (H1 absent)
  4 validator blocked completion
  5 underlying OpenCode process failed
  6 timeout
  7 read-only run modified project files
  8 a session id could not be captured for resume
  9 the user closed or cancelled the work item
 10 the user suspended the work item
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid

CORE_PATH = Path(__file__).resolve().parent / "verification_state.py"
spec = importlib.util.spec_from_file_location("shipwright_verification_state", CORE_PATH)
if spec is None or spec.loader is None:
    raise SystemExit(f"cannot load the canonical validator: {CORE_PATH}")
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)

EXIT_OK = 0
EXIT_USAGE = 2
EXIT_ABSENT = 3
EXIT_BLOCKED = 4
EXIT_PROCESS = 5
EXIT_TIMEOUT = 6
EXIT_READ_ONLY_MUTATION = 7
EXIT_NO_SESSION = 8
EXIT_CANCELLED = 9
EXIT_SUSPENDED = 10


def trace(project: Path, event: str, **fields) -> None:
    try:
        core.trace_event(project, event, **fields)
    except Exception:
        pass


def opencode_command(value: str, extra: list[str]) -> list[str]:
    path = value
    lower = value.lower()
    if lower.endswith(".py"):
        return [sys.executable, value, *extra]
    if any(sep in value for sep in ("/", "\\")):
        path = str(Path(value).expanduser().resolve())
    else:
        found = shutil.which(value)
        if found:
            path = found
    if lower.endswith(".ps1") or path.lower().endswith(".ps1"):
        shell = shutil.which("pwsh") or shutil.which("powershell") or "powershell"
        return [shell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path, *extra]
    if lower.endswith((".cmd", ".bat")) or path.lower().endswith((".cmd", ".bat")):
        return [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/c", path, *extra]
    return [path, *extra]


def log_folder(project: Path, task: str, mode: str) -> Path:
    slug = core.task_slug(task)
    if mode == "review":
        folder = Path(tempfile.gettempdir()) / "shipwright-opencode-runs" / slug
    else:
        folder = project / ".shipwright" / "state" / "opencode-runs" / slug
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def child_env(mode: str, task: str) -> dict:
    env = dict(os.environ)
    # The host harness sometimes sets this to disable external plugins. The
    # wrapper cannot enforce H1/H2/H4 without the installed Shipwright plugin.
    env.pop("OPENCODE_PURE", None)
    env["SHIPWRIGHT_MODE"] = mode
    env["SHIPWRIGHT_TASK"] = task
    env["SHIPWRIGHT_TASK_ID"] = task
    env["SHIPWRIGHT_NO_IDLE_CONTINUE"] = "1"
    env["SHIPWRIGHT_VERIFY"] = str(CORE_PATH)
    env["PYTHONIOENCODING"] = "utf-8"
    return env


def session_from(value, depth: int = 0) -> str | None:
    if depth > 8:
        return None
    if isinstance(value, dict):
        event_type = str(value.get("type") or "")
        properties = value.get("properties")
        candidates = [
            value.get("sessionID"),
            value.get("session_id"),
            properties.get("sessionID") if isinstance(properties, dict) else None,
            properties.get("session_id") if isinstance(properties, dict) else None,
            properties.get("info", {}).get("id") if isinstance(properties, dict) and isinstance(properties.get("info"), dict) else None,
            properties.get("info", {}).get("sessionID") if isinstance(properties, dict) and isinstance(properties.get("info"), dict) else None,
        ]
        if "session" in event_type and isinstance(properties, dict):
            info = properties.get("info")
            if isinstance(info, dict):
                candidates.append(info.get("id"))
        for candidate in candidates:
            if isinstance(candidate, str) and candidate:
                return candidate
        for item in value.values():
            found = session_from(item, depth + 1)
            if found:
                return found
    elif isinstance(value, list):
        for item in value:
            found = session_from(item, depth + 1)
            if found:
                return found
    return None


def run_once(
    command: list[str],
    args: list[str],
    env: dict,
    log_path: Path,
    timeout: float,
) -> dict:
    started = time.monotonic()
    with log_path.open("w", encoding="utf-8", errors="replace") as log:
        process = subprocess.Popen(
            [*command, *args],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            cwd=None,
        )
        lines: queue.Queue[str | None] = queue.Queue()

        def reader() -> None:
            assert process.stdout is not None
            try:
                for line in process.stdout:
                    lines.put(line)
            finally:
                lines.put(None)

        thread = threading.Thread(target=reader, daemon=True)
        thread.start()
        session_id = None
        timed_out = False
        while True:
            if time.monotonic() - started > timeout:
                timed_out = True
                process.kill()
                break
            try:
                line = lines.get(timeout=0.1)
            except queue.Empty:
                if process.poll() is not None and lines.empty():
                    break
                continue
            if line is None:
                break
            log.write(line)
            log.flush()
            try:
                event = json.loads(line)
            except ValueError:
                continue
            found = session_from(event)
            if found:
                session_id = found
        if not timed_out:
            try:
                returncode = process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                timed_out = True
                process.kill()
                returncode = process.wait(timeout=10)
        else:
            returncode = process.wait(timeout=10)
        thread.join(timeout=2)
    return {
        "returncode": returncode,
        "session_id": session_id,
        "timed_out": timed_out,
        "log": str(log_path),
        "duration_seconds": round(time.monotonic() - started, 2),
    }


def continuation_message(reasons: list[str], project: Path, task: str, session_id: str) -> str:
    shown = reasons[:12]
    more = len(reasons) - len(shown)
    lines = [
        "Shipwright validation still blocks completion.",
        "Continue in this exact session and fix these findings:",
        *[f"- {reason}" for reason in shown],
    ]
    if more > 0:
        lines.append(f"- ... {more} more")
    lines.extend(
        [
            "",
            "Commands:",
            f'python "{CORE_PATH}" --project "{project}" status --task "{task}"',
            f'For a new check: python "{CORE_PATH}" --project "{project}" check --task "{task}" --spec -',
            f'Rerun only when needed: python "{CORE_PATH}" --project "{project}" check --task "{task}" --id <check-id>',
            "Review every maintenance class and whether new assets or knowledge are needed; absence alone is not a decision.",
            "Submit the current maintenance.view_ref, reviewed_all_assets, basis, new_assets and required status/note decisions. Evidence paths and runtime upkeep are derived.",
            f'python "{CORE_PATH}" --project "{project}" complete --session "{session_id}" --task "{task}" --review -',
            "complete validates tasks and the session once without running checks. Do not report success until reply_allowed and verification_passed are true.",
        ]
    )
    return "\n".join(lines)


def dirty_signature(snapshot: dict) -> dict[str, tuple]:
    return {
        item["path"]: (
            item.get("status"),
            item.get("sha256"),
            bool(item.get("deleted")),
        )
        for item in snapshot.get("dirty", [])
    }


def state_signature(project: Path, task: str) -> dict:
    path = core.state_path(project, task)
    try:
        data = path.read_bytes()
        stat = path.stat()
    except FileNotFoundError:
        return {"exists": False}
    except OSError:
        return {"exists": True, "unreadable": True}
    return {
        "exists": True,
        "size": len(data),
        "mtime_ns": stat.st_mtime_ns,
        "sha256": hashlib.sha256(data).hexdigest(),
    }


def summarize(
    status: str,
    *,
    task: str,
    mode: str,
    session_id: str | None,
    attempts: list[dict],
    reasons: list[str] | None = None,
    logs: list[str] | None = None,
    detail: str = "",
) -> dict:
    return {
        "ok": status in ("completed", "read_only_no_change"),
        "verification_passed": status == "completed",
        "status": status,
        "task": task,
        "mode": mode,
        "session_id": session_id,
        "attempts": attempts,
        "reasons": reasons or [],
        "logs": logs or [],
        "detail": detail,
    }


def lifecycle_result(
    project: Path,
    task: str,
    session_id: str | None,
    attempts: list[dict],
    *,
    before_run: bool = False,
) -> tuple[dict, int] | None:
    """A user's stop decision takes precedence over another automatic run."""
    if not core.state_path(project, task).is_file():
        return None
    lifecycle = core.load_state(project, task).get("lifecycle", {})
    status = lifecycle.get("status", "active")
    reason = lifecycle.get("reason", "")
    if status == "suspended":
        result_status, code = "suspended", EXIT_SUSPENDED
    elif status == "closed" and reason != "verified_complete":
        result_status, code = "cancelled", EXIT_CANCELLED
    elif status == "closed" and before_run:
        result_status, code = "absent_plugin_or_state", EXIT_ABSENT
    else:
        return None
    summary = summarize(
        result_status,
        task=task,
        mode="edit",
        session_id=session_id,
        attempts=attempts,
        reasons=[f"lifecycle_{status}:{reason}"],
        logs=[item["log"] for item in attempts],
        detail=(
            "H1 did not refresh the completed work item; an explicit user resume is required before another run."
            if status == "closed" and reason == "verified_complete"
            else "No automatic continuation was started; lifecycle status is independent of verification."
        ),
    )
    summary["lifecycle"] = lifecycle
    return summary, code


def continuation_scope_reasons(project: Path, task: str, session_id: str | None, generation: int | None) -> list[str]:
    state = core.load_state(project, task)
    if generation is not None and state.get("lifecycle", {}).get("generation", 0) != generation:
        return ["stale_continuation_generation"]
    if not session_id:
        return []
    current = core.session_status(project, session_id).get("current_turn") or {}
    scope = state.get("scope", {})
    if (
        current.get("purpose") not in ("edit", "verify")
        or task not in current.get("work_item_ids", [])
        or scope.get("session_id") != session_id
        or scope.get("turn_id") != current.get("id")
    ):
        return ["stale_continuation_turn"]
    return []


def run_edit(
    project: Path,
    task: str,
    command: list[str],
    base_args: list[str],
    env: dict,
    attempts_allowed: int,
    timeout: float,
    folders: Path,
) -> tuple[dict, int]:
    attempts: list[dict] = []
    deadline = time.monotonic() + timeout
    session_id: str | None = None
    reasons: list[str] = []
    generation = (
        core.load_state(project, task).get("lifecycle", {}).get("generation", 0)
        if core.state_path(project, task).is_file() else 0
    )
    for attempt in range(1 + max(0, attempts_allowed)):
        stopped = lifecycle_result(project, task, session_id, attempts, before_run=True)
        if stopped:
            return stopped
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return summarize("timeout", task=task, mode="edit", session_id=session_id,
                             attempts=attempts, reasons=reasons, logs=[item["log"] for item in attempts],
                             detail="The total wrapper budget, including resumes, was exhausted"), EXIT_TIMEOUT
        if attempt:
            reasons = continuation_scope_reasons(project, task, session_id, generation)
            if reasons:
                return summarize(
                    "validator_failure", task=task, mode="edit", session_id=session_id,
                    attempts=attempts, reasons=reasons, logs=[item["log"] for item in attempts],
                    detail="The current user turn or resume generation changed; no automatic resume was started.",
                ), EXIT_BLOCKED
        resume = bool(session_id)
        args = list(base_args)
        if resume:
            args.extend(["--session", session_id])
        log_path = folders / f"attempt-{attempt + 1}.jsonl"
        before_state = state_signature(project, task)
        attempt_env = dict(env, SHIPWRIGHT_PROMPT_ORIGIN="hook" if resume else "user")
        trace(project, "process.started", session_id=session_id, metadata={"attempt": attempt + 1, "budget_remaining": round(remaining, 3)})
        result = run_once(command, args, attempt_env, log_path, remaining)
        result["attempt"] = attempt + 1
        result["resumed"] = resume
        attempts.append(result)
        session_id = result["session_id"] or session_id
        trace(project, "process.finished", session_id=session_id,
              duration_ms=round(result["duration_seconds"] * 1000),
              evidence_refs=[str(log_path)], metadata={"attempt": attempt + 1, "exit_code": result["returncode"],
                                                       "budget_remaining": max(0, round(deadline - time.monotonic(), 3))})
        stopped = lifecycle_result(project, task, session_id, attempts)
        if stopped:
            return stopped
        if result["timed_out"] or time.monotonic() >= deadline:
            return summarize(
                "timeout",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                logs=[item["log"] for item in attempts],
                detail="OpenCode exceeded the total wrapper budget, including resumes",
            ), EXIT_TIMEOUT
        if result["returncode"] != 0:
            return summarize(
                "process_failure",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                logs=[item["log"] for item in attempts],
                detail=f"OpenCode exited with {result['returncode']}",
            ), EXIT_PROCESS
        if not core.state_path(project, task).is_file():
            return summarize(
                "absent_plugin_or_state",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                logs=[item["log"] for item in attempts],
                detail="H1 did not create project verification state; the Shipwright plugin may not be loaded",
            ), EXIT_ABSENT
        after_state = state_signature(project, task)
        if after_state == before_state:
            return summarize(
                "absent_plugin_or_state",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                logs=[item["log"] for item in attempts],
                detail="H1 did not refresh the task state during this attempt; refusing stale evidence from a prior run",
            ), EXIT_ABSENT
        state = core.load_state(project, task)
        if state.get("mode") != "edit":
            reasons = [f"wrong_mode:{state.get('mode')}"]
            return summarize(
                "validator_failure",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                reasons=reasons,
                logs=[item["log"] for item in attempts],
            ), EXIT_BLOCKED
        if not any(check.get("required", True) for check in state.get("checks", {}).values()):
            reasons = ["no_required_checks"]
            return summarize(
                "validator_failure",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                reasons=reasons,
                logs=[item["log"] for item in attempts],
                detail="an edit task needs at least one required executable check",
            ), EXIT_BLOCKED
        reasons = continuation_scope_reasons(project, task, session_id, generation)
        if reasons:
            return summarize(
                "validator_failure", task=task, mode="edit", session_id=session_id,
                attempts=attempts, reasons=reasons, logs=[item["log"] for item in attempts],
                detail="The captured run no longer owns the current work-item scope.",
            ), EXIT_BLOCKED
        generation = state.get("lifecycle", {}).get("generation", 0)
        session = core.session_status(project, session_id) if session_id else {"state": "none"}
        finished = core.finish_session(project, session_id) if session.get("state") != "none" else core.finish(project, task)
        passed = (finished.get("reply_allowed") is True and finished.get("verification_passed") is True
                  if session.get("state") != "none" else finished.get("ok") is True)
        stopped = lifecycle_result(project, task, session_id, attempts)
        if stopped:
            return stopped
        if time.monotonic() >= deadline:
            return summarize("timeout", task=task, mode="edit", session_id=session_id,
                             attempts=attempts, reasons=finished.get("reasons", []), logs=[item["log"] for item in attempts],
                             detail="The total wrapper budget, including final validation, was exhausted"), EXIT_TIMEOUT
        if passed:
            return summarize(
                "completed",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                logs=[item["log"] for item in attempts],
            ), EXIT_OK
        reasons = finished.get("reasons", [])
        state = core.load_state(project, task)
        if state.get("lifecycle", {}).get("status", "active") != "active":
            return summarize(
                "validator_failure",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                reasons=reasons or ["work_item_not_active"],
                logs=[item["log"] for item in attempts],
            ), EXIT_BLOCKED
        if attempt >= attempts_allowed:
            return summarize(
                "validator_failure",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                reasons=reasons,
                logs=[item["log"] for item in attempts],
                detail="bounded retries exhausted",
            ), EXIT_BLOCKED
        if not session_id:
            return summarize(
                "session_not_captured",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                reasons=reasons,
                logs=[item["log"] for item in attempts],
                detail="no session id was captured for an exact-session resume",
            ), EXIT_NO_SESSION
        base_args = [arg for arg in base_args]
        trace(project, "continuation.queued", session_id=session_id, metadata={"attempt": attempt + 2,
              "budget_remaining": max(0, round(deadline - time.monotonic(), 3))})
        base_args[1] = continuation_message(reasons, project, task, session_id)
    return summarize(
        "validator_failure",
        task=task,
        mode="edit",
        session_id=session_id,
        attempts=attempts,
        reasons=reasons,
        logs=[item["log"] for item in attempts],
    ), EXIT_BLOCKED


def run_review(
    project: Path,
    task: str,
    command: list[str],
    base_args: list[str],
    env: dict,
    timeout: float,
    folders: Path,
) -> tuple[dict, int]:
    before = dirty_signature(core.current_snapshot(project))
    log_path = folders / "attempt-1.jsonl"
    result = run_once(command, base_args, env, log_path, timeout)
    result["attempt"] = 1
    result["resumed"] = False
    attempts = [result]
    if result["timed_out"]:
        return summarize(
            "timeout",
            task=task,
            mode="review",
            session_id=result["session_id"],
            attempts=attempts,
            logs=[result["log"]],
        ), EXIT_TIMEOUT
    if result["returncode"] != 0:
        return summarize(
            "process_failure",
            task=task,
            mode="review",
            session_id=result["session_id"],
            attempts=attempts,
            logs=[result["log"]],
            detail=f"OpenCode exited with {result['returncode']}",
        ), EXIT_PROCESS
    after = dirty_signature(core.current_snapshot(project))
    mutations = sorted(path for path, value in after.items() if before.get(path) != value)
    if mutations:
        return summarize(
            "read_only_mutation",
            task=task,
            mode="review",
            session_id=result["session_id"],
            attempts=attempts,
            reasons=[f"project_modified:{path}" for path in mutations[:20]],
            logs=[result["log"]],
            detail="a read-only wrapper run changed project files",
        ), EXIT_READ_ONLY_MUTATION
    return summarize(
        "read_only_no_change",
        task=task,
        mode="review",
        session_id=result["session_id"],
        attempts=attempts,
        logs=[result["log"]],
    ), EXIT_OK


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Run OpenCode noninteractively and require Shipwright H4 completion.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "Edit task example:\n"
            "  python scripts/run_opencode_verified.py --project DIR --task my-change --mode edit --message \"Fix the bug\"\n"
            "Read-only example:\n"
            "  python scripts/run_opencode_verified.py --project DIR --task review-1 --mode review --message \"Review HEAD\"\n"
        ),
    )
    parser.add_argument("--project", default=".", help="target project directory")
    parser.add_argument("--task", required=True, help="stable task id (the plugin uses it for state)")
    parser.add_argument("--message", required=True, help="message passed to opencode run")
    parser.add_argument("--mode", choices=("edit", "review"), default="edit")
    parser.add_argument("--opencode", default="opencode", help="OpenCode executable; a .py path is run with this Python")
    parser.add_argument("--opencode-arg", action="append", default=[], help="extra argument before opencode run (repeatable)")
    parser.add_argument("--model", default=None)
    parser.add_argument("--agent", default=None)
    parser.add_argument("--max-resumes", type=int, default=1, help="bounded continuation attempts (default 1)")
    parser.add_argument("--timeout", type=float, default=900.0, help="total seconds including internal resumes")
    parser.add_argument("--json", action="store_true", help="accepted for scripting symmetry")
    args = parser.parse_args(argv)

    try:
        project = Path(args.project).expanduser().resolve()
        if not project.is_dir():
            raise core.VerificationError(f"project directory does not exist: {project}")
        task = core.task_slug(args.task)
    except core.VerificationError as error:
        print(json.dumps({"ok": False, "status": "invalid_input", "error": str(error)}, indent=2))
        return EXIT_USAGE
    if args.max_resumes < 0 or not math.isfinite(args.timeout) or args.timeout <= 0:
        print(json.dumps({"ok": False, "status": "invalid_input", "error": "max-resumes must be nonnegative and timeout must be finite and positive"}, indent=2))
        return EXIT_USAGE

    command = opencode_command(args.opencode, args.opencode_arg)
    base_args = ["run", args.message, "--format", "json", "--dir", str(project)]
    if args.agent:
        base_args.extend(["--agent", args.agent])
    if args.model:
        base_args.extend(["--model", args.model])
    env = child_env(args.mode, task)
    trace_run = "r-" + uuid.uuid4().hex
    os.environ["SHIPWRIGHT_TRACE_RUN_ID"] = trace_run
    env["SHIPWRIGHT_TRACE_RUN_ID"] = trace_run
    if args.mode == "edit":
        core.ensure_runtime_ignore(project)
    folders = log_folder(project, task, args.mode)
    trace(project, "run.start", run_id=trace_run, metadata={"budget_remaining": args.timeout, "coverage": "host_events_only"})

    if args.mode == "review":
        summary, code = run_review(project, task, command, base_args, env, args.timeout, folders)
    else:
        summary, code = run_edit(
            project,
            task,
            command,
            base_args,
            env,
            args.max_resumes,
            args.timeout,
            folders,
        )
    trace(project, "run.end", run_id=trace_run, session_id=summary.get("session_id"),
          status=summary["status"], metadata={"exit_code": code, "outcome": summary["status"]})
    summary["trace_run_id"] = trace_run
    print(json.dumps(summary, indent=2, sort_keys=True, ensure_ascii=False))
    return code


if __name__ == "__main__":
    sys.exit(main())
