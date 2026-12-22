"""Verify packaging/build.py excludes test assets cleanly from all host packages."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("packaging_build", ROOT / "packaging" / "build.py")
assert SPEC is not None and SPEC.loader is not None
build_mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(build_mod)


class PackagingFilterUnitTests(unittest.TestCase):
    def test_is_test_asset_matches_required_patterns(self):
        positives = [
            "scripts/test_check_local_landing.py",
            "test_root.py",
            "skills/shipwright-setup/test_resolve_models.py",
            "skills/shipwright-prove-create/scripts/statechart/test/ConfigOracle.java",
            "skills/shipwright-prove-create/scripts/statechart/test/charts/Braces.mmd",
            "tests/wave1/test_packaging_filter.py",
            "skills/foo/tests/fixture.json",
            "scripts/__pycache__/delivery_gate.cpython-311.pyc",
            "scripts/orphan.pyc",
            "skills/shipwright-autopilot/scripts/check-plan.test.ts",
            "skills/shipwright-ship/scripts/watch-pr/cli.test.ts",
            "skills/shipwright-ship/scripts/watch-pr/fakes.test-helper.ts",
            "skills/shipwright-ship/scripts/watch-pr/types.compile.ts",
            "scripts/helper.test.js",
            "scripts/helper.test.mjs",
        ]
        for rel in positives:
            with self.subTest(rel=rel):
                self.assertTrue(build_mod.is_test_asset(rel))

    def test_is_test_asset_preserves_runtime_and_skill_files(self):
        negatives = [
            "",
            ".",
            "README.md",
            "LICENSE",
            "skills/shipwright-test/SKILL.md",
            "skills/shipwright-test/references/testing.md",
            "scripts/check_distribution.py",
            "scripts/build_opencode_index.py",
            "scripts/contest_runner.py",
            "scripts/my_test_helper.py",
            "scripts/test_runner.sh",
            "skills/shipwright-ship/scripts/watch-pr/cli.ts",
            "skills/shipwright-prove-create/scripts/statechart/testing/helper.ts",
            "skills/index.json",
        ]
        for rel in negatives:
            with self.subTest(rel=rel):
                self.assertFalse(build_mod.is_test_asset(rel))

    def test_strip_test_assets_removes_files_and_emptied_dirs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            keep = root / "skills" / "shipwright-test" / "SKILL.md"
            keep.parent.mkdir(parents=True)
            keep.write_text("# Keep\n", encoding="utf-8")

            nested_test = root / "skills" / "demo" / "test" / "fixtures" / "sample.txt"
            nested_test.parent.mkdir(parents=True)
            nested_test.write_text("fixture\n", encoding="utf-8")

            sibling_test = root / "scripts" / "test_demo.py"
            sibling_keep = root / "scripts" / "demo.py"
            sibling_test.parent.mkdir(parents=True)
            sibling_test.write_text("pass\n", encoding="utf-8")
            sibling_keep.write_text("pass\n", encoding="utf-8")

            build_mod.strip_test_assets(root)

            self.assertTrue(keep.is_file())
            self.assertTrue(sibling_keep.is_file())
            self.assertFalse(sibling_test.exists())
            self.assertFalse((root / "skills" / "demo").exists())


class PackagingBuildIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="shipwright-pkg-filter-test-")
        cls.addClassCleanup(cls._tmp.cleanup)
        cls.out_dir = Path(cls._tmp.name) / "release"
        cls.head = subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True
        ).strip()
        proc = subprocess.run(
            [
                sys.executable,
                "-B",
                str(ROOT / "packaging" / "build.py"),
                "--commit",
                cls.head,
                "--output",
                str(cls.out_dir),
            ],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            raise AssertionError(
                f"packaging/build.py failed (rc={proc.returncode}):\n"
                f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
            )
        cls.release = json.loads((cls.out_dir / "release.json").read_text(encoding="utf-8"))

    def _plugin_roots(self):
        roots = {}
        for host in build_mod.HOSTS:
            variant = self.release["variants"][host]
            tree = self.out_dir / variant["tree"]
            plugin_root = (tree / variant["plugin_root"]).resolve()
            roots[host] = (tree, plugin_root, self.out_dir / variant["zip"])
        return roots

    def test_zero_test_assets_and_empty_dirs_in_all_host_trees_and_zips(self):
        for host, (tree, _plugin_root, zip_path) in self._plugin_roots().items():
            with self.subTest(host=host):
                leaked_files = [
                    p.relative_to(tree).as_posix()
                    for p in build_mod.files(tree)
                    if build_mod.is_test_asset(p.relative_to(tree).as_posix())
                ]
                self.assertEqual(leaked_files, [], f"{host} tree contains test assets: {leaked_files}")

                empty_dirs = [
                    d.relative_to(tree).as_posix()
                    for d in tree.rglob("*")
                    if d.is_dir() and not any(d.iterdir())
                ]
                self.assertEqual(empty_dirs, [], f"{host} tree contains empty dirs: {empty_dirs}")

                with ZipFile(zip_path, "r") as zf:
                    leaked_zip = [name for name in zf.namelist() if build_mod.is_test_asset(name)]
                self.assertEqual(leaked_zip, [], f"{host} zip contains test assets: {leaked_zip}")

    def test_all_55_public_skills_present(self):
        expected_skills = set(self.release["public_skills"])
        self.assertEqual(len(expected_skills), 55)
        for host, (_tree, plugin_root, _zip_path) in self._plugin_roots().items():
            with self.subTest(host=host):
                found = build_mod.public_names(
                    p.relative_to(plugin_root).as_posix() for p in build_mod.files(plugin_root)
                )
                self.assertEqual(found, expected_skills)

    def test_skills_index_json_entries_exist_and_use_lf_in_all_hosts(self):
        expected_skills = set(self.release["public_skills"])
        for host, (_tree, plugin_root, _zip_path) in self._plugin_roots().items():
            with self.subTest(host=host):
                index_path = plugin_root / "skills" / "index.json"
                raw = index_path.read_bytes()
                self.assertNotIn(b"\r\n", raw, f"{host} skills/index.json contains CRLF")
                catalog = json.loads(raw.decode("utf-8"))
                names = {entry["name"] for entry in catalog["skills"]}
                self.assertEqual(names, expected_skills)
                for entry in catalog["skills"]:
                    for rel in entry["files"]:
                        target = plugin_root / "skills" / entry["name"] / rel
                        self.assertTrue(
                            target.is_file(),
                            f"{host} skills/index.json references missing file: {entry['name']}/{rel}",
                        )
                        self.assertFalse(
                            build_mod.is_test_asset(f"skills/{entry['name']}/{rel}"),
                            f"{host} skills/index.json references test asset: {entry['name']}/{rel}",
                        )
                check = subprocess.run(
                    [sys.executable, "-B", str(plugin_root / "scripts" / "build_opencode_index.py"), "--check"],
                    cwd=plugin_root,
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(check.returncode, 0, check.stderr)

    def test_check_distribution_reports_zero_missing_on_all_hosts(self):
        for host, (_tree, plugin_root, _zip_path) in self._plugin_roots().items():
            with self.subTest(host=host):
                proc = subprocess.run(
                    [
                        sys.executable,
                        "-B",
                        str(plugin_root / "scripts" / "check_distribution.py"),
                        "--root",
                        str(plugin_root),
                    ],
                    cwd=plugin_root,
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(proc.returncode, 0, proc.stderr)
                payload = json.loads(proc.stdout)
                self.assertEqual(payload["missing"], [])


if __name__ == "__main__":
    unittest.main()
