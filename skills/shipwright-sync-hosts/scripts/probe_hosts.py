#!/usr/bin/env python3
"""Emit one JSON snapshot of the OpenCode, Codex and Claude Code hosts.

Read-only: the probe runs only `--version`, `--help` and model catalog
commands, then reads the structural fields of the OpenCode config. It never
opens credential files and never copies raw command output, local paths,
URLs, tokens or unknown config fields into the snapshot.

Bounded: every subprocess has a timeout and reads no stdin. Quick calls are
capped by --timeout, catalog calls by --budget, and the three hosts run in
parallel, so the whole probe stays inside --budget (default 8 s).

Usage: python probe_hosts.py [--timeout 2.5] [--budget 8] [--opencode-config PATH ...]
"""

from __future__ import annotations

import argparse
import glob
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import NamedTuple

SCHEMA_VERSION = 1
HOSTS = ("opencode", "codex", "claude")
MAX_ITEMS = 64
MAX_LEVELS = 8
MAX_TEXT = 120
PIPE_DRAIN_SECONDS = 0.25

ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
URL = re.compile(r"\S+://\S*")
NAME = re.compile(r"^[a-z][a-z0-9-]*$")
MODEL_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$")
LEVEL = re.compile(r"^[a-z][a-z0-9_-]{0,23}$")
KNOWN_LEVELS = frozenset(("none", "minimal", "low", "medium", "high", "xhigh", "ultra", "max"))
FLAG = re.compile(r"(?<![\w-])(--[a-z][A-Za-z0-9-]*)")
CONTROL = re.compile(r"[\s\x00-\x1f\x7f]")
WINDOWS_USERS_TO_SKIP = frozenset(("public", "default", "default user", "all users"))

WINDOWS_FALLBACKS = {
    "opencode": ("AppData/Roaming/npm/opencode.cmd",),
    "codex": ("AppData/Local/Programs/OpenAI/Codex/bin/codex.exe", "AppData/Roaming/npm/codex.cmd"),
    "claude": (".local/bin/claude.exe", "AppData/Roaming/npm/claude.cmd"),
}
CATALOG_SOURCE = {
    "opencode": "opencode models",
    "codex": "codex debug models",
    "claude": "interactive-or-sdk",
}
CALLS = {
    "opencode": (
        ("--version", ("--version",), "quick"),
        ("--help", ("--help",), "quick"),
        ("run --help", ("run", "--help"), "quick"),
        ("models", ("models",), "catalog"),
    ),
    "codex": (
        ("--version", ("--version",), "quick"),
        ("--help", ("--help",), "quick"),
        ("debug models", ("debug", "models"), "catalog"),
    ),
    "claude": (
        ("--version", ("--version",), "quick"),
        ("--help", ("--help",), "quick"),
    ),
}
FLAG_SOURCES = {"opencode": ("--help", "run --help"), "codex": ("--help",), "claude": ("--help",)}
CATALOG_CALL = {"opencode": "models", "codex": "debug models"}
WATCHED_FLAGS = {
    "opencode": (
        "--agent", "--auto", "--attach", "--continue", "--dir", "--file", "--fork",
        "--format", "--model", "--port", "--session", "--title", "--variant",
    ),
    "codex": (
        "--ask-for-approval", "--cd", "--config", "--dangerously-bypass-approvals-and-sandbox",
        "--disable", "--enable", "--model", "--profile", "--sandbox", "--strict-config",
    ),
    "claude": (
        "--add-dir", "--agent", "--agents", "--allowed-tools", "--allowedTools",
        "--append-system-prompt", "--background", "--bare", "--bg", "--continue",
        "--dangerously-skip-permissions", "--effort", "--max-budget-usd", "--model",
        "--output-format", "--permission-mode", "--print", "--resume", "--session-id",
        "--settings", "--worktree",
    ),
}
SKILLS_PATHS_EMPTY = {"configured_count": 0, "readable_count": 0, "all_readable": True}


class CommandResult(NamedTuple):
    returncode: int | None
    stdout: str
    stderr: str
    timed_out: bool = False

    @property
    def text(self) -> str:
        return self.stdout + "\n" + self.stderr

    @property
    def status(self) -> str:
        if self.timed_out:
            return "timeout"
        if self.returncode is None:
            return "unavailable"
        return "ok" if self.returncode == 0 else "error"


class HostLocation(NamedTuple):
    command: str
    command_name: str

    @property
    def program(self) -> str:
        return self.command_name.rsplit(".", 1)[0].lower()


