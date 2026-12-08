"""Orca split-pane orchestration: a Lead tab plus split Worker panes over OpenCode JSONL logs.

``layout`` opens the tabs through the Orca CLI and ``watch`` renders one pane. Everything
printed or echoed is sanitized first: bearer tokens, ``sk-`` keys, ``apiKey``/``token``/
``secret``/``password`` values and every ``http(s)://`` URL become ``[REDACTED]``.
"""

import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
from pathlib import Path


SCRIPT = Path(__file__).resolve()
PYTHON = "python3"
LEAD_TITLE = "Lead (Neon)"
WORKERS_TITLE = "Workers (glm-5.4)"
MAX_WORKERS_PER_TAB = 4
REDUCED = "[REDACTED]"
CLEAR = "\x1b[2J\x1b[H"
HANDLE = re.compile(r"term_[A-Za-z0-9_-]+")
SLUG = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)")
WINDOWS_GITDIR = re.compile(r"(?im)^gitdir:\s*[a-z]:[/\\]")
GIT_EXE_FALLBACK = "/mnt/c/Program Files/Git/cmd/git.exe"
KEYS = r"api[_-]?key|access[_-]?key|secret|password|passwd|token"
KEY = r"[A-Za-z0-9_]*(?:" + KEYS + r")"
KV = r"(?<![A-Za-z0-9])(" + KEY + r"(?![A-Za-z0-9])\\?[\"']?\s*[:=]\s*"
AUTH = r"(?<![A-Za-z0-9])(authorization\\?[\"']?\s*[:=]\s*"
FLAG = r"(--[A-Za-z0-9_-]*(?:" + KEYS + r")(?![A-Za-z0-9-])\s+"
DQUOTE = r"(?:\\.|[^\"\\\r\n])*"
SQUOTE = r"(?:\\.|[^'\\\r\n])*"
ESCAPED_QUOTE = r'\\"'
ESCAPED = DQUOTE + ESCAPED_QUOTE + DQUOTE
OUTER = r'(?:\\\\\\"|\\[^"\r\n]|[^"\\\r\n])*' + r'(?:(?=\\")|(?=[\r\n]|$))'
UNESCAPED = r'(?!\\")'
REDACTIONS = (
    (re.compile(r"\b(Bearer)\s+[A-Za-z0-9._~+/=-]{3,}", re.I), r"\1 " + REDUCED),
    (re.compile(AUTH + ESCAPED_QUOTE + ")" + OUTER, re.I), r"\1" + REDUCED),
    (re.compile(AUTH + r"\")" + DQUOTE, re.I), r"\1" + REDUCED),
    (re.compile(AUTH + r"')" + SQUOTE, re.I), r"\1" + REDUCED),
    (re.compile(AUTH + ")" + UNESCAPED + r"[^\"'\s][^\"'\r\n]*", re.I), r"\1" + REDUCED),
    (re.compile(r"https?://[^\s\"'<>)\]}]+", re.I), REDUCED),
    (re.compile(r"(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{4,}"), REDUCED),
    (re.compile(KV + r"\")" + ESCAPED, re.I), r"\1" + REDUCED),
    (re.compile(KV + ESCAPED_QUOTE + ")" + OUTER, re.I), r"\1" + REDUCED),
    (re.compile(KV + r"\")" + DQUOTE, re.I), r"\1" + REDUCED),
    (re.compile(KV + r"')" + SQUOTE, re.I), r"\1" + REDUCED),
    (re.compile(KV + ")" + UNESCAPED + r"(\[[^\]]*\]|[^\"'\s,;}\]]+)", re.I), r"\1" + REDUCED),
    (re.compile(FLAG + ESCAPED_QUOTE + ")" + OUTER, re.I), r"\1" + REDUCED),
    (re.compile(FLAG + r"\")" + DQUOTE, re.I), r"\1" + REDUCED),
    (re.compile(FLAG + r"')" + SQUOTE, re.I), r"\1" + REDUCED),
    (re.compile(FLAG + ")" + UNESCAPED + r"[^\"'\s]\S*", re.I), r"\1" + REDUCED),
)


class OrcaFailed(Exception):
    def __init__(self, verb, code, detail=""):
        super().__init__(f"{verb}: {code}")
        self.verb = verb
        self.code = code
        self.detail = detail


def sanitize(text):
    text = str(text)
    for _ in range(3):
        new = text
        for pattern, replacement in REDACTIONS:
            new = pattern.sub(replacement, new)
        if new == text:
            break
        text = new
    return text


