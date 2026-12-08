#!/usr/bin/env python3
"""Run OpenCode with explicit project verification and exact-session resumption.

Edit runs prepare the canonical work item before launching OpenCode. The
child receives explicit check and finish instructions. The wrapper validates
the resulting evidence and may resume only the session observed in its JSON
events. Review logs go into system temp and project mutations fail the review.
The `run --dir` flag is probed per command: hosts that removed it select the
project through the process working directory instead.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import os
from pathlib import Path
import queue
import re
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

CMD_EXE_FALLBACK = "/mnt/c/Windows/System32/cmd.exe"
DIR_PROBE_TIMEOUT = 5.0
DIR_FLAG = re.compile(r"--dir(?![\w-])")
WSL_DRIVE_PATH = re.compile(r"^/mnt/([a-z])(/.*)?$", re.I)
WINDOWS_SHIM_SUFFIXES = (".cmd", ".bat", ".exe")
_DIR_FLAG_CACHE: dict[tuple[str, ...], bool] = {}


def trace(project: Path, event: str, **fields) -> None:
    try:
        core.trace_event(project, event, **fields)
    except Exception:
        pass


def is_wsl() -> bool:
    if os.name == "nt":
        return False
    try:
        version = Path("/proc/version").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return "microsoft" in version.lower()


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


def supports_dir_flag(command: list[str], env: dict) -> bool:
    """Probe `run --help` once per command; an unknown answer relies on the process working directory."""
    key = tuple(command)
    if key not in _DIR_FLAG_CACHE:
        try:
            probe = subprocess.run(
                [*command, "run", "--help"],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=DIR_PROBE_TIMEOUT,
                env=env,
            )
            _DIR_FLAG_CACHE[key] = bool(DIR_FLAG.search(probe.stdout + probe.stderr))
        except (OSError, ValueError, subprocess.TimeoutExpired):
            _DIR_FLAG_CACHE[key] = False
    return _DIR_FLAG_CACHE[key]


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
        if is_wsl():
            # WSL cannot execute a batch shim directly; cmd.exe can, given a Windows path.
            shell = shutil.which("cmd.exe") or CMD_EXE_FALLBACK
            return [shell, "/d", "/c", to_windows_path(Path(path)), *extra]
        return [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/c", path, *extra]
    return [path, *extra]


def build_run_args(
    message: str,
    *,
    dir_arg: str | None = None,
    agent: str | None = None,
    model: str | None = None,
    auto: bool = False,
    files: list[str] | None = None,
) -> tuple[list[str], int]:
    """Return the `opencode run` arguments and the index of the message slot that a resume replaces."""
    options: list[str] = []
    if dir_arg is not None:
        options.extend(["--dir", dir_arg])
    if agent:
        options.extend(["--agent", agent])
    if model:
        options.extend(["--model", model])
    if auto:
        options.append("--auto")
    if files:
        # `--` keeps the positional message out of the file list.
        attached = [part for path in files for part in ("-f", path)]
        args = ["run", "--format", "json", *options, *attached, "--", message]
        return args, len(args) - 1
    return ["run", message, "--format", "json", *options], 1


def log_folder(project: Path, task: str, mode: str) -> Path:
    slug = core.task_slug(task)
    if mode == "review":
        folder = Path(tempfile.gettempdir()) / "shipwright-opencode-runs" / slug
    else:
        folder = project / ".shipwright" / "state" / "opencode-runs" / slug
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def child_env() -> dict:
    env = dict(os.environ)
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
    cwd: str | None = None,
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
            cwd=cwd,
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


def verification_message(reasons: list[str], project: Path, task: str) -> str:
    shown = reasons[:12]
    more = len(reasons) - len(shown)
    lines = [
        "Run the explicit Shipwright verification steps.",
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
            f'python "{CORE_PATH}" --project "{project}" finish --task "{task}" --review -',
            "finish validates existing evidence without rerunning checks. Report unresolved findings when it fails.",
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
        result_status, code = "absent_verification_state", EXIT_ABSENT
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
            "An explicit user resume is required for a completed work item."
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
    if not session_id or core.session_status(project, session_id).get("state") == "none":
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
    *,
    cwd: str | None = None,
    message_index: int = 1,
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
            at = args.index("--") if "--" in args else 1
            args[at:at] = ["--session", session_id]
        log_path = folders / f"attempt-{attempt + 1}.jsonl"
        trace(project, "process.started", session_id=session_id, metadata={"attempt": attempt + 1, "budget_remaining": round(remaining, 3)})
        result = run_once(command, args, env, log_path, remaining, cwd=cwd)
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
                "absent_verification_state",
                task=task,
                mode="edit",
                session_id=session_id,
                attempts=attempts,
                logs=[item["log"] for item in attempts],
                detail="The prepared work item is missing",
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
        base_args[message_index] = verification_message(reasons, project, task)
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
    *,
    cwd: str | None = None,
) -> tuple[dict, int]:
    before = dirty_signature(core.current_snapshot(project))
    log_path = folders / "attempt-1.jsonl"
    result = run_once(command, base_args, env, log_path, timeout, cwd=cwd)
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
    mutations = sorted(path for path in before.keys() | after.keys() if before.get(path) != after.get(path))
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
            "Attached brief example:\n"
            "  python scripts/run_opencode_verified.py --project DIR --task my-change --mode edit --file brief.md --message \"Implement the brief\"\n"
        ),
    )
    parser.add_argument("--project", default=".", help="target project directory")
    parser.add_argument("--task", required=True, help="stable verification task id")
    parser.add_argument("--message", required=True, help="message passed to opencode run")
    parser.add_argument("--mode", choices=("edit", "review"), default="edit")
    parser.add_argument("--opencode", default="opencode", help="OpenCode executable; a .py path is run with this Python")
    parser.add_argument("--opencode-arg", action="append", default=[], help="extra argument before opencode run (repeatable)")
    parser.add_argument("--model", default=None)
    parser.add_argument("--agent", default=None)
    parser.add_argument("--file", action="append", default=[], metavar="PATH",
                        help="file attached with -f before the message (repeatable)")
    parser.add_argument("--auto", action="store_true",
                        help="auto-approve permissions that OpenCode does not explicitly deny")
    parser.add_argument("--max-resumes", type=int, default=1, help="bounded continuation attempts (default 1)")
    parser.add_argument("--timeout", type=float, default=900.0, help="total seconds including internal resumes")
    parser.add_argument("--json", action="store_true", help="accepted for scripting symmetry")
    args = parser.parse_args(argv)

    try:
        project = Path(args.project).expanduser().resolve()
        if not project.is_dir():
            raise core.VerificationError(f"project directory does not exist: {project}")
        task = core.task_slug(args.task)
        command = opencode_command(args.opencode, args.opencode_arg)
        # A Windows shim launched from WSL only reaches Windows drive paths.
        cross = is_wsl() and Path(command[0]).suffix.lower() in WINDOWS_SHIM_SUFFIXES
        to_windows = to_windows_path if cross else str
        dir_arg = to_windows(project)
        files = [to_windows(Path(item).expanduser().resolve()) for item in args.file]
    except (core.VerificationError, OSError, ValueError) as error:
        print(json.dumps({"ok": False, "status": "invalid_input", "error": str(error)}, indent=2))
        return EXIT_USAGE
    if args.max_resumes < 0 or not math.isfinite(args.timeout) or args.timeout <= 0:
        print(json.dumps({"ok": False, "status": "invalid_input", "error": "max-resumes must be nonnegative and timeout must be finite and positive"}, indent=2))
        return EXIT_USAGE

    env = child_env()
    if supports_dir_flag(command, env):
        base_args, message_index = build_run_args(
            args.message, dir_arg=dir_arg, agent=args.agent, model=args.model, auto=args.auto, files=files,
        )
        cwd = None
    else:
        base_args, message_index = build_run_args(
            args.message, agent=args.agent, model=args.model, auto=args.auto, files=files,
        )
        cwd = str(project)
    trace_run = "r-" + uuid.uuid4().hex
    os.environ["SHIPWRIGHT_TRACE_RUN_ID"] = trace_run
    env["SHIPWRIGHT_TRACE_RUN_ID"] = trace_run
    if args.mode == "edit":
        try:
            if not core.state_path(project, task).is_file():
                core.prepare(project, task)
        except (core.VerificationError, OSError) as error:
            print(json.dumps({"ok": False, "status": "prepare_failed", "error": str(error)}))
            return EXIT_BLOCKED
        base_args[message_index] += "\n\n" + verification_message([], project, task)
    folders = log_folder(project, task, args.mode)
    trace(project, "run.start", run_id=trace_run, metadata={"budget_remaining": args.timeout, "coverage": "host_events_only"})

    if args.mode == "review":
        summary, code = run_review(project, task, command, base_args, env, args.timeout, folders, cwd=cwd)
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
            cwd=cwd,
            message_index=message_index,
        )
    trace(project, "run.end", run_id=trace_run, session_id=summary.get("session_id"),
          status=summary["status"], metadata={"exit_code": code, "outcome": summary["status"]})
    summary["trace_run_id"] = trace_run
    print(json.dumps(summary, indent=2, sort_keys=True, ensure_ascii=False))
    return code


if __name__ == "__main__":
    sys.exit(main())