def decode(data: bytes | None) -> str:
    return (data or b"").decode("utf-8", "replace")


# --- JSONC and config inspection -------------------------------------------------


def _strip_comments(text: str) -> str:
    out = []
    index = 0
    in_string = False
    while index < len(text):
        char = text[index]
        if in_string:
            out.append(char)
            if char == "\\" and index + 1 < len(text):
                out.append(text[index + 1])
                index += 2
                continue
            if char == '"':
                in_string = False
            index += 1
        elif char == '"':
            in_string = True
            out.append(char)
            index += 1
        elif text.startswith("//", index):
            end = text.find("\n", index)
            index = len(text) if end < 0 else end
        elif text.startswith("/*", index):
            end = text.find("*/", index + 2)
            index = len(text) if end < 0 else end + 2
            out.append(" ")
        else:
            out.append(char)
            index += 1
    return "".join(out)


def _strip_trailing_commas(text: str) -> str:
    out = []
    index = 0
    in_string = False
    while index < len(text):
        char = text[index]
        if in_string:
            out.append(char)
            if char == "\\" and index + 1 < len(text):
                out.append(text[index + 1])
                index += 2
                continue
            if char == '"':
                in_string = False
            index += 1
        elif char == '"':
            in_string = True
            out.append(char)
            index += 1
        elif char == ",":
            ahead = index + 1
            while ahead < len(text) and text[ahead] in " \t\r\n":
                ahead += 1
            if ahead < len(text) and text[ahead] in "}]":
                index += 1
            else:
                out.append(char)
                index += 1
        else:
            out.append(char)
            index += 1
    return "".join(out)


def strip_jsonc(text: str) -> str:
    """Remove // and /* */ comments plus trailing commas without touching strings."""
    return _strip_trailing_commas(_strip_comments(text))