def resolve_cli(explicit=None, env=None):
    env = os.environ if env is None else env
    for candidate in (explicit, env.get("ORCA_CLI_COMMAND")):
        if candidate:
            found = shutil.which(candidate)
            if found:
                return found
    for name in ("orca-ide", "orca"):
        found = shutil.which(name)
        if found:
            return found
    return None


def invoke(argv):
    try:
        result = subprocess.run(argv, capture_output=True, encoding="utf-8", errors="replace",
                                timeout=120, check=False)
        return {"exit": result.returncode, "stdout": result.stdout, "stderr": result.stderr}
    except subprocess.TimeoutExpired as error:
        stdout, stderr = (stream.decode("utf-8", "replace") if isinstance(stream, bytes) else stream or ""
                          for stream in (error.stdout, error.stderr))
        return {"exit": None, "stdout": stdout, "stderr": stderr, "transport": "timeout"}
    except OSError as error:
        return {"exit": None, "stdout": "", "stderr": str(error), "transport": "launch-error"}


def response(receipt, verb):
    try:
        parsed = json.loads(receipt.get("stdout") or "")
    except ValueError:
        parsed = {}
    if not isinstance(parsed, dict):
        parsed = {}
    error = parsed.get("error")
    error = error if isinstance(error, dict) else {}
    if receipt.get("exit") != 0 or parsed.get("ok") is False:
        detail = (receipt.get("stderr") or "").strip() or str(error.get("message") or "")
        raise OrcaFailed(verb, error.get("code") or receipt.get("transport") or f"exit_{receipt.get('exit')}", detail)
    return parsed.get("result")


def find_handle(value, depth=0):
    if depth > 8:
        return None
    if isinstance(value, dict):
        own = value.get("handle")
        if isinstance(own, str) and HANDLE.fullmatch(own):
            return own
        value = list(value.values())
    if isinstance(value, list):
        for item in value:
            found = find_handle(item, depth + 1)
            if found:
                return found
        return None
    return value if isinstance(value, str) and HANDLE.fullmatch(value) else None


class Orca:
    def __init__(self, cli, call=None, environment="local", worktree="current", shell="wsl.exe"):
        self.cli = cli
        self.call = invoke if call is None else call
        self.environment = environment
        self.worktree = worktree
        self.shell = shell

    def scope(self):
        return ["--environment", self.environment] if self.environment else []

    def run(self, args):
        return response(self.call([self.cli, *args, *self.scope(), "--json"]), args[1])

    def handle(self, args):
        handle = find_handle(self.run(args))
        if not handle:
            raise OrcaFailed(args[1], "handle_missing", "Orca returned no term_ handle")
        return handle

    def create(self, title, command, focus=False):
        args = ["terminal", "create"]
        if self.worktree:
            args += ["--worktree", self.worktree]
        args += ["--title", title, "--command", command]
        if self.shell:
            args += ["--shell", self.shell]
        if focus:
            args.append("--focus")
        return self.handle(args)

    def split(self, handle, direction, command):
        return self.handle(["terminal", "split", "--terminal", handle,
                            "--direction", direction, "--command", command])

    def set_pane_title(self, handle, title):
        self.run(["terminal", "set-pane-title", "--terminal", handle, "--title", title])


def topology(count):
    """Split steps for workers 2..count inside one tab (at most 2x2 = 4 panes)."""
    if count < 1:
        raise ValueError("at least one worker is required")
    if count > MAX_WORKERS_PER_TAB:
        raise ValueError(f"a single worker tab supports at most {MAX_WORKERS_PER_TAB} panes (2x2)")
    steps = [(0, "horizontal")] if count >= 2 else []
    tails = [0, 1]
    for index in range(2, count):
        column = (index - 2) % 2
        steps.append((tails[column], "vertical"))
        tails[column] = index
    return steps


def chunk_workers(workers, max_per_tab=MAX_WORKERS_PER_TAB):
    """Partition workers into per-tab batches of at most max_per_tab (default 4, 2x2)."""
    if max_per_tab < 1 or max_per_tab > MAX_WORKERS_PER_TAB:
        raise ValueError(f"max_per_tab must be between 1 and {MAX_WORKERS_PER_TAB}")
    return [list(workers[i:i + max_per_tab]) for i in range(0, len(workers), max_per_tab)]


def worker_tab_title(base_title, tab_index, total_tabs):
    """Number worker tabs (#1, #2, ...) whenever more than one worker tab is created."""
    return f"{base_title} #{tab_index}" if total_tabs > 1 else base_title


