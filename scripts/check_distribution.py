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
REFERENCE = re.compile(r"`((?:\.\.?/)[^`\s<>*{}$]+\.(?:md|py|js|mjs|json|sh|css|html))`")
BASE_REQUIRED = (
    "skills",
    "references",
    "bootstrap",
    "hooks",
    "scripts",
    "assets",
    ".codex-plugin/plugin.json",
    "scripts/verification_state.py",
    "hooks/verification/adapter.py",
    "hooks/verification/lifecycle.md",
)
OPENCODE_REQUIRED = (
    "hooks/opencode/shipwright-verification.js",
    "hooks/opencode/package.json",
    "scripts/run_opencode_verified.py",
)
# Kept for callers and tests that build a generic (non-OpenCode) package.
REQUIRED = BASE_REQUIRED


def required(root: Path) -> tuple[str, ...]:
    items = list(BASE_REQUIRED)
    # The source tree and the OpenCode package both carry one of these. Claude,
    # Codex, and Cursor archives do not and must not be forced to ship OpenCode
    # runtime files.
    if (root / "package.json").is_file() or (root / "hooks/opencode").is_dir():
        items.extend(OPENCODE_REQUIRED)
    return tuple(items)


def check(root: Path) -> list[dict]:
    root = root.resolve()
    missing = [{"source": "package", "target": name} for name in required(root) if not (root / name).exists()]
    for folder in ("skills", "references", "bootstrap"):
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
                      "coverage": "literal ./ and ../ resource paths outside fenced examples; required root resources; OpenCode-only assets when package.json or hooks/opencode is present"}, indent=2))
    return 1 if missing else 0


if __name__ == "__main__":
    raise SystemExit(main())