def positive_number(value) -> int | float | None:
    """Return a finite positive int/float; booleans, strings and non-positive values give None."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
        return None
    return int(value) if float(value).is_integer() else float(value)


def _identifier(key) -> bool:
    return isinstance(key, str) and 0 < len(key) <= 80 and "://" not in key and not CONTROL.search(key)


def _readable_dir(value: str) -> bool:
    try:
        path = Path(os.path.expanduser(value))
        return path.is_dir() and os.access(path, os.R_OK)
    except (OSError, ValueError):
        return False


def is_credential_file(name: str) -> bool:
    lowered = name.lower()
    return lowered == "auth.json" or lowered.startswith(".env") or lowered.endswith(".key")


def extract_config_structure(data) -> dict:
    """Project a decoded OpenCode config onto provider/model limits and skills path counts."""
    providers = {}
    missing = []
    source = data.get("provider") if isinstance(data.get("provider"), dict) else data.get("providers")
    if isinstance(source, dict):
        for provider_name, provider in source.items():
            if not _identifier(provider_name) or not isinstance(provider, dict):
                continue
            models_out = {}
            models = provider.get("models")
            if isinstance(models, dict):
                for model_name, model in models.items():
                    if not _identifier(model_name) or not isinstance(model, dict):
                        continue
                    limit = model.get("limit") if isinstance(model.get("limit"), dict) else {}
                    context = positive_number(limit.get("context"))
                    output = positive_number(limit.get("output"))
                    models_out[model_name] = {
                        "has_limit_context": context is not None,
                        "limit_context": context,
                        "has_limit_output": output is not None,
                        "limit_output": output,
                    }
                    if context is None:
                        missing.append(f"{provider_name}/{model_name}")
            providers[provider_name] = {"models": models_out}
    skills = data.get("skills")
    paths = skills.get("paths") if isinstance(skills, dict) else skills
    paths = [item for item in paths if isinstance(item, str) and item.strip()] if isinstance(paths, list) else []
    readable = sum(1 for item in paths if _readable_dir(item))
    return {
        "providers": providers,
        "missing_limit_context_models": sorted(missing),
        "skills_paths": {
            "configured_count": len(paths),
            "readable_count": readable,
            "all_readable": readable == len(paths),
        },
    }


def empty_config(status: str) -> dict:
    return {
        "found": False,
        "status": status,
        "providers": {},
        "missing_limit_context_models": [],
        "skills_paths": dict(SKILLS_PATHS_EMPTY),
    }


def inspect_opencode_config(path) -> dict:
    """Read one OpenCode config file and keep only allowlisted structural fields."""
    path = Path(path)
    if is_credential_file(path.name):
        return empty_config("refused")
    if not path.is_file():
        return empty_config("missing")
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return empty_config("unreadable")
    try:
        data = json.loads(strip_jsonc(text))
    except ValueError:
        return empty_config("invalid")
    if not isinstance(data, dict):
        return empty_config("invalid")
    return {"found": True, "status": "ok", **extract_config_structure(data)}


def inspect_opencode_configs(candidates) -> dict:
    """Use the first readable candidate; otherwise report the first informative failure."""
    results = [inspect_opencode_config(path) for path in candidates]
    for result in results:
        if result["found"]:
            return result
    for result in results:
        if result["status"] != "missing":
            return result
    return results[0] if results else empty_config("missing")


def default_config_paths(home=None, env=None, wsl=None) -> list[str]:
    env = os.environ if env is None else env
    roots = []
    if env.get("XDG_CONFIG_HOME"):
        roots.append(Path(env["XDG_CONFIG_HOME"]) / "opencode")
    roots.append(Path(home or Path.home()) / ".config" / "opencode")
    if is_wsl() if wsl is None else wsl:
        roots.extend(Path(windows_home) / ".config" / "opencode" for windows_home in windows_homes(env))
    roots = list(dict.fromkeys(roots))
    return [str(root / name) for root in roots for name in ("opencode.jsonc", "opencode.json")]


# --- Host discovery --------------------------------------------------------------


def is_wsl() -> bool:
    if not sys.platform.startswith("linux"):
        return False
    try:
        return "microsoft" in Path("/proc/version").read_text(encoding="utf-8", errors="ignore").lower()
    except OSError:
        return False


def to_wsl_path(windows_path: str) -> str:
    match = re.match(r"^([A-Za-z]):[\\/](.*)$", windows_path)
    if not match:
        return windows_path.replace("\\", "/")
    rest = match[2].replace("\\", "/")
    return f"/mnt/{match[1].lower()}/{rest}"


def windows_homes(env=None) -> list[str]:
    env = os.environ if env is None else env
    homes = []
    if env.get("USERPROFILE"):
        homes.append(to_wsl_path(env["USERPROFILE"]))
    for path in sorted(glob.glob("/mnt/c/Users/*")):
        if Path(path).name.lower() not in WINDOWS_USERS_TO_SKIP:
            homes.append(path)
    return list(dict.fromkeys(homes))


def cmd_exe(homes=()) -> str:
    if sys.platform == "win32":
        return os.environ.get("COMSPEC") or "cmd.exe"
    found = shutil.which("cmd.exe") or shutil.which("cmd")
    if found:
        return found
    for home in homes:
        candidate = Path(home).parents[1] / "Windows" / "System32" / "cmd.exe"
        if candidate.is_file():
            return str(candidate)
    return "cmd.exe"


def find_host(name: str, which=shutil.which, wsl=None) -> HostLocation | None:
    lookup = which.get if isinstance(which, dict) else which
    for candidate in (name, f"{name}.exe", f"{name}.cmd"):
        found = lookup(candidate)
        if found:
            return HostLocation(str(found), os.path.basename(str(found)))
    if is_wsl() if wsl is None else wsl:
        for home in windows_homes():
            for relative in WINDOWS_FALLBACKS.get(name, ()):
                candidate = Path(home) / relative
                if candidate.is_file():
                    return HostLocation(str(candidate), candidate.name)
    return None


def build_argv(location: HostLocation, args, shell: str) -> list[str]:
    if location.command_name.lower().endswith((".cmd", ".bat")):
        return [shell, "/d", "/c", location.command, *args]
    return [location.command, *args]


# --- Command output parsers ------------------------------------------------------


def sanitize_line(text: str, limit: int = MAX_TEXT) -> str | None:
    """First line that can be a version: no ANSI escapes, no URL-like token, at least one digit."""
    for line in ANSI.sub("", text or "").splitlines():
        if URL.search(line):
            continue
        line = " ".join("".join(char for char in line if char.isprintable()).split())
        if line and any(char.isdigit() for char in line):
            return line[:limit]
    return None


def parse_help_subcommands(text: str, program: str | None = None, limit: int = MAX_ITEMS) -> list[str]:
    """List command names under a `Commands:` or `Subcommands:` heading, matched case-insensitively (clap, commander and yargs layouts)."""
    names = set()
    in_commands = False
    for line in ANSI.sub("", text or "").splitlines():
        if not line.strip():
            continue
        if not line[:1].isspace():
            in_commands = line.strip().rstrip(":").lower() in ("commands", "subcommands")
            continue
        if not in_commands or len(line) - len(line.lstrip()) != 2:
            continue
        words = line.split()
        if len(words) < 2:
            continue
        name = words[1] if program and words[0] == program else words[0]
        name = name.split("|")[0].split(",")[0]
        if NAME.match(name):
            names.add(name)
    return sorted(names)[:limit]


def parse_help_flags(text: str) -> list[str]:
    return sorted(set(FLAG.findall(ANSI.sub("", text or ""))))


def flags_sample(text: str, watched) -> list[str]:
    """Watched long flags that the help text still advertises."""
    return sorted(set(parse_help_flags(text)) & set(watched))


def parse_opencode_models(text: str, limit: int = MAX_ITEMS) -> dict:
    """Collect `provider/model` ids from `opencode models` output."""
    ids = set()
    for token in ANSI.sub("", text or "").split():
        if MODEL_ID.match(token) and "/" in token:
            ids.add(token)
    ordered = sorted(ids)
    providers = sorted({token.split("/", 1)[0] for token in ordered})
    return {"models_count": len(ordered), "models": ordered[:limit], "providers": providers}


def _find_json(text: str):
    text = ANSI.sub("", text or "")
    decoder = json.JSONDecoder()
    for index, char in enumerate(text):
        if char in "{[":
            try:
                return decoder.raw_decode(text, index)[0]
            except ValueError:
                continue
    return None


def _slug_rows(value):
    """Find the first list that carries at least one `{\"slug\": ...}` row."""
    if isinstance(value, list):
        if any(isinstance(item, dict) and "slug" in item for item in value):
            return value
        for item in value:
            found = _slug_rows(item)
            if found is not None:
                return found
    elif isinstance(value, dict):
        for item in value.values():
            found = _slug_rows(item)
            if found is not None:
                return found
    return None


def _level(value) -> str | None:
    if isinstance(value, dict):
        value = next((value[key] for key in ("effort", "level", "value", "slug", "name")
                      if isinstance(value.get(key), str)), None)
    return value if isinstance(value, str) and LEVEL.match(value) else None


def parse_codex_models(text: str, limit: int = MAX_ITEMS) -> dict:
    """Keep only `slug` and `supported_reasoning_levels` from `codex debug models` output."""
    entries = {}
    rows = _slug_rows(_find_json(text))
    if rows is not None:
        for row in rows:
            slug = row.get("slug")
            if not isinstance(slug, str) or not MODEL_ID.match(slug):
                continue
            items = row.get("supported_reasoning_levels")
            levels = []
            for item in items if isinstance(items, list) else []:
                level = _level(item)
                if level and level not in levels:
                    levels.append(level)
            entries[slug] = {"slug": slug, "supported_reasoning_levels": levels[:MAX_LEVELS]}
    else:
        for line in ANSI.sub("", text or "").splitlines():
            words = [word for word in re.split(r"[\s,|]+", line.strip()) if word]
            if len(words) < 2 or words[0] == "slug" or words[0].endswith(":") or not MODEL_ID.match(words[0]):
                continue
            levels = [word for word in words[1:] if word in KNOWN_LEVELS]
            entries[words[0]] = {"slug": words[0], "supported_reasoning_levels": levels[:MAX_LEVELS]}
    ordered = [entries[slug] for slug in sorted(entries)][:limit]
    return {"models_count": len(entries), "models": ordered}


# --- Probing ---------------------------------------------------------------------


def run_command(argv, timeout: float) -> CommandResult:
    """Run one read-only command with no stdin, a hard timeout and a bounded pipe drain."""
    try:
        process = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    except OSError:
        return CommandResult(None, "", "")
    buffers = {"stdout": bytearray(), "stderr": bytearray()}

    def pump(stream, buffer):
        try:
            buffer += stream.read()
        except OSError:
            pass
        finally:
            stream.close()

    readers = [threading.Thread(target=pump, args=(stream, buffers[name]), daemon=True)
               for name, stream in (("stdout", process.stdout), ("stderr", process.stderr))]
    for reader in readers:
        reader.start()
    timed_out = False
    try:
        process.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
        process.kill()
        process.wait()
    for reader in readers:
        reader.join(PIPE_DRAIN_SECONDS)
    return CommandResult(None if timed_out else process.returncode,
                         decode(bytes(buffers["stdout"])), decode(bytes(buffers["stderr"])), timed_out)


def _base(location: HostLocation | None, source: str) -> dict:
    installed = location is not None
    return {
        "installed": installed,
        "command_name": location.command_name if installed else None,
        "version": None,
        "subcommands": [],
        "flags_sample": [],
        "models": {"catalog_source": source, "status": "unavailable" if not installed else "not-probed",
                   "models_count": None},
        "probe_errors": [] if installed else ["not-installed"],
    }


def run_calls(name: str, location: HostLocation, run, timeout: float, shell: str) -> dict:
    """Run one host's read-only calls in order; results keyed by call label."""
    calls = {}
    for label, args, kind in CALLS[name]:
        calls[label] = run(build_argv(location, args, shell), timeout if kind == "quick" else None)
    return calls