def is_wsl():
    if os.name == "nt":
        return False
    try:
        return "microsoft" in Path("/proc/version").read_text(encoding="utf-8", errors="replace").lower()
    except OSError:
        return False


def to_wsl_path(text):
    drive = re.match(r"^([A-Za-z]):[/\\](.*)$", text)
    if not drive:
        return text.replace("\\", "/")
    return f"/mnt/{drive[1].lower()}/{drive[2].replace(chr(92), '/')}"


def to_windows_path(text):
    drive = re.match(r"^/mnt/([A-Za-z])(/.*)?$", text)
    if not drive:
        raise ValueError(f"{text} is not a WSL drive path")
    return f"{drive[1].upper()}:{drive[2] or '/'}".replace("/", "\\")


def absolute(text):
    path = Path(text).expanduser()
    return path if path.is_absolute() else path.resolve()


def watch_command(mode, log_dir, name=None, workers=(), repo=None, lead_log=None, shell=""):
    wsl = shell.lower().startswith("wsl")

    def path(text):
        return to_wsl_path(str(text)) if wsl else str(text)

    args = [PYTHON, path(SCRIPT), "watch", "--mode", mode]
    if mode == "lead":
        args += ["--repo", path(absolute(repo)), "--log-dir", path(absolute(log_dir))]
        if lead_log:
            args += ["--lead-log", path(absolute(lead_log))]
        args += ["--workers", ",".join(workers)]
    else:
        args += ["--log-dir", path(absolute(log_dir)), "--name", name]
    return " ".join(shlex.quote(arg) for arg in args)


def layout(orca, repo, log_dir, workers, lead_log=None, lead_title=LEAD_TITLE,
           workers_title=WORKERS_TITLE, max_per_tab=MAX_WORKERS_PER_TAB):
    lead_command = watch_command("lead", log_dir, workers=workers, repo=repo, lead_log=lead_log, shell=orca.shell)
    lead_handle = orca.create(lead_title, lead_command)
    batches = chunk_workers(workers, max_per_tab=max_per_tab)
    total_tabs = len(batches)
    all_workers = []
    worker_tabs = []
    for tab_index, group in enumerate(batches, start=1):
        tab_title = worker_tab_title(workers_title, tab_index, total_tabs)
        first_cmd = watch_command("worker", log_dir, name=group[0], shell=orca.shell)
        handles = [orca.create(tab_title, first_cmd, focus=(tab_index == 1))]
        for index, (source, direction) in enumerate(topology(len(group)), start=1):
            command = watch_command("worker", log_dir, name=group[index], shell=orca.shell)
            handles.append(orca.split(handles[source], direction, command))
        tab_entries = []
        for slug, handle in zip(group, handles):
            orca.set_pane_title(handle, slug)
            entry = {"name": slug, "handle": handle}
            all_workers.append(entry)
            tab_entries.append(entry)
        worker_tabs.append({"index": tab_index, "title": tab_title, "workers": tab_entries})
    return {"ok": True, "lead_handle": lead_handle, "workers": all_workers, "worker_tabs": worker_tabs}


def needs_windows_git(repo):
    pointer = repo / ".git"
    try:
        return pointer.is_file() and bool(WINDOWS_GITDIR.search(pointer.read_text(encoding="utf-8", errors="replace")))
    except OSError:
        return False


def git_target(repo):
    exe, target = "git", str(repo)
    if is_wsl() and needs_windows_git(repo):
        exe = shutil.which("git.exe") or (GIT_EXE_FALLBACK if Path(GIT_EXE_FALLBACK).is_file() else "git")
        if exe != "git":
            target = to_windows_path(str(repo))
    return exe, target


def branch_summary(repo):
    try:
        exe, target = git_target(repo)
        result = subprocess.run([exe, "--no-optional-locks", "-C", target, "branch", "-vv", "--no-color"],
                                stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8",
                                errors="replace", timeout=30, check=False)
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        return [f"(git unavailable: {type(error).__name__})"]
    if result.returncode != 0:
        return [f"(git failed: {(result.stderr or result.stdout).strip()})"]
    return result.stdout.rstrip("\n").splitlines() or ["(no branches)"]


def format_time(value):
    try:
        seconds = float(value)
    except (TypeError, ValueError):
        return "--:--:--"
    try:
        return time.strftime("%H:%M:%S", time.localtime(seconds / 1000 if seconds > 1e11 else seconds))
    except (OSError, OverflowError, ValueError):
        return "--:--:--"


