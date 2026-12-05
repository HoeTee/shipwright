#!/usr/bin/env python3
"""Discover an exact Shipwright Git candidate through an isolated Codex host."""
import argparse
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import zipfile

from check_delivery import ROOT, EVENTS, write


marketplace = "shipwright-delivery-fixture"
plugin_id = f"shipwright@{marketplace}"


def check(stage, candidate):
    stage.mkdir(parents=True)
    market = stage / "market"
    plugin = market / "plugins/shipwright"
    catalog = market / ".agents/plugins/marketplace.json"
    catalog.parent.mkdir(parents=True)
    package = subprocess.check_output(["git", "archive", "--format=zip", candidate], cwd=ROOT)
    with zipfile.ZipFile(io.BytesIO(package)) as archive:
        archive.extractall(plugin)

    def handler():
        return {"type": "command", "command": "echo delivery-fixture"}

    fixture_hooks = {"hooks": {"SessionStart": [{"matcher": "startup", "hooks": [handler()]}]}}
    third_party = market / "plugins/third-party"
    (third_party / ".codex-plugin").mkdir(parents=True)
    write(third_party / ".codex-plugin/plugin.json",
          {"name": "third-party", "version": "0.0.1", "hooks": "./hooks.json"})
    write(third_party / "hooks.json", fixture_hooks)
    write(catalog, {"name": marketplace, "plugins": [
        {"name": name, "source": {"source": "local", "path": f"./plugins/{name}"},
         "policy": {"installation": "AVAILABLE", "authentication": "ON_INSTALL"}, "category": "Developer Tools"}
        for name in ("shipwright", "third-party")
    ]})
    home = stage / "home"
    home.mkdir()
    env = dict(os.environ, CODEX_HOME=str(home), PYTHONIOENCODING="utf-8")
    project = stage / "workspace"
    project.mkdir()
    commands = []

    def run(label, *argv):
        result = subprocess.run(argv, env=env, cwd=project, capture_output=True, encoding="utf-8", timeout=60)
        commands.append({"argv": argv, "exit": result.returncode, "cwd": str(project)})
        (stage / f"{label}.txt").write_text(result.stdout + result.stderr, encoding="utf-8")
        assert result.returncode == 0, (argv, result.stderr)
        return result.stdout

    run("version", "codex", "--version")
    run("market-add", "codex", "plugin", "marketplace", "add", str(market), "--json")
    run("shipwright-add", "codex", "plugin", "add", plugin_id, "--json")
    run("third-party-add", "codex", "plugin", "add", f"third-party@{marketplace}", "--json")
    write(home / "hooks.json", fixture_hooks)
    config = home / "config.toml"
    with config.open("a", encoding="utf-8") as output:
        for event in EVENTS:
            output.write(f'\n[hooks.state."{plugin_id}:hooks/codex-hooks.json:{event}"]\nenabled = false\n')
    installed = next((home / f"plugins/cache/{marketplace}/shipwright").glob("*/skills")).parent
    run("distribution", sys.executable, str(installed / "scripts/check_distribution.py"), "--root", str(installed))

    def observe(label):
        methods = [
            {"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "shipwright-delivery", "version": "1"},
                                                        "capabilities": {"experimentalApi": True}}},
            {"method": "initialized"},
            {"id": 2, "method": "skills/list", "params": {"cwds": [str(project)], "forceReload": True}},
            {"id": 3, "method": "hooks/list", "params": {"cwds": [str(project)]}},
        ]
        argv = ["codex", "app-server"]
        with (stage / f"{label}.stderr.txt").open("w", encoding="utf-8") as err:
            process = subprocess.Popen(argv, env=env, cwd=project, text=True, encoding="utf-8",
                                       stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err)
            responses = {}
            try:
                for request in methods:
                    process.stdin.write(json.dumps(request) + "\n")
                    process.stdin.flush()
                    if "id" in request:
                        for line in process.stdout:
                            event = json.loads(line)
                            if event.get("id") == request["id"]:
                                assert "result" in event, event
                                responses[str(request["id"])] = event["result"]
                                break
                        else:
                            raise AssertionError(f"No reply for {request['method']}")
            finally:
                process.terminate()
                process.wait(timeout=10)
        commands.append({"argv": argv, "cwd": str(project), "requests": methods})
        write(stage / f"{label}.json", responses)
        skills = {Path(skill["path"]).parent.name: skill for entry in responses["2"]["data"]
                  for skill in entry["skills"] if Path(skill["path"]).is_relative_to(installed)}
        expected = {p.parent.name for p in (plugin / "skills").glob("*/SKILL.md")}
        assert len(expected) == 52 and set(skills) == expected
        for name, skill in skills.items():
            assert skill["enabled"]
            assert (plugin / f"skills/{name}/SKILL.md").read_bytes() == Path(skill["path"]).read_bytes()
        hooks = [hook for entry in responses["3"]["data"] for hook in entry["hooks"]]
        errors = [error for entry in responses["3"]["data"] for error in entry["errors"]]
        assert not errors, errors
        return hooks

    before = observe("discovery-before")
    first = json.loads(run("migrate", sys.executable, str(installed / "scripts/migrate_codex_hooks.py"),
                           str(config), "--marketplace", marketplace, "--apply"))
    second = json.loads(run("migrate-repeat", sys.executable, str(installed / "scripts/migrate_codex_hooks.py"),
                            str(config), "--marketplace", marketplace, "--apply"))
    after = observe("discovery-after")
    assert before == after, (before, after)
    assert first["count"] == 7 and second["count"] == 0
    assert not any(hook.get("pluginId") == plugin_id for hook in after), after
    assert {hook["source"] for hook in after} >= {"user", "plugin"}, after
    assert any(hook.get("pluginId") == f"third-party@{marketplace}" for hook in after), after
    write(stage / "commands.json", commands)
    counts = {"candidate": candidate, "skills": 52, "shipwright_hooks": 0,
              "user_hooks": sum(hook["source"] == "user" for hook in after),
              "third_party_hooks": sum(hook.get("pluginId") == f"third-party@{marketplace}" for hook in after)}
    write(stage / "counts.json", counts)
    print(json.dumps(counts))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path)
    parser.add_argument("candidate")
    options = parser.parse_args()
    check(options.stage.resolve(), options.candidate)
