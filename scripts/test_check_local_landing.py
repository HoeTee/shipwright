"""Use isolated Git history; no operations touch the caller's repository."""
import contextlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path, PurePosixPath
from types import SimpleNamespace
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("check_local_landing", Path(__file__).with_name("check_local_landing.py"))
landing = importlib.util.module_from_spec(spec)
spec.loader.exec_module(landing)

BEFORE, CANDIDATE = "1" * 40, "2" * 40
GIT_EXE_PREFIX = ["git.exe", "--no-optional-locks", "-C", "C:\\worktrees\\wt1"]


class LandingTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.stage = Path(self.temp.name)
        self.destination = self.stage / "destination"
        self.destination.mkdir()
        self.git(self.destination, "init", "-q", "--initial-branch=main")
        self.git(self.destination, "config", "user.name", "Landing test")
        self.git(self.destination, "config", "user.email", "landing@example.invalid")
        (self.destination / "product.txt").write_text("before\n")
        self.git(self.destination, "add", ".")
        self.git(self.destination, "commit", "-qm", "base")
        self.before = self.git(self.destination, "rev-parse", "HEAD")
        self.candidate = self.deliver("feature")

    def git(self, worktree, *args):
        return subprocess.run(["git", "-C", str(worktree), *args], capture_output=True, text=True, check=True,
                              env=dict(os.environ, GIT_CONFIG_NOSYSTEM="1")).stdout.strip()

    def deliver(self, branch):
        worktree = self.stage / branch
        self.git(self.destination, "worktree", "add", "-q", "-b", branch, str(worktree), self.before)
        (worktree / f"{branch}.txt").write_text(branch + "\n")
        self.git(worktree, "add", ".")
        self.git(worktree, "commit", "-qm", f"Deliver {branch}")
        return self.git(worktree, "rev-parse", "HEAD")

    def verify(self, destination=None, branch="main", landed=None, required=()):
        return landing.check(destination or self.destination, branch, self.before, self.candidate,
                             landed or self.candidate, required)

    def test_verified_landing_reports_the_merged_head(self):
        self.git(self.destination, "merge", "-q", "--ff-only", self.candidate)
        self.assertEqual(self.verify(), {"verified": True, "worktree": str(self.destination.resolve()), "branch": "main",
                                         "before": self.before, "candidate": self.candidate, "head": self.candidate,
                                         "checked_paths": 1, "required_commits": []})
        self.assertEqual(self.verify(required=(self.candidate, self.candidate))["required_commits"], [self.candidate])

    def test_missing_required_commit_is_rejected(self):
        self.git(self.destination, "merge", "-q", "--ff-only", self.candidate)
        parallel = self.deliver("parallel")
        result = self.verify(required=(self.candidate, parallel))
        self.assertEqual(result, {"verified": False, "reason": "required_commits_missing",
                                  "head": self.candidate, "missing_commits": [parallel]})

    def test_dirty_stale_and_missing_landed_files_are_rejected(self):
        self.git(self.destination, "merge", "-q", "--ff-only", self.candidate)
        (self.destination / "feature.txt").write_text("stale build input\n")
        mismatch = {"verified": False, "reason": "destination_files_mismatch", "paths": ["feature.txt"]}
        self.assertEqual(self.verify(), mismatch)
        self.git(self.destination, "add", "feature.txt")
        self.assertEqual(self.verify(), mismatch)
        self.git(self.destination, "restore", "--staged", "feature.txt")
        (self.destination / "feature.txt").unlink()
        self.assertEqual(self.verify(), mismatch)
        self.git(self.destination, "checkout", "-q", "--", "feature.txt")
        (self.destination / "notes.txt").write_text("unrelated user notes\n")
        self.assertTrue(self.verify()["verified"])

    def test_branch_head_root_and_lineage_mismatches_are_rejected(self):
        self.git(self.destination, "merge", "-q", "--ff-only", self.candidate)
        self.assertEqual(self.verify(branch="feature"), {"verified": False, "reason": "destination_branch_mismatch"})
        self.assertEqual(self.verify(landed=self.before),
                         {"verified": False, "reason": "destination_head_mismatch", "head": self.candidate})
        (self.destination / "sub").mkdir()
        self.assertEqual(self.verify(destination=self.destination / "sub"),
                         {"verified": False, "reason": "destination_is_not_worktree_root"})
        self.assertEqual(self.verify(destination=self.stage / "feature"),
                         {"verified": False, "reason": "destination_branch_mismatch"})
        self.git(self.destination, "merge", "-q", "--no-edit", self.deliver("parallel"))
        landed = self.git(self.destination, "rev-parse", "HEAD")
        self.assertEqual(landing.check(self.destination, "main", self.before, self.deliver("divergent"), landed),
                         {"verified": False, "reason": "destination_lineage_mismatch", "head": landed})

    def test_explicit_destination_and_full_pins_are_required(self):
        self.assertEqual(landing.check(Path("destination"), "main", self.before, self.candidate, self.candidate),
                         {"verified": False, "reason": "explicit_destination_required"})
        self.assertEqual(self.verify(branch=""), {"verified": False, "reason": "explicit_destination_required"})
        for short in ((self.before[:7], self.candidate, self.candidate), (self.before, self.candidate, "HEAD")):
            self.assertEqual(landing.check(self.destination, "main", *short), {"verified": False, "reason": "full_commit_pins_required"})
        self.assertEqual(self.verify(required=(self.candidate[:7],)), {"verified": False, "reason": "full_commit_pins_required"})

    def test_cli_keeps_the_json_schema_and_exit_codes(self):
        script = Path(__file__).with_name("check_local_landing.py")
        base = [sys.executable, "-B", str(script), "--destination", str(self.destination), "--before", self.before,
                "--candidate", self.candidate]
        result = subprocess.run([*base, "--branch", "main"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(json.loads(result.stdout), {"verified": False, "reason": "destination_head_mismatch", "head": self.before})
        self.git(self.destination, "merge", "-q", "--ff-only", self.candidate)
        result = subprocess.run([*base, "--branch", "main", "--require-ancestor", self.candidate], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {"verified": True, "worktree": str(self.destination.resolve()), "branch": "main",
                                                     "before": self.before, "candidate": self.candidate, "head": self.candidate,
                                                     "checked_paths": 1, "required_commits": [self.candidate]})
        result = subprocess.run([*base, "--branch", "feature"], capture_output=True, text=True)
        self.assertEqual((result.returncode, json.loads(result.stdout)), (1, {"verified": False, "reason": "destination_branch_mismatch"}))
        result = subprocess.run([sys.executable, "-B", str(script), "--destination", str(self.stage / "missing"), "--branch", "main",
                                 "--before", self.before, "--candidate", self.candidate], capture_output=True, text=True)
        self.assertEqual((result.returncode, json.loads(result.stdout)), (1, {"verified": False, "reason": "destination_could_not_be_checked"}))


class CrossHostGitTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.worktree = Path(self.temp.name) / "wt1"
        self.worktree.mkdir()
        (self.worktree / ".git").write_text("gitdir: C:/repo/.git/worktrees/wt1\n", encoding="utf-8")
        (self.worktree / "feature.txt").write_text("feature\n", encoding="utf-8")

    def canned(self, command, **options):
        outputs = {("rev-parse", "--show-toplevel"): b"C:/worktrees/wt1\r\n",
                   ("branch", "--show-current"): b"main\r\n",
                   ("rev-parse", "HEAD"): f"{CANDIDATE}\r\n".encode(),
                   ("merge-base", "--is-ancestor", BEFORE, CANDIDATE): b"",
                   ("merge-base", "--is-ancestor", CANDIDATE, CANDIDATE): b"",
                   ("merge-base", BEFORE, CANDIDATE): f"{BEFORE}\r\n".encode(),
                   ("diff", "--no-renames", "--name-only", "-z", BEFORE, CANDIDATE): b"feature.txt\0",
                   ("diff", "--no-renames", "--name-only", "-z", BEFORE, BEFORE): b"",
                   ("diff", "--no-renames", "--name-only", "-z"): b"",
                   ("diff", "--cached", "--no-renames", "--name-only", "-z", CANDIDATE): b"",
                   ("ls-tree", "-r", "-t", "--name-only", "-z", CANDIDATE): b"feature.txt\0",
                   ("ls-files", "-v", "-z"): b"H feature.txt\0"}
        return outputs[tuple(command[4:])]

    def test_is_wsl_requires_a_microsoft_kernel_outside_windows(self):
        for text, expected in (("Linux version 6.18.33.2-microsoft-standard-WSL2 (root@x) #1 SMP\n", True),
                               ("Linux version 6.1.0 (gcc) #1\n", False)):
            pointer = Mock()
            pointer.read_text.return_value = text
            with patch.object(landing, "os", SimpleNamespace(name="posix")), patch.object(landing, "Path", return_value=pointer):
                self.assertIs(landing.is_wsl(), expected, text)
        with patch.object(landing, "os", SimpleNamespace(name="nt")):
            self.assertFalse(landing.is_wsl())

    def test_windows_gitdir_is_detected_only_in_wsl(self):
        cases = {"gitdir: C:/repo/.git/worktrees/wt1\n": True, "gitdir: C:\\repo\\.git\\worktrees\\wt1\n": True,
                 "gitdir: /home/u/repo/.git/worktrees/wt1\n": False, "gitdir: /mnt/c/repo/.git/worktrees/wt1\n": False}
        with patch.object(landing, "is_wsl", return_value=True):
            for text, expected in cases.items():
                (self.worktree / ".git").write_text(text, encoding="utf-8")
                self.assertIs(landing.needs_windows_git(self.worktree), expected, text)
            (self.worktree / ".git").unlink()
            (self.worktree / ".git").mkdir()
            self.assertFalse(landing.needs_windows_git(self.worktree))
            (self.worktree / ".git").rmdir()
            self.assertFalse(landing.needs_windows_git(self.worktree))
        (self.worktree / ".git").write_text("gitdir: C:/repo/.git/worktrees/wt1\n", encoding="utf-8")
        with patch.object(landing, "is_wsl", return_value=False):
            self.assertFalse(landing.needs_windows_git(self.worktree))

    def test_drive_paths_convert_between_wsl_and_windows(self):
        with patch.object(landing.shutil, "which", return_value=None):
            self.assertEqual(landing.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
            self.assertEqual(landing.to_windows_path("/mnt/d"), "D:\\")
            self.assertEqual(landing.from_windows_path("C:/Users/x/wt"), "/mnt/c/Users/x/wt")
            self.assertEqual(landing.from_windows_path("C:\\Users\\x\\wt\r\n"), "/mnt/c/Users/x/wt")
            self.assertEqual(landing.from_windows_path("D:"), "/mnt/d/")
            self.assertEqual(landing.from_windows_path(landing.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt"))),
                             "/mnt/c/Users/x/wt")
            with self.assertRaises(ValueError):
                landing.to_windows_path(PurePosixPath("/home/u/repo"))
            with self.assertRaises(ValueError):
                landing.from_windows_path("//wsl.localhost/Ubuntu/home/u/repo")

    def test_wslpath_converts_when_available_and_the_drive_rule_is_the_fallback(self):
        with patch.object(landing.shutil, "which", return_value="/usr/bin/wslpath"), patch.object(landing.subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess((), 0, "C:\\Users\\x\\wt\r\n", "")
            self.assertEqual(landing.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
            run.assert_called_once_with(["/usr/bin/wslpath", "-w", "/mnt/c/Users/x/wt"],
                                        stdin=subprocess.DEVNULL, capture_output=True, text=True)
            run.return_value = subprocess.CompletedProcess((), 1, "", "wslpath failed")
            self.assertEqual(landing.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
        with patch.object(landing.shutil, "which", return_value=None):
            self.assertEqual(landing.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")

    def test_git_exe_comes_from_path_or_the_standard_install(self):
        with patch.object(landing.shutil, "which", return_value="/mnt/c/Program Files/Git/cmd/git.exe"):
            self.assertEqual(landing.resolve_git_exe(), "/mnt/c/Program Files/Git/cmd/git.exe")
        for present, expected in ((True, landing.GIT_EXE_FALLBACK), (False, None)):
            with patch.object(landing.shutil, "which", return_value=None), patch.object(Path, "is_file", return_value=present):
                self.assertEqual(landing.resolve_git_exe(), expected)

    def test_git_exe_root_output_is_compared_after_converting_it_back(self):
        destination = self.worktree.resolve()
        convert = lambda text: str(destination) if text == "C:/worktrees/wt1" else "/mnt/c/elsewhere"
        with patch.object(landing, "is_wsl", return_value=True), \
             patch.object(landing, "resolve_git_exe", return_value="git.exe"), \
             patch.object(landing, "to_windows_path", return_value="C:\\worktrees\\wt1") as convert_out, \
             patch.object(landing, "from_windows_path", side_effect=convert) as convert_back, \
             patch.object(landing.subprocess, "check_output", side_effect=self.canned) as run:
            result = landing.check(self.worktree, "main", BEFORE, CANDIDATE, CANDIDATE, [CANDIDATE])
        self.assertEqual(result, {"verified": True, "worktree": str(destination), "branch": "main", "before": BEFORE,
                                  "candidate": CANDIDATE, "head": CANDIDATE, "checked_paths": 1, "required_commits": [CANDIDATE]})
        convert_out.assert_called_once_with(destination)
        convert_back.assert_called_once_with("C:/worktrees/wt1")
        self.assertEqual(run.call_count, 13)
        for call in run.call_args_list:
            self.assertEqual(call.args[0][:4], GIT_EXE_PREFIX)
            self.assertEqual(call.kwargs, {"stdin": subprocess.DEVNULL, "stderr": subprocess.PIPE})

    def test_git_exe_root_pointing_elsewhere_is_not_the_destination(self):
        with patch.object(landing, "is_wsl", return_value=True), \
             patch.object(landing, "resolve_git_exe", return_value="git.exe"), \
             patch.object(landing, "to_windows_path", return_value="C:\\worktrees\\wt1"), \
             patch.object(landing.subprocess, "check_output", return_value=b"C:/other/wt\r\n") as run:
            result = landing.check(self.worktree, "main", BEFORE, CANDIDATE, CANDIDATE)
        self.assertEqual(result, {"verified": False, "reason": "destination_is_not_worktree_root"})
        run.assert_called_once_with([*GIT_EXE_PREFIX, "rev-parse", "--show-toplevel"],
                                    stdin=subprocess.DEVNULL, stderr=subprocess.PIPE)

    def test_missing_git_exe_for_a_windows_worktree_fails_closed(self):
        with patch.object(landing, "is_wsl", return_value=True), patch.object(landing, "resolve_git_exe", return_value=None), \
             patch.object(landing.subprocess, "check_output") as run:
            with self.assertRaisesRegex(ValueError, "git.exe"):
                landing.check(self.worktree, "main", BEFORE, CANDIDATE, CANDIDATE)
        run.assert_not_called()
        argv = ["check_local_landing.py", "--destination", str(self.worktree), "--branch", "main",
                "--before", BEFORE, "--candidate", CANDIDATE]
        output = io.StringIO()
        with patch.object(sys, "argv", argv), patch.object(landing, "is_wsl", return_value=True), \
             patch.object(landing, "resolve_git_exe", return_value=None), contextlib.redirect_stdout(output):
            code = landing.main()
        self.assertEqual((code, json.loads(output.getvalue())), (1, {"verified": False, "reason": "destination_could_not_be_checked"}))


if __name__ == "__main__":
    unittest.main()