def clip(text, width=400):
    return text if len(text) <= width else text[:width - 1] + "…"


def one_line(text):
    return clip(sanitize(" ".join(str(text).split())))


def tool_summary(part, event):
    state = part.get("state") if isinstance(part.get("state"), dict) else {}
    inputs = state.get("input") if isinstance(state.get("input"), dict) else event.get("input")
    if not isinstance(inputs, dict):
        inputs = {}
    for key in ("command", "filePath", "file_path", "path", "pattern", "query", "description"):
        if isinstance(inputs.get(key), str) and inputs[key].strip():
            return inputs[key]
    title = state.get("title") or part.get("title")
    if isinstance(title, str) and title.strip():
        return title
    return next((item for item in inputs.values() if isinstance(item, str) and item.strip()), "")


def error_message(event):
    errors = event.get("errors")
    for item in errors if isinstance(errors, list) else []:
        data = item.get("data") if isinstance(item, dict) else None
        for candidate in (data.get("message") if isinstance(data, dict) else None,
                          item.get("message") if isinstance(item, dict) else None,
                          item.get("name") if isinstance(item, dict) else None,
                          item if isinstance(item, str) else None):
            if isinstance(candidate, str) and candidate.strip():
                return candidate
    error = event.get("error")
    if isinstance(error, dict) and isinstance(error.get("message"), str) and error["message"].strip():
        return error["message"]
    if isinstance(error, str) and error.strip():
        return error
    message = event.get("message")
    return message if isinstance(message, str) and message.strip() else json.dumps(event, ensure_ascii=False)


def format_event(event):
    kind = event.get("type")
    stamp = format_time(event.get("timestamp"))
    part = event.get("part") if isinstance(event.get("part"), dict) else {}
    if kind == "step_start":
        rows = ["step_start"]
    elif kind == "tool_use":
        tool = part.get("tool") or event.get("tool") or "?"
        state = part.get("state") if isinstance(part.get("state"), dict) else {}
        status = state.get("status") or event.get("status") or ""
        rows = [f"tool_use   {tool}  {one_line(tool_summary(part, event))}" + (f"  [{status}]" if status else "")]
    elif kind == "text":
        text = ANSI.sub("", str(part.get("text") or event.get("text") or "")).strip()
        if not text:
            return []
        first, *rest = text.splitlines()
        rows = [f"text       {one_line(first)}"] + [f"           {one_line(row)}" for row in rest]
    elif kind == "error":
        rows = ["error      " + one_line(error_message(event))]
    elif kind == "step_finish":
        finish = part.get("reason") or part.get("finish") or event.get("finish") or event.get("reason") or "-"
        tokens = part.get("tokens") if isinstance(part.get("tokens"), dict) else (
            event.get("tokens") if isinstance(event.get("tokens"), dict) else {})
        cost = part.get("cost") if part.get("cost") is not None else event.get("cost")
        rows = [f"step_finish finish={finish} in={tokens.get('input', '-')} "
                f"out={tokens.get('output', '-')}" + (f" cost={cost}" if isinstance(cost, (int, float)) else "")]
    else:
        return []
    return [f"{stamp} {row}" for row in rows]


def read_lines(path):
    try:
        return path.read_text(encoding="utf-8-sig", errors="replace").splitlines()
    except OSError:
        return []


def read_events(path):
    events = []
    for line in read_lines(path):
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if isinstance(event, dict):
            events.append(event)
    return events


def size_text(size):
    if size < 1024:
        return f"{size:.0f} B"
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} KB"
    return f"{size / 1024 / 1024:.1f} MB"


def worker_logs(log_dir, name):
    if not log_dir.is_dir():
        return []
    logs = []
    for path in sorted(log_dir.glob(f"{name}*.jsonl")):
        try:
            size = path.stat().st_size
        except OSError:
            continue
        logs.append((path, size, read_events(path)))
    return logs


def worker_snapshot(log_dir, name, limit):
    lines = [f"== worker {name or '*'} =="]
    logs = worker_logs(log_dir, name)
    if not logs:
        return lines + ["(no log yet)"]
    for path, size, events in logs:
        lines.append(f"-- {path.name}  {size_text(size)}  {len(events)} events")
        for event in events[-limit:] if limit > 0 else []:
            lines.extend(format_event(event))
    return lines


