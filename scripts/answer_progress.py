"""Project a task snapshot to Markdown, then use the selected am renderer."""
from __future__ import annotations

import re
import shutil
import subprocess
from datetime import datetime, tzinfo
from html import escape
from pathlib import Path
from urllib.parse import quote, urlparse

LABELS = {"running": "Running", "waiting_user": "Waiting for a result or decision", "blocked": "Blocked",
          "failed": "Failed", "not_started": "Not started", "completed": "Completed"}
PHASE_LABELS = {"prepare": "Set review scope", "review": "Review and verify", "human_review": "Human review",
                "pre_pr": "Before PR", "in_pr": "In PR", "post_pr": "After PR"}
ACTION_LABELS = {"technical_replan": "Approach decision after three rounds", "final_review": "Final human review before merge",
                 "target_acceptance": "Acceptance result in the real environment", "missing_information": "Missing required information"}


def check_badge(value: object) -> str:
    if value in {"passed", "success", "approved", "no_blockers"}:
        return "ok Passed"
    if value in {"failed", "failure", "error", "timed_out", "changes_required"}:
        return "no Failed"
    if value in {"in_progress", "running", "third_review_running", "fourth_review_running"}:
        return "warn In progress"
    if value in {"pending", "queued", "waiting"}:
        return "warn Pending"
    if value in {"not_run", "not_started"}:
        return "warn Not run"
    if value == "cancelled":
        return "warn Cancelled"
    if value == "completed":
        return "warn Finished, result not recorded"
    return "warn Not recorded"


def text(value: object) -> str:
    value = escape(str(value), quote=False).replace("`", "&#96;")
    return value.replace("[", "\\[").replace("]", "\\]").replace("|", "\\|").replace("\n", " ").strip()


def paragraphs(value: str) -> str:
    # Preserve facts while separating long status sentences for reading.
    return "\n\n".join(text(part) for part in re.split(r"(?<=[.!?;])\s+|(?<=[\u3002\uff01\uff1f\uff1b])", value) if part.strip())


def link(label: str, href: str) -> str:
    if urlparse(href).scheme not in {"https", "http", "file"}:
        raise ValueError("Evidence links must use http, https or file")
    return f"[{text(label)}]({quote(href, safe=':/?=&%#@+~;,$!*')})"


def when(value: str, zone: tzinfo) -> str:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(zone).strftime("%Y-%m-%d %H:%M")