def probe_host(name: str, location: HostLocation | None, run, timeout: float, shell: str) -> dict:
    result = _base(location, CATALOG_SOURCE[name])
    if location is None:
        return result
    calls = run_calls(name, location, run, timeout, shell)
    help_text = "\n".join(calls[label].text for label in FLAG_SOURCES[name])
    result["version"] = sanitize_line(calls["--version"].text)
    result["subcommands"] = parse_help_subcommands(calls["--help"].text, location.program)
    result["flags_sample"] = flags_sample(help_text, WATCHED_FLAGS[name])
    if name in CATALOG_CALL:
        catalog = calls[CATALOG_CALL[name]]
        status = catalog.status
        parsed = {"models_count": None, "models": []}
        if status == "ok":
            parsed = parse_opencode_models(catalog.stdout) if name == "opencode" else parse_codex_models(catalog.stdout)
        result["models"] = {"catalog_source": CATALOG_SOURCE[name], "status": status,
                            "models_count": parsed["models_count"], "models": parsed["models"]}
        if "providers" in parsed:
            result["models"]["providers"] = parsed["providers"]
    result["probe_errors"] = [f"{label}:{calls[label].status}" for label in calls if calls[label].status != "ok"]
    return result


def probe_all(run=None, locate=None, timeout: float = 2.5, budget: float = 8.0, config_paths=None,
              clock=time.monotonic) -> dict:
    """Probe every host in parallel under one wall-clock budget and return the snapshot."""
    started = time.perf_counter()
    run = run or run_command
    locate = locate or find_host
    deadline = clock() + budget
    shell = cmd_exe(windows_homes())

    def bounded(argv, limit):
        remaining = deadline - clock()
        if limit is not None:
            remaining = min(limit, remaining)
        if remaining <= 0:
            return CommandResult(None, "", "", True)
        try:
            return run(argv, remaining)
        except subprocess.TimeoutExpired as exc:
            return CommandResult(None, decode(exc.stdout), decode(exc.stderr), True)
        except Exception:
            return CommandResult(None, "", "")

    locations = {name: locate(name) for name in HOSTS}

    def guarded(name):
        try:
            return probe_host(name, locations[name], bounded, timeout, shell)
        except Exception:
            return {**_base(locations[name], CATALOG_SOURCE[name]), "probe_errors": ["probe-failed"]}

    with ThreadPoolExecutor(max_workers=len(HOSTS)) as pool:
        futures = [pool.submit(guarded, name) for name in HOSTS]
        hosts = {name: future.result() for name, future in zip(HOSTS, futures)}
    given = list(config_paths) if config_paths else []
    config = inspect_opencode_configs(given or default_config_paths())
    config["source"] = "argument" if given else "default"
    return {
        "schema_version": SCHEMA_VERSION,
        "platform": sys.platform,
        "is_wsl": is_wsl(),
        "hosts": hosts,
        "opencode_config": config,
        "elapsed_ms": round((time.perf_counter() - started) * 1000),
    }


def main(argv=None, stream=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--timeout", type=float, default=2.5,
                        help="seconds allowed per --version/--help call (default: 2.5)")
    parser.add_argument("--budget", type=float, default=8.0,
                        help="total wall-clock seconds for the whole probe; catalog calls use what is left (default: 8)")
    parser.add_argument("--opencode-config", action="append", metavar="PATH",
                        help="OpenCode config file to inspect instead of the standard locations; repeatable, first readable wins")
    args = parser.parse_args(argv)
    try:
        snapshot = probe_all(timeout=args.timeout, budget=args.budget, config_paths=args.opencode_config)
    except Exception:
        snapshot = {"schema_version": SCHEMA_VERSION, "platform": sys.platform, "is_wsl": is_wsl(), "error": "probe-failed",
                    "hosts": {}, "opencode_config": empty_config("unavailable"), "elapsed_ms": None}
    stream = stream or sys.stdout
    stream.write(json.dumps(snapshot, indent=2, ensure_ascii=True) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