def lead_snapshot(repo, log_dir, workers, lead_log, tail):
    lines = ["== branches =="]
    lines.extend(branch_summary(repo) if repo else ["(no --repo)"])
    lines.append("== workers ==")
    if not workers:
        lines.append("(no --workers)")
    for name in workers:
        logs = worker_logs(log_dir, name)
        if not logs:
            lines.append(f"{name}  (no log yet)")
        for path, size, events in logs:
            rows = [row for event in reversed(events) for row in format_event(event)]
            lines.append(f"{name}  {path.name}  {size_text(size)}  {len(events)} events"
                         + (f"  last: {rows[0]}" if rows else ""))
    if lead_log is not None:
        lines.append(f"== lead log {lead_log.name} (tail {tail}) ==")
        tail_lines = read_lines(lead_log)[-tail:] if tail > 0 else []
        lines.extend(tail_lines or ["(empty)"])
    return lines


def emit(text):
    sys.stdout.write(sanitize(text) + "\n")
    sys.stdout.flush()


def run_layout(options):
    try:
        workers = list(options.worker)
        for slug in workers:
            if not SLUG.fullmatch(slug):
                raise ValueError(f"Invalid worker slug: {slug!r}")
        if len(set(workers)) != len(workers):
            raise ValueError("Worker slugs must be unique")
        cli = resolve_cli(options.orca_cli)
        if not cli:
            output = {"ok": False, "reason": "orca_cli_unavailable"}
        else:
            orca = Orca(cli, environment=options.environment, worktree=options.worktree, shell=options.shell)
            output = layout(orca, absolute(options.repo), absolute(options.log_dir), workers,
                            absolute(options.lead_log) if options.lead_log else None,
                            options.lead_title, options.workers_title)
    except OrcaFailed as error:
        output = {"ok": False, "reason": "orca_command_failed", "command": error.verb,
                  "code": sanitize(error.code), "detail": sanitize(error.detail)[:500]}
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as error:
        output = {"ok": False, "reason": "layout_failed", "detail": sanitize(str(error))[:500]}
    print(json.dumps(output, ensure_ascii=True, indent=2))
    return 0 if output.get("ok") else 1


def run_watch(options):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")
    log_dir = Path(options.log_dir)
    workers = [item.strip() for item in (options.workers or "").split(",") if item.strip()]
    repo = Path(options.repo) if options.repo else None
    lead_log = Path(options.lead_log) if options.lead_log else None
    try:
        while True:
            if options.mode == "worker":
                lines = worker_snapshot(log_dir, options.name or "", options.limit)
            else:
                lines = lead_snapshot(repo, log_dir, workers, lead_log, options.tail)
            emit(("" if options.once else CLEAR) + "\n".join(lines))
            if options.once:
                return 0
            time.sleep(options.interval)
    except KeyboardInterrupt:
        return 0


def build_parser():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    layout_parser = commands.add_parser("layout", help="open a Lead tab and a split Worker tab in Orca")
    layout_parser.add_argument("--repo", required=True)
    layout_parser.add_argument("--log-dir", required=True)
    layout_parser.add_argument("--worker", action="append", required=True, help="worker slug; repeat per worker")
    layout_parser.add_argument("--lead-title", default=LEAD_TITLE)
    layout_parser.add_argument("--workers-title", default=WORKERS_TITLE)
    layout_parser.add_argument("--lead-log")
    layout_parser.add_argument("--shell", default="wsl.exe", help="pane shell; wsl.exe rewrites C:\\ paths to /mnt/c/")
    layout_parser.add_argument("--orca-cli")
    layout_parser.add_argument("--environment", default="local")
    layout_parser.add_argument("--worktree", default="current")
    watch = commands.add_parser("watch", help="render one Lead or Worker pane")
    watch.add_argument("--mode", choices=("lead", "worker"), required=True)
    watch.add_argument("--log-dir", required=True)
    watch.add_argument("--name", help="worker slug; matches <log-dir>/<name>*.jsonl")
    watch.add_argument("--workers", help="comma-separated worker slugs for the Lead summary")
    watch.add_argument("--repo")
    watch.add_argument("--lead-log")
    watch.add_argument("--once", action="store_true", help="render one snapshot and exit")
    watch.add_argument("--interval", type=float, default=2.0, help="seconds between refreshes")
    watch.add_argument("--limit", type=int, default=40, help="worker events shown per log file")
    watch.add_argument("--tail", type=int, default=20, help="lead log lines shown")
    return parser


def main(argv=None):
    options = build_parser().parse_args(argv)
    return run_layout(options) if options.command == "layout" else run_watch(options)


if __name__ == "__main__":
    raise SystemExit(main())
