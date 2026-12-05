#!/usr/bin/env python3
"""Remove the seven retired Shipwright Codex hook states from an explicit TOML file."""
import argparse
import json
import os
from pathlib import Path
import re
import stat
import tempfile
import tomllib


EVENTS = (
    "session_start:0:0", "session_start:0:1", "user_prompt_submit:0:0",
    "pre_tool_use:0:0", "pre_tool_use:1:0", "post_tool_use:0:0", "stop:0:0",
)
SECTION = re.compile(rb"^[ \t]*\[hooks\.state\.([\x22\x27])([^\r\n]+?)\1\][ \t]*(?:#[^\r\n]*)?\r?$", re.M)
HEADER = re.compile(rb"^[ \t]*\[", re.M)
SETTING = re.compile(rb"^[ \t]*(?:enabled|trusted_hash|trusted_content_hash)[ \t]*=")


def migrate(source: bytes, marketplace: str) -> tuple[bytes, list[str]]:
    expected = tomllib.loads(source.decode("utf-8"))
    states = expected.get("hooks", {}).get("state", {})
    keys = [f"shipwright@{marketplace}:hooks/codex-hooks.json:{event}" for event in EVENTS]
    removed = [key for key in keys if key in states]
    if not removed:
        return source, []

    # Edit only native table headers and their known settings. Preserve other bytes.
    edits = []
    for match in SECTION.finditer(source):
        if match[2].decode("utf-8") not in removed:
            continue
        start = match.start()
        end = source.find(b"\n", match.end())
        end = len(source) if end < 0 else end + 1
        edits.append((start, end))
        following = HEADER.search(source, end)
        for line in source[end:following.start() if following else len(source)].splitlines(keepends=True):
            if SETTING.match(line):
                edits.append((end, end + len(line)))
            end += len(line)
    migrated = source
    for start, end in reversed(edits):
        migrated = migrated[:start] + migrated[end:]
    for key in removed:
        del states[key]
    actual = tomllib.loads(migrated.decode("utf-8"))
    if not states and "state" not in actual.get("hooks", {}):
        del expected["hooks"]["state"]
        if not expected["hooks"] and "hooks" not in actual:
            del expected["hooks"]
    if actual != expected:
        raise ValueError("unsupported legacy TOML declaration; config left intact")
    return migrated, removed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path)
    parser.add_argument("--marketplace", default="shipwright-local")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    config = args.config.resolve(strict=True)
    original = config.read_bytes()
    try:
        migrated, removed = migrate(original, args.marketplace)
        if args.apply and removed:
            with tempfile.NamedTemporaryFile(dir=config.parent, delete=False) as temp:
                pending = Path(temp.name)
                try:
                    temp.write(migrated)
                    temp.close()
                    pending.chmod(stat.S_IMODE(config.stat().st_mode))
                    if config.read_bytes() != original:
                        raise ValueError("config changed during migration")
                    os.replace(pending, config)
                finally:
                    pending.unlink(missing_ok=True)
    except (ValueError, OSError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps({"config": str(config), "applied": args.apply and bool(removed),
                      "removed": removed, "count": len(removed)}))


if __name__ == "__main__":
    main()
