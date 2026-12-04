#!/usr/bin/env python3
"""Thin host adapter for the canonical verification_state.py implementation.

Supported documented events:
  Claude:       UserPromptSubmit (H1), PostToolUse (H2), Stop (H4 continuation)
  Codex:        UserPromptSubmit (H1), PostToolUse (H2), Stop (H4 observation)
  Cursor:       beforeSubmitPrompt (H1), postToolUse (H2), stop (H4 continuation)

The adapter only translates host JSON and renders the host's documented
response. All rules, snapshots, evidence, and validation live in
scripts/verification_state.py. A host failure is logged under
.shipwright/state/adapter.log.
"""

from __future__ import annotations

import importlib.util
import hashlib
import json
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CORE_CANDIDATES = [
    Path(value).expanduser().resolve()
    for value in (
        os.environ.get("SHIPWRIGHT_VERIFY"),
        HERE / ".." / ".." / "scripts" / "verification_state.py",
        HERE / "verification_state.py",
    )
    if value
]
CORE_PATH = next((path for path in CORE_CANDIDATES if path.is_file()), CORE_CANDIDATES[0])
CHECK_HINT = re.compile(
    r"\b(pytest|unittest|vitest|jest|mocha|playwright|cypress|cargo\s+test|go\s+test|"
    r"npm\s+(?:run\s+)?test|pnpm\s+(?:run\s+)?test|yarn\s+test|tox|nox|mvn|gradle|"
    r"ruff|eslint|tsc|typecheck|lint|verification_state\.py)\b",
    re.I,
)
MAX_REASONS = 12


READ_COMMAND = re.compile(r"^\s*(?:Get-Content|Select-String|rg|cat|head|tail)\b", re.I)


