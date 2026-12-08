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

spec = importlib.util.spec_from_file_location("check_scope", Path(__file__).with_name("check_scope.py"))
scope = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scope)

SHA = "1" * 40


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

    def test_directory_allow_entry_without_trailing_slash_matches_only_its_contents(self):
        self.assertTrue(scope.allowed("internal/server", ["internal/server"]))
        self.assertTrue(scope.allowed("internal/server/app.py", ["internal/server"]))
        self.assertTrue(scope.allowed("internal/server/sub/deep.go", ["internal/server"]))
        self.assertFalse(scope.allowed("internal/server2/app.py", ["internal/server"]))
        self.assertFalse(scope.allowed("internal/serve/app.py", ["internal/server"]))
        self.assertFalse(scope.allowed("internal", ["internal/server"]))

    def test_literal_file_and_glob_entries_keep_their_meaning(self):
        self.assertTrue(scope.allowed("allowed.txt", ["allowed.txt"]))
        self.assertFalse(scope.allowed("outside file.txt", ["allowed.txt"]))
        self.assertTrue(scope.allowed("internal/server/app.py", ["internal/server/*.py"]))
        self.assertFalse(scope.allowed("internal/server/app.go", ["internal/server/*.py"]))
        self.assertTrue(scope.allowed("internal/server2/app.py", ["internal/server?/*.py"]))
        self.assertTrue(scope.allowed("internal/server/app.py", ["*.py"]))
        self.assertFalse(scope.allowed("internal/server/app.py", ["[a-z]pp.py"]))

    def run_scope(self, *allow):
        argv = ["check_scope.py", "--repo", str(self.repo), "--baseline", self.base, "--candidate", "HEAD"]
        for entry in allow:
            argv.extend(("--allow", entry))
        output = io.StringIO()
        with patch.object(sys, "argv", argv), contextlib.redirect_stdout(output):
            return scope.main(), json.loads(output.getvalue())

    def test_cli_directory_allow_entry_matches_files_inside_and_rejects_sibling_prefix(self):
        for name in ("internal/server/app.py", "internal/server2/app.py"):
            (self.repo / name).parent.mkdir(parents=True)
            (self.repo / name).write_text("x")
        self.git("add", ".")
        self.git("commit", "-qm", "candidate")
        code, result = self.run_scope("internal/server")
        self.assertEqual((code, result["outside_scope"]), (1, ["internal/server2/app.py"]))
        code, result = self.run_scope("internal/server", "internal/server2")
        self.assertEqual((code, result["outside_scope"]), (0, []))
        code, result = self.run_scope("internal/server/")
        self.assertEqual((code, result["outside_scope"]), (1, ["internal/server2/app.py"]))
        code, result = self.run_scope("internal")
        self.assertEqual((code, result["outside_scope"]), (0, []))

    def test_cli_rejects_absolute_drive_and_parent_entries(self):
        for entry in ("/etc/passwd", "\\share\\repo", "C:/foo", "D:\\foo", "..", "internal/../server"):
            code, result = self.run_scope(entry)
            self.assertEqual((code, result), (2, {"error": "scope entries must stay relative to the repository"}), entry)


class CrossHostGitTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name) / "wt1"
        self.repo.mkdir()
        (self.repo / ".git").write_text("gitdir: C:/repo/.git/worktrees/wt1\n", encoding="utf-8")

    def test_is_wsl_requires_a_microsoft_kernel_outside_windows(self):
        for text, expected in (("Linux version 6.18.33.2-microsoft-standard-WSL2 (root@x) #1 SMP\n", True),
                               ("Linux version 6.1.0 (gcc) #1\n", False), ("MICROSOFT\n", True)):
            pointer = Mock()
            pointer.read_text.return_value = text
            with patch.object(scope, "os", SimpleNamespace(name="posix")), patch.object(scope, "Path", return_value=pointer):
                self.assertIs(scope.is_wsl(), expected, text)
        pointer = Mock()
        pointer.read_text.side_effect = OSError
        with patch.object(scope, "os", SimpleNamespace(name="posix")), patch.object(scope, "Path", return_value=pointer):
            self.assertFalse(scope.is_wsl())
        with patch.object(scope, "os", SimpleNamespace(name="nt")), patch.object(scope, "Path") as path:
            self.assertFalse(scope.is_wsl())
            path.assert_not_called()

    def test_windows_gitdir_is_detected_only_in_wsl(self):
        cases = {"gitdir: C:/repo/.git/worktrees/wt1\n": True, "gitdir: C:\\repo\\.git\\worktrees\\wt1\n": True,
                 "gitdir: /home/u/repo/.git/worktrees/wt1\n": False, "gitdir: /mnt/c/repo/.git/worktrees/wt1\n": False}
        with patch.object(scope, "is_wsl", return_value=True):
            for text, expected in cases.items():
                (self.repo / ".git").write_text(text, encoding="utf-8")
                self.assertIs(scope.needs_windows_git(self.repo), expected, text)
            (self.repo / ".git").unlink()
            (self.repo / ".git").mkdir()
            self.assertFalse(scope.needs_windows_git(self.repo))
            (self.repo / ".git").rmdir()
            self.assertFalse(scope.needs_windows_git(self.repo))
        (self.repo / ".git").write_text("gitdir: C:/repo/.git/worktrees/wt1\n", encoding="utf-8")
        with patch.object(scope, "is_wsl", return_value=False):
            self.assertFalse(scope.needs_windows_git(self.repo))

    def test_wslpath_converts_when_available_and_the_drive_rule_is_the_fallback(self):
        with patch.object(scope.shutil, "which", return_value="/usr/bin/wslpath"), patch.object(scope.subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess((), 0, "C:\\Users\\x\\wt\r\n", "")
            self.assertEqual(scope.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
            run.assert_called_once_with(["/usr/bin/wslpath", "-w", "/mnt/c/Users/x/wt"],
                                        stdin=subprocess.DEVNULL, capture_output=True, text=True)
            run.return_value = subprocess.CompletedProcess((), 1, "", "wslpath failed")
            self.assertEqual(scope.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
        with patch.object(scope.shutil, "which", return_value=None):
            self.assertEqual(scope.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
            self.assertEqual(scope.to_windows_path("/mnt/d"), "D:\\")
            with self.assertRaises(ValueError):
                scope.to_windows_path(PurePosixPath("/home/u/repo"))

    def test_git_exe_comes_from_path_or_the_standard_install(self):
        with patch.object(scope.shutil, "which", return_value="/mnt/c/Program Files/Git/cmd/git.exe"):
            self.assertEqual(scope.resolve_git_exe(), "/mnt/c/Program Files/Git/cmd/git.exe")
        for present, expected in ((True, scope.GIT_EXE_FALLBACK), (False, None)):
            with patch.object(scope.shutil, "which", return_value=None), patch.object(Path, "is_file", return_value=present):
                self.assertEqual(scope.resolve_git_exe(), expected)

    def test_wsl_worktree_pointing_at_a_windows_drive_uses_git_exe(self):
        with patch.object(scope, "is_wsl", return_value=True), \
             patch.object(scope, "resolve_git_exe", return_value="git.exe"), \
             patch.object(scope, "to_windows_path", return_value="C:\\worktrees\\wt1") as convert, \
             patch.object(scope.subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess((), 0, b"abc\r\n", b"")
            self.assertEqual(scope.git(self.repo, "rev-parse", "HEAD"), b"abc\r\n")
            self.assertEqual(scope.commit(self.repo, "HEAD"), "abc")
        self.assertEqual([call.args[0] for call in run.call_args_list], [
            ["git.exe", "-C", "C:\\worktrees\\wt1", "rev-parse", "HEAD"],
            ["git.exe", "-C", "C:\\worktrees\\wt1", "rev-parse", "--verify", "--end-of-options", "HEAD^{commit}"]])
        for call in run.call_args_list:
            self.assertEqual(call.kwargs, {"stdin": subprocess.DEVNULL, "capture_output": True})
        self.assertEqual(convert.call_count, 2)

    def test_linux_worktree_keeps_the_native_git(self):
        (self.repo / ".git").write_text("gitdir: /home/u/repo/.git/worktrees/wt1\n", encoding="utf-8")
        with patch.object(scope, "is_wsl", return_value=True), patch.object(scope.subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess((), 0, b"", b"")
            scope.git(self.repo, "status", "--porcelain")
        run.assert_called_once_with(["git", "-C", str(self.repo), "status", "--porcelain"],
                                    stdin=subprocess.DEVNULL, capture_output=True)

    def test_missing_git_exe_for_a_windows_worktree_fails_closed(self):
        with patch.object(scope, "is_wsl", return_value=True), patch.object(scope, "resolve_git_exe", return_value=None), \
             patch.object(scope.subprocess, "run") as run:
            with self.assertRaisesRegex(ValueError, "git.exe"):
                scope.git(self.repo, "rev-parse", "HEAD")
        run.assert_not_called()

    def test_changed_paths_strip_carriage_returns_from_git_exe_output(self):
        outputs = {("rev-parse", "--verify", "--end-of-options", "HEAD^{commit}"): f"{SHA}\r\n".encode(),
                   ("diff", "--name-only", "--no-renames", "-z", SHA, SHA, "--"): b"internal/server/app.py\0",
                   ("diff", "--cached", "--name-only", "--no-renames", "-z", SHA, "--"): b"",
                   ("diff", "--name-only", "--no-renames", "-z", "--"): b"",
                   ("ls-files", "--others", "--exclude-standard", "-z"): b"internal/server/new.py\0"}
        with patch.object(scope, "is_wsl", return_value=True), \
             patch.object(scope, "resolve_git_exe", return_value="git.exe"), \
             patch.object(scope, "to_windows_path", return_value="C:\\worktrees\\wt1"), \
             patch.object(scope.subprocess, "run") as run:
            run.side_effect = lambda command, **options: subprocess.CompletedProcess(command, 0, outputs[tuple(command[3:])], b"")
            self.assertEqual(scope.changed_paths(self.repo, "HEAD", "HEAD"),
                             (SHA, SHA, ["internal/server/app.py", "internal/server/new.py"]))
        self.assertEqual(run.call_count, 7)
        for call in run.call_args_list:
            self.assertEqual(call.args[0][:3], ["git.exe", "-C", "C:\\worktrees\\wt1"])
            self.assertEqual(call.kwargs, {"stdin": subprocess.DEVNULL, "capture_output": True})


if __name__ == "__main__":
    unittest.main()
