"""Lock and argv tests without calling an agent or a scheduler."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("run_watch.py")
spec = importlib.util.spec_from_file_location("run_watch", SCRIPT)
watch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watch)


class WatchTests(unittest.TestCase):
    def test_same_repo_name_at_different_paths_has_distinct_key(self):
        with tempfile.TemporaryDirectory() as tmp:
            keys = []
            for folder in ("one", "two"):
                repo = Path(tmp) / folder / "same name"
                repo.mkdir(parents=True)
                subprocess.run(["git", "init", "-q", str(repo)], check=True)
                keys.append(watch.repo_identity(repo)[1])
            self.assertNotEqual(*keys)

    def test_live_lock_is_not_reclaimed_by_age_and_dead_owner_releases(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with watch.repository_lock(root, "repo") as acquired:
                self.assertTrue(acquired)
                os.utime(root / "repo.lock", (1, 1))
                code = "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); from run_watch import repository_lock;\nwith repository_lock(Path(sys.argv[2]), 'repo') as held: print(held)"
                child = subprocess.run([sys.executable, "-c", code, str(SCRIPT.parent), tmp], capture_output=True, text=True, check=True)
                self.assertEqual(child.stdout.strip(), "False")
            with watch.repository_lock(root, "repo") as acquired:
                self.assertTrue(acquired)

    def test_crashed_owner_does_not_leave_a_stale_lock(self):
        with tempfile.TemporaryDirectory() as tmp:
            code = "import os,sys; from pathlib import Path; sys.path.insert(0,sys.argv[1]); from run_watch import repository_lock;\nwith repository_lock(Path(sys.argv[2]), 'repo') as held: os._exit(0 if held else 1)"
            subprocess.run([sys.executable, "-c", code, str(SCRIPT.parent), tmp], check=True)
            with watch.repository_lock(Path(tmp), "repo") as acquired:
                self.assertTrue(acquired)

    def test_dry_run_keeps_space_path_and_selected_host(self):
        with tempfile.TemporaryDirectory(prefix="watch space ") as tmp:
            subprocess.run(["git", "init", "-q", tmp], check=True)
            for host in watch.HOST_ARGS:
                done = subprocess.run([sys.executable, str(SCRIPT), "--repo", tmp, "--host", host, "--dry-run"],
                                      capture_output=True, text=True, check=True)
                value = json.loads(done.stdout)
                self.assertEqual(value["repo"], str(Path(tmp).resolve()))
                self.assertEqual(value["argv"][0], host)
                self.assertEqual(value["argv"][-1], watch.PROMPT)


if __name__ == "__main__":
    unittest.main()
