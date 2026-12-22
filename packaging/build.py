#!/usr/bin/env python3
"""Build four local Shipwright ZIPs and file manifests from a pinned commit."""

import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
HOSTS = ("codex", "claude-code", "cursor", "opencode")
PRODUCT = "c86d34b1c25d2061181b98cf43819a3c96ad8a31"
PAYLOAD = ("adapters", "agents", "assets", "references", "scripts", "skills", "LICENSE", "README.md")
SKILL_PATH = re.compile(r"skills/([^/]+)/SKILL\.md")
TEST_DIRS = frozenset({"test", "tests", "__pycache__"})
TEST_SUFFIXES = (".test.ts", ".test.js", ".test.mjs", ".test-helper.ts", ".compile.ts", ".pyc")


def is_test_asset(rel_posix):
    parts = [p for p in rel_posix.split("/") if p]
    if not parts:
        return False
    if any(part in TEST_DIRS for part in parts[:-1]):
        return True
    name = parts[-1]
    if name.startswith("test_") and name.endswith(".py"):
        return True
    return name.endswith(TEST_SUFFIXES)


def strip_test_assets(root):
    for path in list(files(root)):
        rel = path.relative_to(root).as_posix()
        if is_test_asset(rel):
            path.unlink()
    dirs = sorted((p for p in root.rglob("*") if p.is_dir()), key=lambda p: len(p.parts), reverse=True)
    for d in dirs:
        if not any(d.iterdir()):
            d.rmdir()


def normalize_lf(path):
    data = path.read_bytes()
    lf = data.replace(b"\r\n", b"\n")
    if lf != data:
        path.write_bytes(lf)



