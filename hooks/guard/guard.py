#!/usr/bin/env python3
"""Shipwright guard hook: stop an agent's shell command before it merges or rewrites the default branch.

The host runs this file before each shell command and sends one JSON event on stdin:
Claude Code and Codex send PreToolUse with tool_input.command (Codex maps
exec_command to canonical tool_name Bash), Cursor sends
beforeShellExecution with command, and the OpenCode plugin in hooks/opencode sends
command and cwd with --host opencode. The verdict goes to stdout in the host's JSON
shape and the exit code is always 0, because a shell wrapper on Windows can turn
exit code 2 into 1 and let the command through.

Blocked: merge commands (gh pr merge, merge API calls, glab mr merge, tea pr merge,
origin pr merge), approving a PR, git merge while the default branch is checked out,
any push to the default branch, force pushes (a --force-with-lease that names the
expected SHA on another branch is allowed), deleting or moving the default branch,
and git reset --hard while uncommitted changes exist.

Self-test, Linux and macOS:
  echo '{"tool_input":{"command":"gh pr merge 1"}}' | python3 hooks/guard/guard.py --host claude
Self-test, Windows PowerShell:
  '{"tool_input":{"command":"gh pr merge 1"}}' | python hooks/guard/guard.py --host claude
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import subprocess
import sys
from dataclasses import dataclass, field

ALWAYS_PROTECTED = ("main", "master")
SEPARATORS = {"&&", "||", ";", "|", "&", "|&", ";;", "(", ")", "{", "}"}
WRAPPERS = {"command", "exec", "nohup", "time", "nice", "builtin", "then", "do", "else", "!"}
SHELLS = {"bash", "sh", "zsh", "dash", "ksh", "fish", "pwsh", "powershell", "cmd"}
GIT_VALUE_OPTIONS = {"-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"}
PUSH_VALUE_OPTIONS = {"-o", "--push-option", "--repo", "--receive-pack", "--exec"}
ASSIGNMENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
MERGE_API = re.compile(r"(^|/)pulls/\d+/merge$")
MERGE_MUTATION = re.compile(r"\b(mergePullRequest|enablePullRequestAutoMerge|mergeBranch)\b")
REVIEW_API = re.compile(r"(^|/)pulls/\d+/reviews(?:/\d+/events)?$")
REVIEW_MUTATION = re.compile(r"\b(addPullRequestReview|submitPullRequestReview)\b")
HUMAN = "Only the user runs this, by hand. Merging is always the user's click. Tell the user what you wanted to run and why."


@dataclass
class Context:
    cwd: str
    reasons: list[str] = field(default_factory=list)


def program(word: str) -> str:
    name = re.split(r"[\\/]", word)[-1].lower()
    return name[:-4] if name.endswith(".exe") else name


def tokenize(command: str) -> list[str]:
    text = command.replace("\r\n", "\n").replace("\n", " ; ")
    if os.name == "nt":
        # PowerShell and cmd paths use backslashes, which a POSIX lexer would drop.
        text = text.replace("\\", "/")
    try:
        lexer = shlex.shlex(text, posix=True, punctuation_chars=";&|(){}")
        lexer.whitespace_split = True
        lexer.commenters = ""
        return list(lexer)
    except ValueError:
        return text.replace(";", " ; ").replace("&&", " && ").replace("||", " || ").replace("|", " | ").split()


def segments(command: str) -> list[list[str]]:
    out, current = [], []
    for token in tokenize(command):
        if token in SEPARATORS or set(token) <= set(";&|(){}"):
            if current:
                out.append(current)
            current = []
        else:
            current.append(token.strip("`"))
    if current:
        out.append(current)
    return [[t for t in seg if t] for seg in out if any(seg)]


def strip_wrappers(words: list[str]) -> list[str]:
    i = 0
    while i < len(words):
        word = words[i]
        if ASSIGNMENT.match(word) or program(word) in WRAPPERS:
            i += 1
        elif program(word) == "sudo":
            i += 1
            while i < len(words) and words[i].startswith("-"):
                i += 2 if words[i] in ("-u", "-g", "-h", "-p", "-C") else 1
        elif program(word) == "env":
            i += 1
            while i < len(words) and (words[i].startswith("-") or ASSIGNMENT.match(words[i])):
                i += 1
        else:
            break
    return words[i:]


def git(cwd: str, *args: str) -> str | None:
    try:
        done = subprocess.run(
            ["git", "-C", cwd, *args], capture_output=True, text=True, timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return done.stdout.strip() if done.returncode == 0 else None


def protected_branches(cwd: str, remote: str = "origin") -> set[str]:
    names = set(ALWAYS_PROTECTED)
    for ref in (f"refs/remotes/{remote}/HEAD", "refs/remotes/origin/HEAD"):
        head = git(cwd, "symbolic-ref", "--short", ref)
        if head and "/" in head:
            names.add(head.split("/", 1)[1])
    return names


def current_branch(cwd: str) -> str | None:
    return git(cwd, "symbolic-ref", "--short", "-q", "HEAD")


def branch_name(ref: str) -> str:
    ref = ref.lstrip("+")
    for prefix in ("refs/heads/", "heads/"):
        if ref.startswith(prefix):
            return ref[len(prefix):]
    return ref


def check_gh(args: list[str], ctx: Context) -> None:
    positional, i = [], 0
    while i < len(args):
        word = args[i]
        if word in ("-R", "--repo", "-X", "--method", "-f", "-F", "--field", "--raw-field", "-H", "--header", "--jq", "-q", "--input"):
            i += 2
            continue
        if not word.startswith("-"):
            positional.append(word)
        i += 1
    if positional[:2] == ["pr", "merge"]:
        ctx.reasons.append("gh pr merge merges a pull request")
    if positional[:2] == ["pr", "review"] and any(a in ("--approve", "-a") for a in args):
        ctx.reasons.append("approving a pull request is the user's call")
    if positional[:1] == ["api"]:
        method = "GET"
        fields = []
        has_input = False
        for j, word in enumerate(args):
            if word in ("-X", "--method") and j + 1 < len(args):
                method = args[j + 1].upper()
            elif word.startswith(("--method=", "-X=")):
                method = word.split("=", 1)[1].upper()
            elif word.startswith("-X") and len(word) > 2:
                method = word[2:].upper()
            if word in ("-f", "-F", "--field", "--raw-field") and j + 1 < len(args):
                fields.append(args[j + 1])
            elif word.startswith(("--field=", "--raw-field=")):
                fields.append(word.split("=", 1)[1])
            elif word.startswith(("-f", "-F")) and len(word) > 2:
                fields.append(word[2:])
            if word == "--input" or word.startswith("--input="):
                has_input = True
        explicit_method = any(a in ("-X", "--method") or a.startswith(("--method=", "-X")) for a in args)
        if not explicit_method and (fields or has_input):
            method = "POST"
        if method == "PUT" and any(MERGE_API.search(a.split("?")[0].rstrip("/")) for a in args):
            ctx.reasons.append("the merge API merges a pull request")
        if any(MERGE_MUTATION.search(a) for a in args):
            ctx.reasons.append("the GraphQL merge mutation merges a pull request")
        approve = any(re.search(r"(?:^event=|\bevent\s*:\s*\"?)APPROVE\b", value, re.I)
                      for value in fields)
        review_endpoint = any(REVIEW_API.search(a.split("?")[0].rstrip("/")) for a in positional[1:])
        if method not in ("GET", "HEAD") and review_endpoint and (approve or has_input):
            ctx.reasons.append("review approval is human-only; opaque review input must be checked by the user")
        if method not in ("GET", "HEAD") and any(REVIEW_MUTATION.search(a) for a in args) and approve:
            ctx.reasons.append("the GraphQL review mutation approves a pull request")


def check_forge(name: str, args: list[str], ctx: Context) -> None:
    positional = [a for a in args if not a.startswith("-")]
    if name == "glab" and positional[:2] == ["mr", "merge"]:
        ctx.reasons.append("glab mr merge merges a merge request")
    if name == "tea" and positional[:1] in (["pr"], ["pulls"], ["pull"]) and positional[1:2] == ["merge"]:
        ctx.reasons.append("tea pr merge merges a pull request")
    if name == "origin" and positional[:2] == ["pr", "merge"]:
        ctx.reasons.append("origin pr merge merges a pull request")


def check_push(args: list[str], cwd: str, ctx: Context) -> None:
    force, unconditional, delete, everything = False, False, False, False
    leases = {}
    positional, i = [], 0
    while i < len(args):
        word = args[i]
        if word in PUSH_VALUE_OPTIONS:
            i += 2
            continue
        if word == "--force" or (re.fullmatch(r"-[A-Za-z]+", word) and "f" in word[1:]):
            force = unconditional = True
        elif word == "--force-with-lease":
            force = True
        elif word.startswith("--force-with-lease="):
            force = True
            ref, colon, sha = word.split("=", 1)[1].partition(":")
            if colon and re.fullmatch(r"(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})", sha):
                leases[branch_name(ref)] = sha
        elif word in ("--mirror", "--all", "--branches"):
            everything = True
        elif word in ("--delete", "-d"):
            delete = True
        elif not word.startswith("-"):
            positional.append(word)
        i += 1
    remote = positional[0] if positional else "origin"
    refspecs = positional[1:]
    protected = protected_branches(cwd, remote)
    here = current_branch(cwd)
    if everything:
        ctx.reasons.append("--all, --branches, and --mirror push the default branch too")
        return
    targets = []
    for spec in refspecs or ["HEAD"]:
        if spec.startswith("+"):
            force = unconditional = True
        src, sep, dst = spec.lstrip("+").partition(":")
        target = dst if sep else src
        if not sep and src == "HEAD":
            target = here or ""
        if sep and not src:
            delete = True
        targets.append(branch_name(target))
    if not refspecs and here is None:
        targets = []
    for target in targets:
        if target in protected:
            verb = "deletes" if delete else "pushes to"
            ctx.reasons.append(f"this {verb} the default branch `{target}`")
    if force and (unconditional or not targets or any(target not in leases for target in targets)):
        ctx.reasons.append("each rewritten destination needs its own --force-with-lease=<branch>:<full-expected-sha>; unconditional force is blocked")


def check_git(args: list[str], ctx: Context) -> None:
    cwd, i = ctx.cwd, 0
    while i < len(args) and args[i].startswith("-"):
        word = args[i]
        if word == "-C" and i + 1 < len(args):
            cwd = os.path.join(cwd, args[i + 1])
        i += 2 if word in GIT_VALUE_OPTIONS else 1
    if i >= len(args):
        return
    sub, rest = args[i], args[i + 1:]
    if sub == "push":
        check_push(rest, cwd, ctx)
    elif sub == "merge":
        if any(a in ("--abort", "--continue", "--quit") for a in rest):
            return
        here = current_branch(cwd)
        if here and here in protected_branches(cwd):
            ctx.reasons.append(f"git merge on the default branch `{here}` merges into it")
    elif sub == "branch":
        moving = any(a in ("-D", "-d", "--delete", "-f", "--force", "-m", "-M", "--move") for a in rest)
        names = {branch_name(a) for a in rest if not a.startswith("-")}
        hit = names & protected_branches(cwd)
        if moving and hit:
            ctx.reasons.append(f"this deletes or moves the default branch `{sorted(hit)[0]}`")
    elif sub == "reset" and "--hard" in rest:
        status = git(cwd, "status", "--porcelain", "--untracked-files=no")
        if status:
            ctx.reasons.append("git reset --hard would discard uncommitted changes")


def check_words(words: list[str], ctx: Context, depth: int = 0) -> None:
    words = strip_wrappers(words)
    if not words:
        return
    name, args = program(words[0]), words[1:]
    if name == "cd" and args:
        ctx.cwd = os.path.join(ctx.cwd, os.path.expanduser(args[-1]))
    elif name in SHELLS or name == "eval":
        if depth < 3:
            for j, word in enumerate(args):
                if name == "eval" or word.lower() in ("-c", "-command", "/c", "/k", "-lc", "-ic"):
                    inner = " ".join(args[j:]) if name == "eval" else " ".join(args[j + 1:])
                    check_command(inner, ctx, depth + 1)
                    break
    elif name == "git":
        check_git(args, ctx)
    elif name == "gh":
        check_gh(args, ctx)
    elif name in ("glab", "tea", "origin"):
        check_forge(name, args, ctx)


def check_command(command: str, ctx: Context, depth: int = 0) -> None:
    for words in segments(command):
        check_words(words, ctx, depth)


def reasons_for(command: str, cwd: str) -> list[str]:
    ctx = Context(cwd=cwd or os.getcwd())
    check_command(command, ctx)
    return list(dict.fromkeys(ctx.reasons))


def read_event(stream) -> dict:
    raw = stream.buffer.read() if hasattr(stream, "buffer") else stream.read()
    if isinstance(raw, bytes):
        # Windows PowerShell pipes text with a UTF-8 byte order mark, which json.loads rejects.
        raw = raw.decode("utf-8-sig", errors="replace")
    try:
        event = json.loads(raw.lstrip("\ufeff") or "{}")
    except ValueError:
        return {}
    return event if isinstance(event, dict) else {}


def command_of(event: dict) -> str:
    tool_input = event.get("tool_input")
    if isinstance(tool_input, str):
        try:
            tool_input = json.loads(tool_input)
        except ValueError:
            tool_input = {"command": tool_input}
    if isinstance(tool_input, dict) and isinstance(tool_input.get("command"), str):
        return tool_input["command"]
    if isinstance(tool_input, dict) and isinstance(tool_input.get("cmd"), str):
        return tool_input["cmd"]
    command = event.get("command")
    return command if isinstance(command, str) else ""


def verdict(host: str, reasons: list[str]) -> dict | None:
    message = ""
    if reasons:
        message = "shipwright guard blocked this command: " + "; ".join(reasons) + ". " + HUMAN
    if host in ("cursor", "opencode"):
        if not reasons:
            return {"permission": "allow"}
        return {"permission": "deny", "user_message": message, "agent_message": message}
    if not reasons:
        return None
    return {
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": message,
        }
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--host", choices=("claude", "codex", "cursor", "opencode"), default=None)
    options = parser.parse_args(argv)
    event = read_event(sys.stdin)
    host = options.host or ("cursor" if "cursor_version" in event or "tool_input" not in event else "claude")
    cwd = event.get("tool_cwd") if isinstance(event.get("tool_cwd"), str) else event.get("cwd", "")
    cwd = cwd if isinstance(cwd, str) else ""
    out = verdict(host, reasons_for(command_of(event), cwd))
    if out is not None:
        sys.stdout.write(json.dumps(out) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