def load_core():
    spec = importlib.util.spec_from_file_location("shipwright_verification_state", CORE_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load core at {CORE_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read_event() -> dict:
    raw = sys.stdin.buffer.read() if hasattr(sys.stdin, "buffer") else sys.stdin.read()
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8-sig", errors="replace")
    try:
        event = json.loads(raw.lstrip("\ufeff") or "{}")
    except ValueError:
        return {}
    return event if isinstance(event, dict) else {}


def project_of(event: dict) -> Path | None:
    value = os.environ.get("SHIPWRIGHT_PROJECT")
    if not value:
        candidate = event.get("cwd")
        if not isinstance(candidate, str) or not candidate:
            roots = event.get("workspace_roots")
            if isinstance(roots, list) and roots and isinstance(roots[0], str):
                candidate = roots[0]
        value = candidate if isinstance(candidate, str) and candidate else None
    if not value:
        return None
    path = Path(value).expanduser().resolve()
    return path if path.is_dir() else None


def task_of(event: dict) -> str | None:
    for key in ("session_id", "conversation_id", "thread_id", "turn_id"):
        value = event.get(key)
        if isinstance(value, str) and value.strip():
            return re.sub(r"[^A-Za-z0-9._-]+", "-", value.strip())[:120]
    return None


def log_error(project: Path | None, message: str) -> None:
    if project is None:
        return
    try:
        folder = project / ".shipwright" / "state"
        folder.mkdir(parents=True, exist_ok=True)
        with (folder / "adapter.log").open("a", encoding="utf-8") as handle:
            handle.write(message.rstrip() + "\n")
    except OSError:
        pass


def mode_of(event: dict) -> str | None:
    explicit = os.environ.get("SHIPWRIGHT_MODE")
    if explicit in ("edit", "review", "verify"):
        return explicit
    agent = " ".join(
        str(event.get(key) or "") for key in ("agent", "agent_type", "subagent_type")
    ).lower()
    if "review" in agent:
        return "review"
    composer = str(event.get("composer_mode") or "").lower()
    if composer == "ask":
        return "review"
    return None


def prompt_ref(event: dict) -> str | None:
    for key in ("prompt_id", "message_id", "user_message_id", "turn_id"):
        value = event.get(key)
        if isinstance(value, str) and value.strip():
            return "prompt-" + hashlib.sha256(value.encode()).hexdigest()[:24]
    # Both interpreter fallbacks can receive the same host event. Transcript
    # metadata distinguishes otherwise identical later user messages.
    prompt = event.get("prompt")
    if isinstance(prompt, str):
        material = {"session": task_of(event), "prompt": prompt}
        transcript = event.get("transcript_path")
        if isinstance(transcript, str):
            try:
                stat = Path(transcript).stat()
                material["transcript"] = [stat.st_mtime_ns, stat.st_size]
            except OSError:
                pass
        return "prompt-" + hashlib.sha256(json.dumps(material, sort_keys=True).encode()).hexdigest()[:24]
    return None


def source_origin(event: dict) -> str:
    prompt = event.get("prompt", "")
    return "hook" if event.get("stop_hook_active") or (
        isinstance(prompt, str) and prompt.lstrip().startswith("<hook_prompt")
    ) else "user"


def scope_contract(project: Path, session: str, current: dict) -> str:
    turn = current["id"]
    source = current["source_prompt_id"]
    command = f'python "{CORE_PATH}" --project "{project}"'
    return "\n".join([
        "Shipwright verification contract: classify this user request before editing or verifying.",
        f"Session: {session}; current turn: {turn}; user source reference: {source}.",
        "Choose answer, plan, review, edit, or verify; the user need not type commands or IDs.",
        f'{command} turn --session "{session}" --turn "{turn}" --purpose <purpose> [--work-item <id>] [--path <allowed-plan-path>]',
        "Read-only questions and plans do not reopen earlier work. For explicit user closure or pause, persist the change using the current user source:",
        f'If an existing item is not associated with this session, reference it first without preparing an edit: {command} turn --session "{session}" --turn "{turn}" --purpose answer --work-item <id>',
        f'{command} close --task <id> --outcome user_resolved --source "{source}" --reason "user ended this work item"',
        f'{command} suspend --task <id> --source "{source}" --reason "user paused this work item"',
        f'{command} resume --task <id> --session "{session}" --source "{source}"',
        f'{command} status --session "{session}"',
        "For edit/verify, inspect trusted rules, the diff, existing assets, native checks and reliability triggers. Submit semantic check JSON with argv, assertions, inputs, verifiers and min_tests as needed; argv tokens run without shell quoting.",
        f'{command} check --task <id> --spec -',
        f'This defines and executes once. Rerun only when needed: {command} check --task <id> --id <check-id>',
        "Host observations do not satisfy canonical execution. Zero tests, startup and health responses are not behavioral proof. An explicit min_tests blocks insufficient or unknown counts.",
        'After the last change and check, review every maintenance class and new asset needs. Supply the current view_ref, reviewed_all_assets, basis, new_assets and required status/note decisions. The validator derives evidence paths and runtime upkeep.',
        f'{command} complete --session "{session}" --task <id> --review -',
        "complete performs task and session validation once without running checks. A successful result needs no repeated status or final gate.",
        f'When no review is needed: {command} complete --session "{session}" before the final reply. reply_allowed and verification_passed are independent. See hooks/verification/lifecycle.md for asset classes and examples.',
    ])


def known_write(event: dict, command: str) -> bool:
    name = str(event.get("tool_name") or event.get("tool") or "").lower().replace("_", "")
    if name in ("write", "edit", "multiedit", "applypatch", "filewrite", "fileedit"):
        return True
    return bool(re.match(
        r"^\s*(?:(?:rm|mv|cp|mkdir|touch|remove-item|move-item|copy-item|set-content|add-content|out-file)\b|"
        r"git\s+(?:add|commit|checkout|switch|restore|reset|clean)\b)", command, re.I,
    ))


def own_operation(command: str) -> str | None:
    match = re.search(
        r"verification_state\.py[\"']?\s+(?:--project\s+(?:\"[^\"]*\"|'[^']*'|\S+)\s+)?([a-z-]+)\b",
        command, re.I,
    )
    return match.group(1).lower() if match else None


def trace(core, project: Path, event: str, **fields) -> None:
    try:
        if fields.get("session_id") and not fields.get("turn_id"):
            session_file = core.session_path(project, fields["session_id"])
            if session_file.is_file():
                fields["turn_id"] = core.read_json(session_file).get("current_turn", {}).get("id")
        core.trace_event(project, event, **fields)
    except Exception:
        pass


def read_references(project: Path, event: dict) -> list[dict]:
    if os.environ.get("SHIPWRIGHT_TRACE", "1").lower() in ("0", "false", "off"):
        return []
    if str(event.get("tool_name") or event.get("tool") or "").lower() != "read":
        return []
    args = _json_payload(event.get("tool_input")) or {}
    target = args.get("file_path") or args.get("filePath") or args.get("path")
    if not isinstance(target, str) or not target:
        return []
    reference = {"kind": "file", "tool_call_id": event_id_of(event)}
    try:
        file = (project / target).resolve(strict=True)
        for label, root in (("project", project), ("plugin", CORE_PATH.parent.parent)):
            if not file.is_relative_to(root.resolve()):
                continue
            if not file.is_file():
                break
            size = file.stat().st_size
            known = {**reference, "ref": f"{label}:{file.relative_to(root.resolve()).as_posix()}", "bytes": size}
            if size <= 1048576:
                known["digest"] = hashlib.sha256(file.read_bytes()).hexdigest()
            else:
                known["source_version"] = "digest_unknown_size_limit"
            return [known]
        return [{**reference, "ref": "outside_approved_roots", "source_version": "unknown"}]
    except OSError:
        return [{**reference, "ref": "unavailable", "source_version": "unknown"}]


def deny_tool(host: str | None, reason: str) -> None:
    if host == "cursor":
        emit({"permission": "deny", "user_message": reason, "agent_message": reason})
    else:
        emit({"hookSpecificOutput": {"hookEventName": "PreToolUse",
              "permissionDecision": "deny", "permissionDecisionReason": reason}})


def agent_context(event: str, message: str) -> None:
    emit({"hookSpecificOutput": {"hookEventName": event, "additionalContext": message}})


def command_of(event: dict) -> str:
    tool_input = event.get("tool_input")
    if isinstance(tool_input, str):
        try:
            tool_input = json.loads(tool_input)
        except ValueError:
            tool_input = {"command": tool_input}
    if isinstance(tool_input, dict):
        for key in ("command", "cmd", "input"):
            value = tool_input.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    for key in ("command", "cmd"):
        value = event.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def _json_payload(value) -> dict | None:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except ValueError:
            return None
        return parsed if isinstance(parsed, dict) else None
    return None


def result_of(event: dict) -> tuple[int | None, str, bool]:
    exit_code: int | None = None
    exit_trusted = False
    texts: list[str] = []
    candidates = [
        event.get("tool_response"),
        event.get("tool_output"),
        event.get("output"),
        event.get("result"),
        event.get("response"),
    ]
    for candidate in candidates:
        payload = _json_payload(candidate)
        if payload is not None:
            for key in ("exit_code", "exitCode", "code"):
                value = payload.get(key)
                if isinstance(value, (int, float)) and not isinstance(value, bool):
                    exit_code = int(value)
                    exit_trusted = True
                    break
            metadata = payload.get("metadata")
            if exit_code is None and isinstance(metadata, dict):
                for key in ("exit", "exit_code", "exitCode"):
                    value = metadata.get(key)
                    if isinstance(value, (int, float)) and not isinstance(value, bool):
                        exit_code = int(value)
                        exit_trusted = True
                        break
            for key in ("stdout", "stderr", "output", "text", "content"):
                value = payload.get(key)
                if isinstance(value, str):
                    texts.append(value)
                elif isinstance(value, list):
                    texts.extend(part.get("text", "") for part in value if isinstance(part, dict) and isinstance(part.get("text"), str))
        elif isinstance(candidate, str):
            texts.append(candidate)
    if exit_code is None:
        for key in ("exit_code", "exitCode"):
            value = event.get(key)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                exit_code = int(value)
                exit_trusted = True
                break
    combined = "\n".join(part for part in texts if part)
    if exit_code is None:
        match = re.search(r"exited with code\s+(-?\d+)", combined, re.I)
        if match:
            exit_code = int(match.group(1))
            exit_trusted = False
    return exit_code, combined, exit_trusted


def event_id_of(event: dict) -> str:
    for key in ("tool_use_id", "tool_call_id", "call_id", "callID"):
        value = event.get(key)
        if isinstance(value, str) and value:
            return value
    return ""


def continuation_message(project: Path, tasks: list[str], reasons: list[str], session: str) -> str:
    shown = reasons[:MAX_REASONS]
    more = len(reasons) - len(shown)
    lines = [
        "Shipwright completion is blocked because required verification upkeep is incomplete.",
        "Do not report success yet. Resolve these validator findings:",
    ]
    lines.extend(f"- {reason}" for reason in shown)
    if more > 0:
        lines.append(f"- ... {more} more")
    command = f'python "{CORE_PATH}" --project "{project}"'
    for task in tasks:
        lines.extend([
            f'{command} status --task "{task}"',
            f'For a new check use {command} check --task "{task}" --spec -; rerun only when needed with --id <check-id>.',
            f'After reviewing all assets and new asset needs: {command} complete --session "{session}" --task "{task}" --review -',
        ])
    if tasks:
        lines.append("Use the current maintenance.view_ref and semantic review fields reviewed_all_assets, basis, new_assets and decisions. Changed/unknown assets need status/note decisions. Evidence paths and runtime upkeep are derived. See hooks/verification/lifecycle.md.")
    else:
        lines.append("Resolve the current scope findings before ending this read-only or plan turn.")
    lines.extend([
        f'{command} status --session "{session}"',
        f'{command} complete --session "{session}" when no task review is needed. A successful complete already performed the session gate.',
    ])
    return "\n".join(lines)


def emit(payload: dict | None) -> None:
    if payload is not None:
        sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")


def run() -> int:
    host = None
    args = sys.argv[1:]
    if "--host" in args:
        host = args[args.index("--host") + 1]
    event = read_event()
    event_name = str(event.get("hook_event_name") or event.get("hookEventName") or "").lower()
    project = project_of(event)
    if project is None:
        emit({"continue": True} if host == "cursor" and event_name == "beforesubmitprompt" else ({} if host == "cursor" else None))
        return 0
    task = task_of(event)
    try:
        core = load_core()
        if event_name == "sessionstart":
            if host == "cursor":
                emit({"continue": True})
            elif task:
                summary = core.session_context(project, task)
                current = summary.get("current_turn") or {}
                summary = {"session": task, "state": summary.get("state"),
                    "current_turn": {key: current.get(key) for key in ("id", "purpose", "work_item_ids")},
                    "work_items": {key: {"lifecycle": item.get("lifecycle"), "completion": item.get("completion")}
                                   for key, item in summary.get("work_items", {}).items()}}
                emit({"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext":
                    "Shipwright session scope (historical items are not automatically resumed): "
                    + json.dumps(summary, ensure_ascii=False)}})
            return 0
        if event_name in ("userpromptsubmit", "beforesubmitprompt"):
            if not task:
                emit({"continue": True} if host == "cursor" else None)
                return 0
            reference = prompt_ref(event)
            result = core.start_turn(project, task, turn=reference, source_id=reference, origin=source_origin(event))
            current = core.session_context(project, task)["current_turn"]
            mode = mode_of(event)
            if mode:
                work = os.environ.get("SHIPWRIGHT_TASK") or task
                core.register_turn(project, task, current["id"], mode, [] if mode == "review" else [work])
            trace(core, project, "context.prepared", session_id=task, turn_id=current["id"],
                  metadata={"coverage": "host_context_only"})
            if host == "cursor":
                emit({"continue": True, "additional_context": scope_contract(project, task, current)})
            else:
                contract = scope_contract(project, task, current)
                if host == "codex":
                    contract += ("\nRun complete before sending your final reply. Inspect and resolve actionable findings yourself "
                                 "during this turn. Report any remaining blocker and the verification outcome accurately. "
                                 "Ask the user only for a decision or access you actually need. Codex Stop records its "
                                 "result without asking you to continue.")
                agent_context("UserPromptSubmit", contract)
            return 0
        if event_name in ("pretooluse", "beforeshellexecution"):
            command = command_of(event)
            operation = own_operation(command)
            canonical_run = operation in ("check", "run")
            completion_write = operation == "complete" and bool(re.search(r"(?:^|\s)--(?:task|review)(?:\s|=)", command))
            write = known_write(event, command)
            trace(core, project, "tool.started", session_id=task, tool_call_id=event_id_of(event),
                  tool=str(event.get("tool_name") or event.get("tool") or ""),
                  input_refs=read_references(project, event),
                  metadata={"command_digest": hashlib.sha256(command.encode()).hexdigest()})
            if not task or not (write or canonical_run or completion_write):
                return 0
            session = core.session_context(project, task)
            current = session.get("current_turn") or {}
            purposes = ("edit", "verify", "plan") if write and not (canonical_run or completion_write) else ("edit", "verify")
            if current.get("registration") != "registered" or current.get("purpose") not in purposes:
                reason = "scope_registration_required: register this current turn and its work item before writing; prior-session bindings are not reused."
                if host == "codex":
                    agent_context("PreToolUse", "Shipwright scope advisory. " + reason)
                else:
                    deny_tool(host, reason)
            return 0
        if event_name in ("posttooluse", "aftershellexecution"):
            if not task:
                return 0
            command = command_of(event)
            exit_code, output, exit_trusted = result_of(event)
            trace(core, project, "tool.finished", session_id=task, tool_call_id=event_id_of(event),
                  tool=str(event.get("tool_name") or event.get("tool") or ""), metadata={"exit_code": exit_code})
            operation = own_operation(command)
            codex_failure = host == "codex" and exit_code not in (0, None)
            codex_status_missing = host == "codex" and exit_code is None
            missing_status_message = ("Codex did not report an exit status to the Shipwright hook. Inspect the original "
                                      "tool result and do not infer successful verification from this observation.")
            if host == "codex" and operation in ("check", "run", "complete"):
                if codex_failure:
                    agent_context("PostToolUse", f"Shipwright {operation} reported a failure. Inspect the original tool output, "
                                  "resolve actionable findings, and verify again before claiming success.")
                elif codex_status_missing:
                    agent_context("PostToolUse", missing_status_message)
            if (not command or operation or not CHECK_HINT.search(command)
                    or (READ_COMMAND.match(command) and not known_write(event, command))):
                return 0
            session = core.session_context(project, task)
            current = session.get("current_turn") or {}
            if session.get("state") != "none":
                bindings = current.get("work_item_ids", [])
                observed_task = bindings[0] if current.get("purpose") in ("edit", "verify") and len(bindings) == 1 else None
            else:
                observed_task = task if core.state_path(project, task).is_file() else None
            if observed_task:
                core.observe(
                    project,
                    observed_task,
                    {
                        "command": command,
                        "exit_code": exit_code,
                        "exit_trusted": exit_trusted,
                        "output": output[-200000:],
                        "cwd": event.get("cwd") or str(project),
                        "event_id": event_id_of(event),
                        "session_id": task,
                        "turn_id": current.get("id"),
                    },
                )
            if codex_failure:
                agent_context("PostToolUse", "A verification command reported a failure. Inspect the original tool output "
                              "and address it within the current scope. A host observation does not satisfy canonical verification.")
            elif codex_status_missing:
                agent_context("PostToolUse", missing_status_message)
            return 0
        if event_name in ("stop",):
            if not task:
                emit({} if host == "cursor" else None)
                return 0
            session = core.session_context(project, task)
            work = []
            if session.get("state") != "none":
                result = core.stop_session(project, task)
                allowed = result.get("reply_allowed", False)
                if host != "codex":
                    work = [item for item, outcome in result.get("work_items", {}).items()
                            if not outcome.get("ok")
                            and core.load_state(project, item).get("lifecycle", {}).get("status") == "active"]
            elif core.state_path(project, task).is_file():
                work = [task]
                result = core.finish(project, task)
                allowed = result["ok"]
            else:
                allowed = True
                result = {}
            if host == "codex":
                reasons = result.get("reasons", [])
                warnings = result.get("warnings", [])
                if not allowed or warnings:
                    findings = json.dumps({"reasons": reasons, "warnings": warnings}, ensure_ascii=False)
                    log_error(project, f"Codex Stop session {task}: {findings}")
                return 0
            if allowed:
                emit({} if host == "cursor" else None)
                return 0
            reasons = result.get("reasons", [])
            if host == "cursor":
                loop_count = event.get("loop_count")
                try:
                    attempts = int(loop_count)
                except (TypeError, ValueError):
                    attempts = 0
                if attempts < 3:
                    emit({"followup_message": continuation_message(project, work, reasons, task)})
                else:
                    emit({})
                return 0
            if bool(event.get("stop_hook_active")):
                emit(None)
                return 0
            emit({"decision": "block", "reason": continuation_message(project, work, reasons, task)})
            return 0
        if host == "cursor" and event_name in ("sessionstart", "sessionend"):
            emit({"continue": True})
            return 0
        emit({} if host == "cursor" else None)
        return 0
    except Exception as error:  # noqa: BLE001 - keep the host contract valid
        log_error(project, f"{event_name or 'unknown'}: {type(error).__name__}: {error}")
        if host == "codex":
            context_event = {"userpromptsubmit": "UserPromptSubmit", "pretooluse": "PreToolUse",
                             "posttooluse": "PostToolUse"}.get(event_name)
            if context_event:
                agent_context(context_event, "Shipwright could not process this verification event. Check "
                              ".shipwright/state/adapter.log and use the verification CLI to recover before claiming verification.")
        elif event_name == "stop" and host != "cursor":
            if bool(event.get("stop_hook_active")):
                emit(None)
            else:
                emit({"decision": "block", "reason": f"Shipwright validator error: {type(error).__name__}: {error}"})
        elif event_name == "stop" and host == "cursor":
            emit({"followup_message": f"Shipwright validator error: {type(error).__name__}: {error}"})
        elif host == "cursor" and event_name == "beforesubmitprompt":
            emit({"continue": True})
        elif host == "cursor":
            emit({})
        else:
            emit(None)
        return 0


if __name__ == "__main__":
    sys.exit(run())
