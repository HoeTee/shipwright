"""Use isolated Git history; no operations touch the caller's repository."""
import importlib.util
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("check_scope", Path(__file__).with_name("check_scope.py"))
scope = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scope)


class ScopeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name)
        self.git("init", "-q")
        self.git("config", "user.name", "Scope test")
        self.git("config", "user.email", "scope@example.invalid")
        (self.repo / "allowed.txt").write_text("base")
        self.git("add", ".")
        self.git("commit", "-qm", "base")
        self.base = self.git("rev-parse", "HEAD")

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.repo), *args], capture_output=True,
                              text=True, check=True, env=dict(os.environ, GIT_CONFIG_NOSYSTEM="1")).stdout.strip()

    def test_committed_outside_file_is_visible_in_clean_worktree(self):
        (self.repo / "outside file.txt").write_text("outside")
        self.git("add", ".")
        self.git("commit", "-qm", "candidate")
        self.assertEqual(self.git("status", "--porcelain"), "")
        _, _, paths = scope.changed_paths(self.repo, self.base, "HEAD")
        self.assertEqual(paths, ["outside file.txt"])
        self.assertFalse(scope.allowed(paths[0], ["allowed.txt"]))

    def test_staged_unstaged_untracked_deleted_and_renamed(self):
        self.git("mv", "allowed.txt", "renamed file.txt")
        (self.repo / "renamed file.txt").write_text("unstaged")
        (self.repo / "untracked.txt").write_text("new")
        _, _, paths = scope.changed_paths(self.repo, self.base, "HEAD")
        self.assertEqual(paths, ["allowed.txt", "renamed file.txt", "untracked.txt"])

    def test_staged_change_is_visible_even_if_unstaged_reverts_it(self):
        (self.repo / "allowed.txt").write_text("staged")
        self.git("add", ".")
        (self.repo / "allowed.txt").write_text("base")
        self.assertEqual(scope.changed_paths(self.repo, self.base, "HEAD")[2], ["allowed.txt"])

    def test_missing_baseline_and_moved_candidate_fail(self):
        with self.assertRaises(ValueError):
            scope.changed_paths(self.repo, "missing", "HEAD")
        self.git("commit", "--allow-empty", "-qm", "new head")
        with self.assertRaises(ValueError):
            scope.changed_paths(self.repo, self.base, self.base)

    def test_in_scope_directory_does_not_match_sibling_prefix(self):
        self.assertTrue(scope.allowed("src/a.py", ["src/"]))
        self.assertFalse(scope.allowed("src-extra/a.py", ["src/"]))


if __name__ == "__main__":
    unittest.main()