def build_draft(state: dict, state_path: Path) -> str:
    view = state.get("presentation", {})
    display_zone = datetime.fromisoformat(state["updated_at"].replace("Z", "+00:00")).tzinfo
    if display_zone is None:
        raise ValueError("The task's display time must include a timezone")
    for key, allowed, default in (("theme", {"shadcn", "blueprint"}, "blueprint"),
                                  ("template", {"doc", "sheet"}, "sheet"),
                                  ("mode", {"light", "dark", "auto"}, "light")):
        if view.get(key, default) not in allowed:
            raise ValueError(f"Unsupported presentation {key}")
    pending = any(c["status"] == "pending" for c in state["goal"]["criteria"])
    conclusion = "The whole flow is not closed yet" if pending else LABELS[state["status"]]
    tone = "err" if state["status"] == "failed" else "warn" if pending else "ok"
    issues = [item for item in state["issues"] if item["blocking"]]
    owners = ", ".join(dict.fromkeys(item["owner"] for item in issues)) or state["next_step"]["owner"]
    lines = ["---", f"template: {view.get('template', 'sheet')}", f"theme: {view.get('theme', 'blueprint')}",
             f"mode: {view.get('mode', 'light')}", "lang: en", "cols: 2",
             f"title: {text(state['project'])} · Current progress",
             f"subtitle: {PHASE_LABELS[state['phase']]} · {LABELS[state['status']]}",
             f"source: State record {when(state['updated_at'], display_zone)} ({display_zone})", "---", "",
             f"**{text(state['user_message'])}**", "", "## A Current state {span=2}", "",
             f"```callout {tone} {conclusion}", paragraphs(state["current_action"]), "```", "",
             "```kv cols=2", f"Current phase: {PHASE_LABELS[state['phase']]}",
             f"Current version: {text(state['source_commit'][:8])}", f"Blocker owner: {text(owners)}",
             f"Next step owner: {text(state['next_step']['owner'])}", "```", ""]
    for issue in issues:
        lines.extend([f"**Blocker: {text(issue['title'])}**", ""])
        if state["status"] in {"failed", "blocked"}:
            lines.extend([paragraphs(issue["impact"]), ""])
    if state.get("prs"):
        lines.extend(["**PR checks and merge, recorded separately:**", "", "| PR | Reviewed version | CI | Independent AI | Human review | Merge |", "|---|---|---|---|---|---|"])
        for pr in state["prs"]:
            ai = check_badge(pr.get("ai_status"))
            if pr.get("ai_completed_reviews") is not None:
                ai += f" ({text(pr['ai_completed_reviews'])} reviews)"
            merged = "ok Merged" if pr.get("merged") is True else "warn Not merged" if pr.get("merged") is False else "warn Not recorded"
            lines.append(f"| #{text(pr.get('number', 'not recorded'))} | {text(str(pr.get('head') or 'not recorded')[:8])} | {check_badge(pr.get('ci_status'))} | {ai} | {check_badge(pr.get('human_status'))} | {merged} |")
        lines.extend(["", "CI and AI can run in parallel. Passing checks, human approval, and the actual merge are separate states.", ""])
    lines.extend(["## B What you need to do now", ""])
    if state["user_actions"]:
        for action in state["user_actions"]:
            if action.get("kind") in ACTION_LABELS:
                lines.extend([f"**Current gate: {ACTION_LABELS[action['kind']]}**", ""])
            lines.extend([f"**{text(action['question'])}**", "", paragraphs(action["recommendation"]), "",
                          paragraphs(action.get("reply_hint", "")), ""])
            if action.get("instruction"):
                lines.extend(["Reply with this in the current chat:", "", "```text", action["instruction"], "```", ""])
            lines.extend(["Impact: " + paragraphs(action["impact"]), ""])
    else:
        lines.extend(["**Nothing to do for now.**", "", paragraphs(state["user_message"]), ""])
    lines.extend(["**Next:**", "", paragraphs(state["next_step"]["text"]), "",
                  "## C Review phases", "", "| Phase | Status | Current record |", "|---|---|---|"])
    for phase in state["phases"]:
        label = "Awaiting feedback" if phase["status"] == "waiting_user" else LABELS[phase["status"]]
        badge = "ok Completed" if phase["status"] == "completed" else "warn " + label
        lines.append(f"| {PHASE_LABELS[phase['id']]} | {badge} | {text(phase['note'])} |")
    lines.extend(["", "## D Review results and evidence", ""])
    delivery_criterion = next((c for c in state["goal"]["criteria"] if c["id"] == "delivery"), {})
    evidence = delivery_criterion.get("evidence")
    delivery = delivery_criterion.get("evidence_href")
    if not delivery and isinstance(evidence, str) and urlparse(evidence).scheme in {"https", "http", "file"}:
        delivery = evidence
    if delivery:
        lines.extend([link("Open the delivery package", delivery), ""])
    elif evidence:
        lines.extend(["Delivery basis: " + text(evidence), ""])
    for criterion in state["goal"]["criteria"]:
        if criterion["id"] == "delivery":
            continue
        evidence = criterion.get("evidence")
        evidence_href = criterion.get("evidence_href")
        if not evidence and not evidence_href:
            continue
        lines.extend([f"**{text(criterion['title'])}**", ""])
        if evidence:
            lines.extend([text(evidence), ""])
        if evidence_href:
            lines.extend([link("View evidence", evidence_href), ""])
    if state["results"]:
        lines.extend(["| Result | Note |", "|---|---|"])
        lines.extend(f"| **{text(item['value'])}** | {text(item['label'])} |" for item in state["results"])
        lines.append("")
    chosen = [item for item in state["links"] if item["href"] != delivery][:3]
    if chosen:
        lines.extend([" · ".join(link(item["label"], item["href"]) for item in chosen), ""])
    lines.extend(["## E Raw evidence, as needed", "", "| Check | Result | Recorded at and link |", "|---|---|---|"])
    for check in state["checks"][:5]:
        badge = {"passed": "ok Passed", "failed": "no Failed", "not_run": "warn Not run yet"}[check["status"]]
        label = when(check["observed_at"], display_zone) if check.get("observed_at") else "View record"
        source = link(label, check["href"]) if check.get("href") else "See the full state record"
        lines.append(f"| {text(check['title'])} | {badge} | {source} |")
    for check in state["checks"][:5]:
        if check.get("command"):
            lines.extend(["", f"**{text(check['title'])}: excerpt and note**", "", paragraphs(check["summary"]),
                          "", "```text", check["command"], "```", ""])
    lines.extend(["", "Each check keeps its own recorded time. A new page version does not mean the checks ran again.", "",
                  link("Full checks, files, and history", state_path.resolve().as_uri()), "",
                  paragraphs(state.get("boundary", "")), "", "This page is a progress snapshot. Reopen it after the agent updates it.", ""])
    return "\n".join(lines)


def render_answer_progress(state: dict, state_path: Path, output: Path) -> None:
    view = state.get("presentation", {})
    explicit = view.get("am_cli")
    cli = Path(explicit) if explicit else Path(__file__).resolve().with_name("render_html.mjs")
    if not cli.is_file():
        raise ValueError(f"HTML renderer not found: {cli}")
    node = shutil.which("node")
    if node is None:
        raise ValueError("HTML rendering requires Node.js 20 or newer")
    draft = build_draft(state, state_path)
    output.parent.mkdir(parents=True, exist_ok=True)
    draft_path = output.with_suffix(".view.md")
    draft_path.write_text(draft, encoding="utf-8")
    command = [node, str(cli), "render", str(draft_path), "-o", str(output), "--no-open"]
    if "footer" in view:
        if not isinstance(view["footer"], str):
            raise ValueError("presentation.footer must be text")
        command.append(f"--footer={view['footer']}")
    subprocess.run(command, check=True)