def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(data):
    return (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(json_bytes(data))


def files(root):
    paths = (p for p in root.rglob("*") if p.is_file())
    return sorted(paths, key=lambda p: p.relative_to(root).as_posix().encode("utf-8"))


def file_manifest(root):
    return "".join(f"{sha(p.read_bytes())}\t{p.relative_to(root).as_posix()}\n"
                   for p in files(root)).encode("utf-8")


def script(root, path, *args):
    subprocess.run([sys.executable, "-B", str(root / path), *args], cwd=root, check=True)


def public_names(paths):
    return {match[1] for path in paths if (match := SKILL_PATH.fullmatch(path))}


def build_host(stage, name, source, commit, version, expected):
    release = stage / f"shipwright-{version}-{name}"
    payload_dir = f"plugins/shipwright-{version}" if name == "codex" else "."
    plugin = release / payload_dir
    shutil.copytree(source, plugin)
    legacy = json.loads(git("show", f"{commit}:.codex-plugin/plugin.json"))
    identity = {key: legacy[key] for key in ("name", "description", "author", "homepage", "repository", "license", "keywords")}
    identity = {"version": version, **identity}

    if name == "codex":
        manifest = legacy | {"version": version}
        write_json(plugin / ".codex-plugin/plugin.json", manifest)
        (release / "README.md").write_text(
            "# Shipwright for Codex\n\n"
            "Register this extracted folder as a Codex local marketplace. "
            f"See [installation and verification]({payload_dir}/README.md).\n",
            encoding="utf-8", newline="\n",
        )
        write_json(release / ".agents/plugins/marketplace.json", {
            "name": "shipwright-local",
            "interface": {"displayName": "Shipwright Local"},
            "plugins": [{
                "name": "shipwright",
                "source": {"source": "local", "path": f"./{payload_dir}"},
                "policy": {"installation": "AVAILABLE", "authentication": "ON_INSTALL"},
                "category": "Developer Tools",
            }],
        })
    if name == "claude-code":
        write_json(plugin / ".claude-plugin/plugin.json", {k: v for k, v in identity.items() if k != "license"})
        write_json(release / ".claude-plugin/marketplace.json", {
            "name": "shipwright-local",
            "owner": identity["author"],
            "description": identity["description"],
            "plugins": [{"name": "shipwright", "source": "./", "version": version}],
        })
    if name == "cursor":
        write_json(plugin / ".cursor-plugin/plugin.json", identity | {
            "displayName": "Shipwright", "logo": "assets/shipwright-icon.svg", "skills": "./skills/",
        })
        write_json(release / ".cursor-plugin/marketplace.json", {
            "name": "shipwright-local",
            "owner": identity["author"],
            "metadata": {"description": identity["description"], "version": version},
            "plugins": [{"name": "shipwright", "source": "./", "description": identity["description"]}],
        })
    if name == "opencode":
        write_json(plugin / "opencode.json", {"skills": ["./skills"]})
        script(plugin, "scripts/build_opencode_index.py")
        normalize_lf(plugin / "skills/index.json")
        script(plugin, "scripts/build_opencode_index.py", "--check")
        catalog = json.loads((plugin / "skills/index.json").read_bytes())
        if {entry["name"] for entry in catalog["skills"]} != expected:
            raise ValueError("OpenCode catalog differs from the public skills")

    script(plugin, "scripts/check_distribution.py", "--root", str(plugin))
    write_json(plugin / "distribution.json", {
        "name": "shipwright", "version": version, "variant": name, "published": False,
        "source_commit": commit, "accepted_product_commit": PRODUCT,
        "skill_count": len(expected), "payload_sha256": sha(file_manifest(plugin)),
    })
    return release, plugin


def archive(release):
    target = release.with_suffix(release.suffix + ".zip")
    with ZipFile(target, "w") as output:
        for path in files(release):
            entry = ZipInfo(path.relative_to(release).as_posix())
            entry.create_system = 3
            entry.external_attr = (0o100755 if path.suffix == ".sh" else 0o100644) << 16
            output.writestr(entry, path.read_bytes())
    return target


def build(commit, output):
    if not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("--commit requires the full lowercase Git SHA")
    if git("rev-parse", f"{commit}^{{commit}}").decode().strip() != commit:
        raise ValueError("--commit must identify a commit")
    pinned_recipe = git("show", f"{commit}:packaging/build.py").replace(b"\r\n", b"\n")
    if pinned_recipe != Path(__file__).read_bytes().replace(b"\r\n", b"\n"):
        raise ValueError("Run the build recipe from the pinned commit")
    version = json.loads(git("show", f"{commit}:distribution.json"))["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Invalid release version (expected MAJOR.MINOR.PATCH)")
    catalog = json.loads(git("show", f"{commit}:skills/index.json"))["skills"]
    expected = {entry["name"] for entry in catalog}
    if not expected or len(expected) != len(catalog):
        raise ValueError("The committed public skill catalog is empty or contains duplicates")
    if output.exists():
        raise FileExistsError(f"Choose a new output directory: {output}")
    output.parent.mkdir(parents=True, exist_ok=True)

    with TemporaryDirectory(prefix="shipwright-build-", dir=output.parent) as temp:
        stage = Path(temp)
        source = stage / "source"
        archive_bytes = git("-c", "core.autocrlf=false", "-c", "core.eol=lf",
                            "archive", "--format=zip", commit, *PAYLOAD)
        with ZipFile(BytesIO(archive_bytes)) as tracked:
            tracked.extractall(source)
        if public_names(p.relative_to(source).as_posix() for p in files(source)) != expected:
            raise ValueError("The public skill set differs from the committed catalog")

        script(source, "scripts/build_opencode_index.py", "--check")
        strip_test_assets(source)
        script(source, "scripts/build_opencode_index.py")
        normalize_lf(source / "skills/index.json")
        script(source, "scripts/build_opencode_index.py", "--check")

        metadata = {}
        for name in HOSTS:
            release, plugin = build_host(stage, name, source, commit, version, expected)
            zip_path = archive(release)
            manifest = release.with_name(release.name + ".files.tsv")
            manifest.write_bytes(file_manifest(release))
            metadata[name] = {
                "tree": release.name, "plugin_root": plugin.relative_to(release).as_posix(),
                "files": len(files(release)), "file_manifest": manifest.name, "tree_sha256": sha(manifest.read_bytes()),
                "zip": zip_path.name, "zip_sha256": sha(zip_path.read_bytes()),
            }
        write_json(stage / "release.json", {
            "source_commit": commit, "accepted_product_commit": PRODUCT, "version": version,
            "public_skills": sorted(expected), "variants": metadata,
        })
        output.mkdir()
        for path in stage.iterdir():
            if path != source:
                path.rename(output / path.name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True, help="full SHA of the committed release source and recipe")
    parser.add_argument("--output", required=True, type=Path, help="new artifact directory")
    args = parser.parse_args()
    build(args.commit, args.output.resolve())


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
