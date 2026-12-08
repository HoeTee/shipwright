"""Use isolated Git history; no operations touch the caller's repository."""
import contextlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path, PurePosixPath
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.dont_write_bytecode = True

spec = importlib.util.spec_from_file_location("cleanup_merged_worktrees", Path(__file__).with_name("cleanup_merged_worktrees.py"))
cleanup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cleanup)

SCRIPT = Path(__file__).with_name("cleanup_merged_worktrees.py")
ENV = dict(os.environ, GIT_CONFIG_NOSYSTEM="1", PYTHONDONTWRITEBYTECODE="1")
LANDED, WT_HEAD = "1" * 40, "2" * 40
GIT_EXE_PREFIX = ["git.exe", "--no-optional-locks", "-C"]
PORCELAIN = f"worktree C:/repo\nHEAD {LANDED}\nbranch refs/heads/main\n\nworktree C:/repo-wt/wt1\nHEAD {WT_HEAD}\nbranch refs/heads/alpha\n\n"
TRANSIENT = "warning: failed to delete 'wt': Permission denied"


class WorktreeCleanupTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.stage = Path(self.temp.name)
        self.destination = self.stage / "destination"
        self.destination.mkdir()
        self.git(self.destination, "init", "-q", "--initial-branch=main")
        self.git(self.destination, "config", "user.name", "Cleanup test")
        self.git(self.destination, "config", "user.email", "cleanup@example.invalid")
        (self.destination / "product.txt").write_text("base\n")
        self.git(self.destination, "add", ".")
        self.git(self.destination, "commit", "-qm", "base")

    def git(self, worktree, *args):
        return subprocess.run(["git", "-C", str(worktree), *args], capture_output=True, text=True, encoding="utf-8",
                              check=True, env=ENV).stdout.strip()

    def worker(self, name, merge=True):
        worktree = self.stage / name
        self.git(self.destination, "worktree", "add", "-q", "-b", name, str(worktree), "HEAD")
        (worktree / f"{name}.txt").write_text(name + "\n")
        self.git(worktree, "add", ".")
        self.git(worktree, "commit", "-qm", f"Deliver {name}")
        if merge:
            self.git(self.destination, "merge", "-q", "--no-edit", name)
        return worktree

    def head(self):
        return self.git(self.destination, "rev-parse", "HEAD")

    def registered(self):
        listing = self.git(self.destination, "worktree", "list", "--porcelain")
        return [cleanup.path_key(line[len("worktree "):]) for line in listing.splitlines() if line.startswith("worktree ")]

    def run_cli(self, *worktrees, dry_run=False, branch="main", landed=None, destination=None):
        command = [sys.executable, "-B", str(SCRIPT), "--destination", str(destination or self.destination),
                   "--branch", branch, "--landed", landed or self.head()]
        for worktree in worktrees:
            command += ["--worktree", str(worktree)]
        if dry_run:
            command.append("--dry-run")
        result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", env=ENV)
        try:
            return result.returncode, json.loads(result.stdout)
        except ValueError:
            self.fail(f"exit {result.returncode}: {result.stderr}")

    def run_main(self, worktree, side_effect):
        argv = ["cleanup_merged_worktrees.py", "--destination", str(self.destination), "--branch", "main",
                "--landed", self.head(), "--worktree", str(worktree)]
        output = io.StringIO()
        with patch.object(sys, "argv", argv), patch.object(cleanup.subprocess, "run", side_effect=side_effect), \
                patch.object(cleanup.time, "sleep") as sleep, contextlib.redirect_stdout(output):
            code = cleanup.main()
        return code, json.loads(output.getvalue()), sleep

    def test_merged_clean_worktrees_are_deleted_and_branch_refs_survive(self):
        heads = {}
        for name in ("alpha", "beta"):
            self.worker(name)
            heads[name] = self.git(self.destination, "rev-parse", name)
        landed = self.head()
        code, result = self.run_cli(self.stage / "alpha", self.stage / "beta", landed=landed)
        self.assertEqual((code, result["ok"]), (0, True))
        self.assertEqual(result["deleted"], [str(self.stage / "alpha"), str(self.stage / "beta")])
        self.assertEqual(result["skipped"], [])
        self.assertEqual(result["would_delete"], [])
        self.assertIs(result["pruned"], True)
        self.assertIs(result["dry_run"], False)
        self.assertEqual((result["destination"], result["branch"], result["landed"]), (str(self.destination.resolve()), "main", landed))
        self.assertFalse((self.stage / "alpha").exists())
        self.assertFalse((self.stage / "beta").exists())
        self.assertEqual(self.registered(), [cleanup.path_key(self.destination)])
        for name, sha in heads.items():
            self.assertEqual(self.git(self.destination, "rev-parse", name), sha)

    def test_unmerged_worktree_is_kept(self):
        worktree = self.worker("alpha", merge=False)
        code, result = self.run_cli(worktree)
        self.assertEqual((code, result["ok"]), (0, True))
        self.assertEqual(result["deleted"], [])
        self.assertEqual(result["skipped"], [{"path": str(worktree), "reason": "not_merged_into_landed"}])
        self.assertIs(result["pruned"], False)
        self.assertTrue(worktree.is_dir())
        self.assertEqual(self.registered(), [cleanup.path_key(self.destination), cleanup.path_key(worktree)])

    def test_dirty_or_untracked_worktrees_are_kept(self):
        edited = self.worker("edited")
        (edited / "edited.txt").write_text("unsaved edit\n")
        staged = self.worker("staged")
        (staged / "new.txt").write_text("staged\n")
        self.git(staged, "add", "new.txt")
        scratch = self.worker("scratch")
        (scratch / "notes.txt").write_text("throwaway\n")
        code, result = self.run_cli(edited, staged, scratch)
        self.assertEqual((code, result["ok"]), (0, True))
        self.assertEqual(result["deleted"], [])
        self.assertEqual(result["skipped"], [{"path": str(w), "reason": "dirty_or_untracked_files"} for w in (edited, staged, scratch)])
        for worktree in (edited, staged, scratch):
            self.assertTrue(worktree.is_dir())
        self.assertEqual(len(self.registered()), 4)

    def test_destination_and_unregistered_worktrees_are_never_deleted(self):
        worktree = self.worker("alpha")
        stranger = self.stage / "stranger"
        stranger.mkdir()
        (stranger / "keep.txt").write_text("keep\n")
        landed = self.head()
        code, result = self.run_cli(self.destination, stranger, self.stage / "missing", landed=landed)
        self.assertEqual((code, result["ok"]), (0, True))
        self.assertEqual(result["deleted"], [])
        self.assertEqual(result["skipped"], [{"path": str(self.destination), "reason": "destination_or_main_worktree"},
                                             {"path": str(stranger), "reason": "not_a_registered_worktree"},
                                             {"path": str(self.stage / "missing"), "reason": "not_a_registered_worktree"}])
        self.assertEqual(self.head(), landed)
        self.assertTrue((self.destination / "product.txt").is_file())
        self.assertTrue((stranger / "keep.txt").is_file())
        self.assertEqual(self.registered(), [cleanup.path_key(self.destination), cleanup.path_key(worktree)])

    def test_main_worktree_is_kept_when_a_linked_worktree_is_the_destination(self):
        alpha = self.worker("alpha", merge=False)
        beta = self.worker("beta", merge=False)
        self.git(alpha, "merge", "-q", "--no-edit", "beta")
        landed = self.git(alpha, "rev-parse", "HEAD")
        code, result = self.run_cli(self.destination, beta, landed=landed, destination=alpha, branch="alpha")
        self.assertEqual((code, result["ok"]), (0, True))
        self.assertEqual(result["deleted"], [str(beta)])
        self.assertEqual(result["skipped"], [{"path": str(self.destination), "reason": "destination_or_main_worktree"}])
        self.assertTrue((self.destination / "product.txt").is_file())
        self.assertFalse(beta.exists())

    def test_locked_worktree_is_kept(self):
        worktree = self.worker("alpha")
        self.git(self.destination, "worktree", "lock", str(worktree))
        code, result = self.run_cli(worktree)
        self.assertEqual((code, result["ok"]), (0, True))
        self.assertEqual(result["deleted"], [])
        self.assertEqual(result["skipped"], [{"path": str(worktree), "reason": "worktree_locked"}])
        self.assertTrue(worktree.is_dir())
        self.assertEqual(len(self.registered()), 2)

    def test_prunable_worktree_is_skipped(self):
        worktree = self.worker("alpha")
        shutil.rmtree(worktree)
        code, result = self.run_cli(worktree)
        self.assertEqual((code, result["ok"]), (0, True))
        self.assertEqual(result["deleted"], [])
        self.assertEqual(result["skipped"], [{"path": str(worktree), "reason": "worktree_prunable"}])

    def test_detached_worktree_at_a_landed_ancestor_is_kept(self):
        worktree = self.worker("alpha")
        self.git(worktree, "checkout", "-q", "--detach", "HEAD")
        landed = self.head()
        code, result = self.run_cli(worktree, landed=landed)
        self.assertEqual((code, result["ok"]), (0, True))
        self.assertEqual(result["deleted"], [])
        self.assertEqual(result["skipped"], [{"path": str(worktree), "reason": "detached_head"}])
        self.assertNotIn("errors", result)
        self.assertIs(result["pruned"], False)
        self.assertTrue(worktree.is_dir())
        self.assertEqual(len(self.registered()), 2)

    def test_unborn_or_orphan_head_worktrees_are_skipped_cleanly(self):
        orphan = self.stage / "orphan"
        self.git(self.destination, "worktree", "add", "-q", str(orphan), "HEAD")
        self.git(orphan, "checkout", "-q", "--orphan", "orphan")
        unborn = self.worker("unborn", merge=False)
        self.git(unborn, "checkout", "-q", "--orphan", "unborn2")
        self.assertEqual(self.git(self.destination, "worktree", "list", "--porcelain").count("HEAD " + "0" * 40), 2)
        landed = self.head()
        code, result = self.run_cli(orphan, unborn, landed=landed)
        self.assertEqual((code, result["ok"]), (0, True))
        self.assertEqual(result["deleted"], [])
        self.assertEqual(result["skipped"], [{"path": str(orphan), "reason": "not_merged_into_landed"},
                                             {"path": str(unborn), "reason": "not_merged_into_landed"}])
        self.assertNotIn("errors", result)
        self.assertIs(result["pruned"], False)
        self.assertTrue(orphan.is_dir())
        self.assertTrue(unborn.is_dir())
        self.assertEqual(len(self.registered()), 3)

    def test_missing_or_invalid_porcelain_heads_never_reach_the_ancestry_check(self):
        worktree = self.worker("alpha")
        real_run = subprocess.run
        sha = self.git(self.destination, "rev-parse", "alpha")
        for head in ("", "HEAD not-a-sha\n"):
            calls = []

            def tampered(command, **options):
                done = real_run(command, **options)
                if "list" in command:
                    done.stdout = done.stdout.replace(f"HEAD {sha}\nbranch refs/heads/alpha", head + "branch refs/heads/alpha")
                calls.append(command)
                return done

            code, result, sleep = self.run_main(worktree, tampered)
            self.assertEqual((code, result["ok"], result["deleted"]), (0, True, []), repr(head))
            self.assertEqual(result["skipped"], [{"path": str(worktree), "reason": "not_merged_into_landed"}], repr(head))
            self.assertFalse([command for command in calls if "merge-base" in command], repr(head))
            self.assertTrue(worktree.is_dir())
        self.assertEqual(len(self.registered()), 2)

    def test_dry_run_reports_eligible_worktrees_without_deleting(self):
        merged, unmerged = self.worker("alpha"), self.worker("beta", merge=False)
        landed = self.head()
        code, result = self.run_cli(merged, unmerged, dry_run=True, landed=landed)
        self.assertEqual((code, result["ok"]), (0, True))
        self.assertIs(result["dry_run"], True)
        self.assertEqual(result["would_delete"], [str(merged)])
        self.assertEqual(result["skipped"], [{"path": str(unmerged), "reason": "not_merged_into_landed"}])
        self.assertEqual(result["deleted"], [])
        self.assertIs(result["pruned"], False)
        self.assertTrue(merged.is_dir())
        self.assertEqual(len(self.registered()), 3)

    def test_destination_mismatches_fail_closed(self):
        worktree = self.worker("alpha")
        landed = self.head()
        cases = (("release", landed, None, "destination_branch_mismatch"),
                 ("main", "3" * 40, None, "destination_head_mismatch"),
                 ("main", landed[:7], None, "full_commit_pins_required"),
                 ("main", landed, self.stage / "missing", "destination_not_found"),
                 ("main", landed, Path("relative/destination"), "explicit_destination_required"),
                 ("main", landed, self.stage, "destination_is_not_worktree_root"))
        for branch, sha, destination, reason in cases:
            with self.subTest(reason=reason):
                code, result = self.run_cli(worktree, branch=branch, landed=sha, destination=destination)
                self.assertEqual((code, result["ok"], result["reason"]), (1, False, reason))
                self.assertEqual(result["deleted"], [])
                self.assertEqual(result["skipped"], [{"path": str(worktree), "reason": "destination_validation_failed"}])
                self.assertTrue(worktree.is_dir())
        self.assertEqual(len(self.registered()), 2)

    def test_transient_removal_failure_retries_once_then_reports_it(self):
        worktree = self.worker("alpha")
        real_run = subprocess.run
        attempts = []

        def locked(command, **options):
            if "remove" in command:
                attempts.append(command)
                return subprocess.CompletedProcess(command, 1, "", TRANSIENT)
            return real_run(command, **options)

        code, result, sleep = self.run_main(worktree, locked)
        self.assertEqual((code, result["ok"], result["deleted"], result["pruned"]), (1, False, [], False))
        self.assertEqual(result["errors"], [{"path": str(worktree), "error": "worktree_remove_failed", "detail": TRANSIENT}])
        self.assertEqual(len(attempts), 2)
        sleep.assert_called_once_with(cleanup.RETRY_SECONDS)
        self.assertTrue(worktree.is_dir())
        self.assertEqual(len(self.registered()), 2)

    def test_non_transient_removal_failure_is_not_retried(self):
        worktree = self.worker("alpha")
        real_run = subprocess.run
        attempts = []

        def broken(command, **options):
            if "remove" in command:
                attempts.append(command)
                return subprocess.CompletedProcess(command, 128, "", "fatal: not a working tree")
            return real_run(command, **options)

        code, result, sleep = self.run_main(worktree, broken)
        self.assertEqual((code, result["ok"]), (1, False))
        self.assertEqual([error["error"] for error in result["errors"]], ["worktree_remove_failed"])
        self.assertEqual(len(attempts), 1)
        sleep.assert_not_called()

    def test_empty_leftover_directory_is_removed_once_git_forgets_the_worktree(self):
        worktree = self.worker("alpha")
        real_run = subprocess.run
        attempts = []

        def half_done(command, **options):
            if "remove" not in command:
                return real_run(command, **options)
            attempts.append(command)
            if len(attempts) == 1:
                real_run(command, **options)
                worktree.mkdir()
            return subprocess.CompletedProcess(command, 1, "", TRANSIENT)

        code, result, sleep = self.run_main(worktree, half_done)
        self.assertEqual((code, result["ok"], result["deleted"], result["pruned"]), (0, True, [str(worktree)], True))
        self.assertNotIn("errors", result)
        self.assertFalse(worktree.exists())
        self.assertEqual(self.registered(), [cleanup.path_key(self.destination)])

    def test_leftover_content_is_reported_and_never_deleted(self):
        worktree = self.worker("alpha")
        real_run = subprocess.run
        attempts = []

        def half_done(command, **options):
            if "remove" not in command:
                return real_run(command, **options)
            attempts.append(command)
            if len(attempts) == 1:
                real_run(command, **options)
                worktree.mkdir()
                (worktree / "artifact.bin").write_text("build output\n")
            return subprocess.CompletedProcess(command, 1, "", TRANSIENT)

        code, result, sleep = self.run_main(worktree, half_done)
        self.assertEqual((code, result["ok"], result["deleted"], result["pruned"]), (1, False, [], False))
        self.assertEqual(result["errors"], [{"path": str(worktree), "error": "directory_left_behind"}])
        self.assertEqual((worktree / "artifact.bin").read_text(), "build output\n")


class CrossHostGitTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.destination = Path(self.temp.name) / "wt1"
        self.destination.mkdir()
        (self.destination / ".git").write_text("gitdir: C:/repo/.git/worktrees/wt1\n", encoding="utf-8")
        self.requested = str(Path(self.temp.name) / "wt2")

    def canned(self, outputs):
        def run(command, **options):
            code, out, err = outputs[(command[3], *command[4:])]
            return subprocess.CompletedProcess(command, code, out, err)
        return run

    def outputs(self, status=("", 0)):
        home = "C:\\repo"
        return {(home, "rev-parse", "--show-toplevel"): (0, "C:/repo\r\n", ""),
                (home, "branch", "--show-current"): (0, "main\r\n", ""),
                (home, "rev-parse", "HEAD"): (0, LANDED + "\r\n", ""),
                (home, "worktree", "list", "--porcelain"): (0, PORCELAIN, ""),
                (home, "merge-base", "--is-ancestor", WT_HEAD, LANDED): (0, "", ""),
                ("C:/repo-wt/wt1", "status", "--porcelain", "--untracked-files=all"): (status[1], status[0], ""),
                (home, "worktree", "remove", "--force", "C:/repo-wt/wt1"): (0, "", ""),
                (home, "worktree", "prune"): (0, "", "")}

    def cross_host(self, outputs):
        convert = lambda text: str(self.destination) if text == "C:/repo" else self.requested
        patches = [patch.object(cleanup, "is_wsl", return_value=True),
                   patch.object(cleanup, "resolve_git_exe", return_value="git.exe"),
                   patch.object(cleanup, "to_windows_path", return_value="C:\\repo"),
                   patch.object(cleanup, "from_windows_path", side_effect=convert),
                   patch.object(cleanup.subprocess, "run", side_effect=self.canned(outputs))]
        return [patch.start() for patch in patches], patches

    def test_wsl_uses_git_exe_for_windows_created_worktrees(self):
        outputs = self.outputs()
        started, patches = self.cross_host(outputs)
        self.addCleanup(lambda: [patch.stop() for patch in patches])
        to_windows, run = started[2], started[4]
        result = cleanup.cleanup(self.destination, "main", LANDED, [self.requested])
        self.assertEqual(result, {"ok": True, "destination": str(self.destination.resolve()), "branch": "main", "landed": LANDED,
                                  "dry_run": False, "deleted": [self.requested], "skipped": [], "would_delete": [], "pruned": True})
        to_windows.assert_called_once_with(self.destination.resolve())
        self.assertEqual([(call.args[0][3], *call.args[0][4:]) for call in run.call_args_list], list(outputs))
        for call in run.call_args_list:
            self.assertEqual(call.args[0][:3], GIT_EXE_PREFIX)
            self.assertEqual(call.kwargs["stdin"], subprocess.DEVNULL)

    def test_wsl_git_exe_skips_a_dirty_windows_worktree(self):
        outputs = self.outputs(status=(" M feature.txt\n", 0))
        started, patches = self.cross_host(outputs)
        self.addCleanup(lambda: [patch.stop() for patch in patches])
        run = started[4]
        result = cleanup.cleanup(self.destination, "main", LANDED, [self.requested])
        self.assertEqual((result["ok"], result["deleted"], result["pruned"]), (True, [], False))
        self.assertEqual(result["skipped"], [{"path": self.requested, "reason": "dirty_or_untracked_files"}])
        self.assertEqual(len(run.call_args_list), 6)

    def test_missing_git_exe_fails_closed(self):
        with patch.object(cleanup, "is_wsl", return_value=True), patch.object(cleanup, "resolve_git_exe", return_value=None), \
                patch.object(cleanup.subprocess, "run") as run:
            result = cleanup.cleanup(self.destination, "main", LANDED, [self.requested])
        self.assertEqual((result["ok"], result["reason"]), (False, "git_exe_required"))
        self.assertEqual(result["skipped"], [{"path": self.requested, "reason": "destination_validation_failed"}])
        run.assert_not_called()

    def test_wsl_keeps_native_git_for_a_linux_created_destination(self):
        (self.destination / ".git").write_text("gitdir: /home/u/repo/.git/worktrees/wt1\n", encoding="utf-8")
        with patch.object(cleanup, "is_wsl", return_value=True), patch.object(cleanup, "resolve_git_exe") as exe, \
                patch.object(cleanup.subprocess, "run", return_value=subprocess.CompletedProcess((), 128, "", "fatal: not a git repository")) as run:
            result = cleanup.cleanup(self.destination, "main", LANDED, [str(self.destination / "wt2")])
        self.assertEqual((result["ok"], result["reason"]), (False, "destination_is_not_worktree_root"))
        exe.assert_not_called()
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0], ["git", "--no-optional-locks", "-C", str(self.destination.resolve()), "rev-parse", "--show-toplevel"])

    def test_is_wsl_requires_a_microsoft_kernel_outside_windows(self):
        for text, expected in (("Linux version 6.18.33.2-microsoft-standard-WSL2 (root@x) #1 SMP\n", True),
                               ("Linux version 6.1.0 (gcc) #1\n", False)):
            pointer = Mock()
            pointer.read_text.return_value = text
            with patch.object(cleanup, "os", SimpleNamespace(name="posix")), patch.object(cleanup, "Path", return_value=pointer):
                self.assertIs(cleanup.is_wsl(), expected, text)
        with patch.object(cleanup, "os", SimpleNamespace(name="nt")):
            self.assertFalse(cleanup.is_wsl())

    def test_windows_gitdir_is_detected_only_in_wsl(self):
        cases = {"gitdir: C:/repo/.git/worktrees/wt1\n": True, "gitdir: C:\\repo\\.git\\worktrees\\wt1\n": True,
                 "gitdir: /home/u/repo/.git/worktrees/wt1\n": False, "gitdir: /mnt/c/repo/.git/worktrees/wt1\n": False}
        with patch.object(cleanup, "is_wsl", return_value=True):
            for text, expected in cases.items():
                (self.destination / ".git").write_text(text, encoding="utf-8")
                self.assertIs(cleanup.needs_windows_git(self.destination), expected, text)
            (self.destination / ".git").unlink()
            self.assertFalse(cleanup.needs_windows_git(self.destination))
        (self.destination / ".git").write_text("gitdir: C:/repo/.git/worktrees/wt1\n", encoding="utf-8")
        with patch.object(cleanup, "is_wsl", return_value=False):
            self.assertFalse(cleanup.needs_windows_git(self.destination))

    def test_main_repository_gitdir_files_reveal_windows_created_worktrees(self):
        git_dir = self.destination / ".git"
        git_dir.unlink()
        for name in ("wt1", "wt2"):
            (git_dir / "worktrees" / name).mkdir(parents=True)
        linux, windows = git_dir / "worktrees" / "wt1" / "gitdir", git_dir / "worktrees" / "wt2" / "gitdir"
        linux.write_text("/home/u/wt1/.git\n", encoding="utf-8")
        with patch.object(cleanup, "is_wsl", return_value=True):
            self.assertFalse(cleanup.needs_windows_git(self.destination))
            windows.write_text("C:/Users/example/wt1/.git\n", encoding="utf-8")
            self.assertTrue(cleanup.needs_windows_git(self.destination))
            windows.write_text("C:\\Users\\example\\wt1\\.git\r\n", encoding="utf-8")
            self.assertTrue(cleanup.needs_windows_git(self.destination))
            windows.write_text("//wsl.localhost/Ubuntu/home/u/wt2/.git\n", encoding="utf-8")
            self.assertFalse(cleanup.needs_windows_git(self.destination))
        with patch.object(cleanup, "is_wsl", return_value=False):
            windows.write_text("C:/Users/example/wt1/.git\n", encoding="utf-8")
            self.assertFalse(cleanup.needs_windows_git(self.destination))

    def test_path_key_folds_drive_paths_only_under_wsl(self):
        posix = SimpleNamespace(name="posix", path=SimpleNamespace(abspath=lambda text: text, realpath=lambda text: text,
                                                                 normcase=lambda text: text))
        for wsl in (True, False):
            with patch.object(cleanup, "os", posix), patch.object(cleanup, "is_wsl", return_value=wsl):
                self.assertEqual(cleanup.path_key("/mnt/c/Users/Example/WT"), "/mnt/c/users/example/wt" if wsl else "/mnt/c/Users/Example/WT")
                self.assertEqual(cleanup.path_key("/mnt/d/Repo"), "/mnt/d/repo" if wsl else "/mnt/d/Repo")
                self.assertEqual(cleanup.path_key("/home/u/Repo"), "/home/u/Repo")

    def test_drive_paths_convert_between_wsl_and_windows(self):
        with patch.object(cleanup.shutil, "which", return_value=None):
            self.assertEqual(cleanup.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
            self.assertEqual(cleanup.to_windows_path("/mnt/d"), "D:\\")
            self.assertEqual(cleanup.from_windows_path("C:/Users/x/wt"), "/mnt/c/Users/x/wt")
            self.assertEqual(cleanup.from_windows_path("C:\\Users\\x\\wt\r\n"), "/mnt/c/Users/x/wt")
            self.assertEqual(cleanup.from_windows_path("D:"), "/mnt/d/")
            self.assertEqual(cleanup.from_windows_path(cleanup.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt"))),
                             "/mnt/c/Users/x/wt")
            with self.assertRaises(ValueError):
                cleanup.to_windows_path(PurePosixPath("/home/u/repo"))
            with self.assertRaises(ValueError):
                cleanup.from_windows_path("//wsl.localhost/Ubuntu/home/u/repo")

    def test_wslpath_converts_when_available_and_the_drive_rule_is_the_fallback(self):
        with patch.object(cleanup.shutil, "which", return_value="/usr/bin/wslpath"), patch.object(cleanup.subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess((), 0, "C:\\Users\\x\\wt\r\n", "")
            self.assertEqual(cleanup.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
            run.assert_called_once_with(["/usr/bin/wslpath", "-w", "/mnt/c/Users/x/wt"],
                                        stdin=subprocess.DEVNULL, capture_output=True, text=True)
            run.return_value = subprocess.CompletedProcess((), 1, "", "wslpath failed")
            self.assertEqual(cleanup.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
        with patch.object(cleanup.shutil, "which", return_value=None):
            self.assertEqual(cleanup.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")

    def test_git_exe_comes_from_path_or_the_standard_install(self):
        with patch.object(cleanup.shutil, "which", return_value="/mnt/c/Program Files/Git/cmd/git.exe"):
            self.assertEqual(cleanup.resolve_git_exe(), "/mnt/c/Program Files/Git/cmd/git.exe")
        for present, expected in ((True, cleanup.GIT_EXE_FALLBACK), (False, None)):
            with patch.object(cleanup.shutil, "which", return_value=None), patch.object(Path, "is_file", return_value=present):
                self.assertEqual(cleanup.resolve_git_exe(), expected)

    def test_porcelain_entries_carry_lock_and_prunable_state(self):
        text = PORCELAIN + (f"worktree C:/wt/locked\nHEAD {WT_HEAD}\nlocked initializing\n"
                            "prunable gitdir file points to non-existent location\n\n"
                            f"worktree C:/wt/detached\nHEAD {WT_HEAD}\ndetached\nlocked\n\n")
        self.assertEqual(cleanup.parse_worktrees(text), [
            {"path": "C:/repo", "head": LANDED, "branch": "refs/heads/main", "locked": False, "prunable": False},
            {"path": "C:/repo-wt/wt1", "head": WT_HEAD, "branch": "refs/heads/alpha", "locked": False, "prunable": False},
            {"path": "C:/wt/locked", "head": WT_HEAD, "branch": "", "locked": True, "prunable": True},
            {"path": "C:/wt/detached", "head": WT_HEAD, "branch": "", "locked": True, "prunable": False}])


if __name__ == "__main__":
    unittest.main()
