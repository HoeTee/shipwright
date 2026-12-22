#!/usr/bin/env python3
"""Check literal relative resource references in a detached Shipwright package.

Checks inline-code paths beginning ./ or ../ outside fenced examples. Dynamic
paths, generated artifacts, prose filenames and shell commands are not resolved.
"""
import argparse
import json
from pathlib import Path
import re

FENCE = re.compile(r"^```[^\n]*\n.*?^```\s*$", re.M | re.S)
REFERENCE = re.compile(r"`((?:\.\.?/)[^`\s<>*{}$]+\.(?:md|py|js|mjs|ts|json|sh|css|html))`")
BASE_REQUIRED = (
    "skills",
    "references",
    "scripts",
    "assets",
    "scripts/verification_state.py",
    "scripts/delivery_gate.py",
    "scripts/check_local_landing.py",
    "scripts/render_html.mjs",
    "scripts/vendor/answer-me-with-html/am.mjs",
    "references/verification-lifecycle.md",
    "references/flow-handoff.md",
    "references/project-work.md",
    "references/delivery.md",
    "references/local-landing.md",
    "skills/shipwright-flow/SKILL.md",
    "skills/shipwright-flow/playbooks/opening-a-pr.md",
    "skills/shipwright-flow/playbooks/babysit.md",
    "skills/shipwright-flow/playbooks/shipping.md",
    "skills/shipwright-flow/playbooks/session-pickup.md",
    "skills/shipwright-flow/playbooks/pause-safely.md",
    "skills/shipwright-statechart/SKILL.md",
)
REQUIRED = BASE_REQUIRED
MANIFESTS = (".codex-plugin/plugin.json", ".claude-plugin/plugin.json", ".cursor-plugin/plugin.json")


def required(root: Path) -> tuple[str, ...]:
    codex = ("scripts/migrate_codex_hooks.py",) if (root / MANIFESTS[0]).is_file() else ()
    return (*BASE_REQUIRED, "scripts/run_opencode_verified.py", *codex)


def check(root: Path) -> list[dict]:
    root = root.resolve()
    missing = [{"source": "package", "target": name} for name in required(root) if not (root / name).exists()]
    if any(path.is_file() for path in (root / "hooks").rglob("*")):
        missing.append({"source": "package", "target": "retired hooks directory is present"})
    for name in MANIFESTS:
        manifest = root / name
        if not manifest.is_file():
            continue
        try:
            data = json.loads(manifest.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            missing.append({"source": name, "target": "invalid manifest"})
            continue
        if "hooks" in data:
            missing.append({"source": name, "target": "retired hooks declaration is present"})
        for token in (data.get(key) for key in ("skills", "agents", "commands")):
            paths = token if isinstance(token, list) else [token]
            for path in paths:
                if isinstance(path, str) and path.startswith("./"):
                    target = (root / path).resolve()
                    if not target.is_relative_to(root) or not target.exists():
                        missing.append({"source": name, "target": path})
    for folder in ("skills", "references", "adapters"):
        for source in (root / folder).rglob("*.md"):
            text = FENCE.sub("", source.read_text(encoding="utf-8"))
            for token in REFERENCE.findall(text):
                target = (source.parent / token).resolve()
                if not target.is_relative_to(root) or not target.is_file():
                    missing.append({"source": source.relative_to(root).as_posix(), "target": token})
    return missing


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    missing = check(args.root)
    print(json.dumps({"root": str(args.root), "missing": missing,
                      "coverage": "required resources, manifest paths, retired hook declarations and literal Markdown resource paths"}, indent=2))
    return 1 if missing else 0


if __name__ == "__main__":
    raise SystemExit(main())
