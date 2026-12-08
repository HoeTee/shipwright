"""Drive the OpenCode wrapper with canned processes; no test calls the network or a real CLI."""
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

spec = importlib.util.spec_from_file_location("run_opencode_verified", Path(__file__).with_name("run_opencode_verified.py"))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)

SUMMARY_KEYS = {"ok", "verification_passed", "status", "task", "mode", "session_id", "attempts", "reasons", "logs", "detail"}
ATTEMPT_KEYS = {"returncode", "session_id", "timed_out", "log", "duration_seconds", "attempt", "resumed"}
FAKE_COMMAND = ["python", "fake.py"]
WSL_SHIM = ["cmd.exe", "/d", "/c", "C:\\Tools\\opencode.cmd"]
PROBE_KWARGS = {"stdin": subprocess.DEVNULL, "capture_output": True, "text": True, "encoding": "utf-8",
                "errors": "replace", "timeout": 5.0}


def completed(stdout, stderr="", returncode=0):
    return subprocess.CompletedProcess((), returncode, stdout, stderr)


class FakeProcess:
    def __init__(self, lines):
        self.stdout = iter(lines)
        self.killed = False

    def poll(self):
        return 0

    def wait(self, timeout=None):
        return 0

    def kill(self):
        self.killed = True


class FakePosixPath:
    """Keep POSIX text as written instead of resolving it against the test host's drive."""

    def __init__(self, value):
        self.value = str(value)

    def expanduser(self):
        return self

    def resolve(self):
        return self

    def __str__(self):
        return self.value


class DirFlagProbeTests(unittest.TestCase):
    def setUp(self):
        runner._DIR_FLAG_CACHE.clear()
        self.addCleanup(runner._DIR_FLAG_CACHE.clear)

    def test_help_output_advertising_dir_is_probed_once_per_command(self):
        env = {"PATH": "/usr/bin"}
        probe = completed("opencode run [message..]\n      --dir          directory to run in, path on remote server if attaching      [string]\n")
        with patch.object(runner.subprocess, "run", return_value=probe) as run:
            self.assertTrue(runner.supports_dir_flag(["opencode"], env))
            self.assertTrue(runner.supports_dir_flag(["opencode"], env))
        run.assert_called_once_with(["opencode", "run", "--help"], env=env, **PROBE_KWARGS)
        self.assertEqual(runner._DIR_FLAG_CACHE, {("opencode",): True})
        self.assertEqual(runner.DIR_PROBE_TIMEOUT, 5.0)

    def test_help_output_on_stderr_counts_and_commands_are_cached_separately(self):
        with patch.object(runner.subprocess, "run", return_value=completed("", "Options:\n  --dir  directory to run in\n")):
            self.assertTrue(runner.supports_dir_flag(["cmd.exe", "/d", "/c", "opencode.cmd"], {}))
        with patch.object(runner.subprocess, "run", return_value=completed("Options:\n  --format  format\n")):
            self.assertFalse(runner.supports_dir_flag(["opencode"], {}))
        self.assertEqual(runner._DIR_FLAG_CACHE, {("cmd.exe", "/d", "/c", "opencode.cmd"): True, ("opencode",): False})

    def test_help_output_without_dir_omits_the_flag(self):
        modern = completed("Options:\n  -f, --file  file(s) to attach to message   [array]\n  --format  format   [string]\n")
        with patch.object(runner.subprocess, "run", return_value=modern):
            self.assertFalse(runner.supports_dir_flag(["opencode"], {}))
        renamed = completed("Options:\n  --directory  directory to run in   [string]\n")
        with patch.object(runner.subprocess, "run", return_value=renamed):
            self.assertFalse(runner.supports_dir_flag(["renamed"], {}))

    def test_failed_probe_omits_the_flag_and_is_cached(self):
        failures = (subprocess.TimeoutExpired(["opencode", "run", "--help"], 5), OSError("not found"), ValueError("bad env"))
        for index, failure in enumerate(failures):
            command = [f"opencode-{index}"]
            with patch.object(runner.subprocess, "run", side_effect=failure) as run:
                self.assertFalse(runner.supports_dir_flag(command, {}), failure)
                self.assertFalse(runner.supports_dir_flag(command, {}), failure)
            run.assert_called_once()
        self.assertEqual(runner._DIR_FLAG_CACHE, {("opencode-0",): False, ("opencode-1",): False, ("opencode-2",): False})


class RunArgsTests(unittest.TestCase):
    def test_legacy_layout_keeps_the_message_at_index_one(self):
        self.assertEqual(runner.build_run_args("Fix the bug"), (["run", "Fix the bug", "--format", "json"], 1))
        self.assertEqual(runner.build_run_args("Fix the bug", dir_arg="C:\\w", agent="build", model="custom/glm-5.4"),
                         (["run", "Fix the bug", "--format", "json", "--dir", "C:\\w", "--agent", "build", "--model", "custom/glm-5.4"], 1))

    def test_auto_is_forwarded_as_a_bare_flag(self):
        self.assertEqual(runner.build_run_args("Fix the bug", auto=True), (["run", "Fix the bug", "--format", "json", "--auto"], 1))
        self.assertEqual(runner.build_run_args("Fix the bug", dir_arg="C:\\w", model="custom/glm-5.4", auto=True),
                         (["run", "Fix the bug", "--format", "json", "--dir", "C:\\w", "--model", "custom/glm-5.4", "--auto"], 1))

    def test_each_file_gets_its_own_flag_before_the_double_dash(self):
        args, index = runner.build_run_args("Implement the brief", dir_arg="C:\\w", auto=True, files=["C:\\w\\brief.md", "C:\\w\\notes.md"])
        self.assertEqual(args, ["run", "--format", "json", "--dir", "C:\\w", "--auto", "-f", "C:\\w\\brief.md", "-f", "C:\\w\\notes.md",
                                "--", "Implement the brief"])
        self.assertEqual((index, args[index]), (len(args) - 1, "Implement the brief"))
        self.assertEqual(args.index("--") + 1, index)
        args, index = runner.build_run_args("Implement the brief", files=["brief.md"])
        self.assertEqual((index, args), (6, ["run", "--format", "json", "-f", "brief.md", "--", "Implement the brief"]))


class MainTests(unittest.TestCase):
    """main() with the process layer replaced by recorders."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.project = Path(self.temp.name).resolve()
        self.folders = self.project / "logs"
        self.folders.mkdir()
        self.brief = (self.project / "brief.md")
        self.brief.write_text("# Brief\n", encoding="utf-8")
        self.brief = self.brief.resolve()

    def run_main(self, argv, *, dir_flag=True, review=True, wsl=False, to_windows=None, task="review-1",
                 message="Review HEAD"):
        captured = {}

        def record(kind):
            def call(project, task, command, base_args, env, *rest, cwd=None, message_index=None):
                captured.update(kind=kind, project=project, task=task, command=command, base_args=base_args,
                                env=env, cwd=cwd, message_index=message_index)
                return {"ok": True, "status": "read_only_no_change" if kind == "review" else "completed",
                        "session_id": "ses_1", "attempts": []}, runner.EXIT_OK
            return call

        output = io.StringIO()
        argv = ["--project", str(self.project), "--task", task, "--message", message, *argv]
        command = WSL_SHIM if wsl else FAKE_COMMAND
        with contextlib.ExitStack() as stack, contextlib.redirect_stdout(output):
            patches = [
                patch.object(runner, "log_folder", return_value=self.folders),
                patch.object(runner, "trace"),
                patch.object(runner.core, "prepare"),
                patch.object(runner.core, "state_path", return_value=self.project / "missing.json"),
                patch.object(runner, "is_wsl", return_value=wsl),
                patch.object(runner, "opencode_command", return_value=command),
                patch.object(runner, "supports_dir_flag", return_value=dir_flag),
                patch.object(runner, "run_review", side_effect=record("review")),
                patch.object(runner, "run_edit", side_effect=record("edit")),
                patch.dict(os.environ),
            ]
            guards = [patch.object(runner, "to_windows_path", side_effect=to_windows)] if to_windows else (
                [] if wsl else [patch.object(runner, "to_windows_path", side_effect=AssertionError("native run converted a path"))]
            )
            mocks = [stack.enter_context(item) for item in patches]
            for guard in guards:
                stack.enter_context(guard)
            code = runner.main(argv)
            probe, run_review, run_edit = mocks[6], mocks[7], mocks[8]
        if captured:
            self.assertEqual((run_review.called, run_edit.called), (review, not review))
            self.assertEqual(captured["kind"], "review" if review else "edit")
            self.assertEqual((captured["project"], captured["task"], captured["command"]), (self.project, task, command))
            probe.assert_called_once_with(command, captured["env"])
            self.assertTrue(captured["env"]["SHIPWRIGHT_TRACE_RUN_ID"].startswith("r-"))
        else:
            self.assertFalse(run_review.called or run_edit.called or probe.called)
        return code, json.loads(output.getvalue()), captured

    def test_dir_flag_supported_passes_the_project_with_dir_and_no_cwd(self):
        code, summary, captured = self.run_main(["--mode", "review"])
        self.assertEqual((code, summary["status"], summary["ok"]), (runner.EXIT_OK, "read_only_no_change", True))
        self.assertEqual(captured["base_args"], ["run", "Review HEAD", "--format", "json", "--dir", str(self.project)])
        self.assertIsNone(captured["cwd"])

    def test_dir_flag_removed_omits_dir_and_selects_the_project_through_cwd(self):
        code, summary, captured = self.run_main(["--mode", "review"], dir_flag=False)
        self.assertEqual((code, summary["status"]), (runner.EXIT_OK, "read_only_no_change"))
        self.assertEqual(captured["base_args"], ["run", "Review HEAD", "--format", "json"])
        self.assertEqual(captured["cwd"], str(self.project))

    def test_auto_agent_and_model_are_forwarded(self):
        code, _, captured = self.run_main(["--mode", "review", "--agent", "build", "--model", "custom/glm-5.4", "--auto"])
        self.assertEqual(code, runner.EXIT_OK)
        self.assertEqual(captured["base_args"], ["run", "Review HEAD", "--format", "json", "--dir", str(self.project),
                                                "--agent", "build", "--model", "custom/glm-5.4", "--auto"])
        code, _, captured = self.run_main(["--mode", "review", "--auto"], dir_flag=False)
        self.assertEqual((code, captured["base_args"], captured["cwd"]),
                         (runner.EXIT_OK, ["run", "Review HEAD", "--format", "json", "--auto"], str(self.project)))

    def test_files_are_attached_before_the_double_dash_with_the_message_last(self):
        notes = self.project / "notes.txt"
        notes.write_text("notes\n", encoding="utf-8")
        code, _, captured = self.run_main(["--mode", "review", "--file", str(self.brief), "--file", str(notes), "--auto"])
        self.assertEqual(code, runner.EXIT_OK)
        self.assertEqual(captured["base_args"], [
            "run", "--format", "json", "--dir", str(self.project), "--auto", "-f", str(self.brief), "-f", str(notes.resolve()),
            "--", "Review HEAD",
        ])
        self.assertIsNone(captured["cwd"])
        code, _, captured = self.run_main(["--mode", "review", "--file", str(self.brief)], dir_flag=False)
        self.assertEqual((captured["base_args"], captured["cwd"]),
                         (["run", "--format", "json", "-f", str(self.brief), "--", "Review HEAD"], str(self.project)))

    def test_edit_mode_extends_the_message_slot_reported_by_the_builder(self):
        code, summary, captured = self.run_main(
            ["--mode", "edit", "--file", str(self.brief), "--auto"], dir_flag=False, review=False,
            task="my-change", message="Fix the bug")
        self.assertEqual((code, summary["status"]), (runner.EXIT_OK, "completed"))
        args, index = captured["base_args"], captured["message_index"]
        self.assertEqual((index, captured["cwd"], captured["task"]), (len(args) - 1, str(self.project), "my-change"))
        self.assertEqual(args[:index], ["run", "--format", "json", "--auto", "-f", str(self.brief), "--"])
        self.assertTrue(args[index].startswith("Fix the bug\n\nRun the explicit Shipwright verification steps."))
        code, _, captured = self.run_main(["--mode", "edit"], review=False, task="my-change", message="Fix the bug")
        self.assertEqual(code, runner.EXIT_OK)
        self.assertEqual((captured["message_index"], captured["base_args"]), (1, [
            "run", "Fix the bug\n\n" + runner.verification_message([], self.project, "my-change"),
            "--format", "json", "--dir", str(self.project),
        ]))

    def test_wsl_windows_shim_hands_windows_paths_to_dir_and_files(self):
        converted = []

        def to_windows(path):
            converted.append(Path(path))
            return "WIN:" + str(path).replace("\\", "/")

        code, summary, captured = self.run_main(
            ["--mode", "review", "--file", str(self.brief)], wsl=True, to_windows=to_windows)
        self.assertEqual((code, summary["status"]), (runner.EXIT_OK, "read_only_no_change"))
        self.assertEqual(converted, [self.project, self.brief])
        self.assertEqual(captured["base_args"], [
            "run", "--format", "json", "--dir", "WIN:" + self.project.as_posix(), "-f", "WIN:" + self.brief.as_posix(),
            "--", "Review HEAD",
        ])
        self.assertIsNone(captured["cwd"])

    def test_wsl_windows_shim_without_dir_flag_validates_the_drive_and_passes_cwd(self):
        converted = []

        def to_windows(path):
            converted.append(Path(path))
            return "WIN:" + str(path).replace("\\", "/")

        code, _, captured = self.run_main(["--mode", "review"], wsl=True, dir_flag=False, to_windows=to_windows)
        self.assertEqual(code, runner.EXIT_OK)
        self.assertEqual(converted, [self.project])
        self.assertEqual(captured["base_args"], ["run", "Review HEAD", "--format", "json"])
        self.assertEqual(captured["cwd"], str(self.project))

    def test_wsl_windows_shim_rejects_a_project_off_the_windows_drives(self):
        code, summary, captured = self.run_main(
            ["--mode", "review"], wsl=True, to_windows=ValueError("/home/u/repo is not a Windows drive path"))
        self.assertEqual(code, runner.EXIT_USAGE)
        self.assertEqual(summary, {"ok": False, "status": "invalid_input", "error": "/home/u/repo is not a Windows drive path"})
        self.assertEqual(captured, {})


class EditResumeTests(unittest.TestCase):
    """The real run_edit loop over canned processes; verification state is replaced."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.project = Path(self.temp.name).resolve()
        self.folders = self.project / "logs"
        self.folders.mkdir()
        self.state_file = self.project / "state.json"
        self.state_file.write_text("{}", encoding="utf-8")
        self.state = {"mode": "edit", "checks": {"unit": {"required": True}}, "lifecycle": {"status": "active", "generation": 0}}

    def resume(self, base_args, message_index, cwd=None):
        calls = []

        def fake_run_once(command, args, env, log_path, timeout, cwd=None):
            calls.append({"command": command, "args": list(args), "cwd": cwd, "env": env, "log": log_path})
            return {"returncode": 0, "session_id": "ses_1", "timed_out": False, "log": str(log_path), "duration_seconds": 0.1}

        finishes = [{"ok": False, "reasons": ["unit check failed"]}, {"ok": True}]
        with patch.object(runner, "run_once", side_effect=fake_run_once), patch.object(runner, "trace"), \
             patch.object(runner, "lifecycle_result", return_value=None), \
             patch.object(runner, "continuation_scope_reasons", return_value=[]), \
             patch.object(runner.core, "state_path", return_value=self.state_file), \
             patch.object(runner.core, "load_state", return_value=self.state), \
             patch.object(runner.core, "session_status", return_value={"state": "none"}), \
             patch.object(runner.core, "finish", side_effect=finishes) as finish:
            summary, code = runner.run_edit(self.project, "my-change", FAKE_COMMAND, base_args, {"PATH": "/usr/bin"},
                                            1, 60.0, self.folders, cwd=cwd, message_index=message_index)
        return summary, code, calls, finish

    def test_resume_replaces_the_message_slot_after_attached_files(self):
        base_args, message_index = runner.build_run_args(
            "Fix the bug", dir_arg="C:\\w", agent="build", model="custom/glm-5.4", auto=True,
            files=["C:\\w\\brief.md", "C:\\w\\notes.md"])
        summary, code, calls, finish = self.resume(base_args, message_index, cwd="C:\\w")
        self.assertEqual((code, summary["status"], summary["session_id"]), (runner.EXIT_OK, "completed", "ses_1"))
        self.assertEqual(set(summary), SUMMARY_KEYS)
        self.assertEqual([set(attempt) for attempt in summary["attempts"]], [ATTEMPT_KEYS, ATTEMPT_KEYS])
        self.assertEqual([attempt["resumed"] for attempt in summary["attempts"]], [False, True])
        self.assertEqual([attempt["attempt"] for attempt in summary["attempts"]], [1, 2])
        first, second = calls[0]["args"], calls[1]["args"]
        self.assertEqual(first, base_args)
        self.assertEqual(first[:message_index], [
            "run", "--format", "json", "--dir", "C:\\w", "--agent", "build", "--model", "custom/glm-5.4", "--auto",
            "-f", "C:\\w\\brief.md", "-f", "C:\\w\\notes.md", "--",
        ])
        self.assertEqual(second, [
            *first[:message_index - 1], "--session", "ses_1", "--", second[-1],
        ])
        self.assertLess(second.index("--session"), second.index("--"))
        self.assertEqual(second.index("--") + 1, len(second) - 1)
        self.assertTrue(second[-1].startswith("Run the explicit Shipwright verification steps."))
        self.assertIn("- unit check failed", second[-1])
        self.assertNotIn("Fix the bug", second[-1])
        self.assertEqual(len(second), len(first) + 2)
        self.assertEqual([call["cwd"] for call in calls], ["C:\\w", "C:\\w"])
        self.assertEqual([call["log"] for call in calls],
                         [self.folders / "attempt-1.jsonl", self.folders / "attempt-2.jsonl"])
        self.assertEqual(base_args[message_index], "Fix the bug")
        self.assertEqual(finish.call_count, 2)

    def test_resume_keeps_the_legacy_index_one_layout(self):
        base_args, message_index = runner.build_run_args("Fix the bug", dir_arg="C:\\w")
        self.assertEqual(message_index, 1)
        summary, code, calls, _ = self.resume(base_args, message_index)
        self.assertEqual((code, summary["status"]), (runner.EXIT_OK, "completed"))
        self.assertEqual(calls[0]["args"], ["run", "Fix the bug", "--format", "json", "--dir", "C:\\w"])
        second = calls[1]["args"]
        self.assertEqual(second[:3], ["run", "--session", "ses_1"])
        self.assertTrue(second[3].startswith("Run the explicit Shipwright verification steps."))
        self.assertEqual(second[4:], ["--format", "json", "--dir", "C:\\w"])
        self.assertEqual([call["cwd"] for call in calls], [None, None])


class ProcessTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.project = Path(self.temp.name).resolve()

    def test_run_once_forwards_cwd_and_extracts_the_session_from_json_events(self):
        log = self.project / "attempt-1.jsonl"
        events = [
            '{"type":"step_start","timestamp":1,"sessionID":"ses_1","properties":{}}\n',
            "not json\n",
            '{"type":"text","properties":{"info":{"id":"ses_1"},"text":"done"}}\n',
        ]
        with patch.object(runner.subprocess, "Popen", return_value=FakeProcess(events)) as popen:
            result = runner.run_once(FAKE_COMMAND, ["run", "msg"], {"PATH": "/usr/bin"}, log, 30.0, cwd="C:\\w")
        popen.assert_called_once_with([*FAKE_COMMAND, "run", "msg"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                      stdin=subprocess.DEVNULL, text=True, encoding="utf-8", errors="replace",
                                      env={"PATH": "/usr/bin"}, cwd="C:\\w")
        self.assertEqual(set(result), {"returncode", "session_id", "timed_out", "log", "duration_seconds"})
        self.assertEqual((result["returncode"], result["session_id"], result["timed_out"], result["log"]),
                         (0, "ses_1", False, str(log)))
        self.assertEqual(log.read_text(encoding="utf-8"), "".join(events))
        with patch.object(runner.subprocess, "Popen", return_value=FakeProcess([])) as popen:
            result = runner.run_once(FAKE_COMMAND, ["run", "msg"], {}, self.project / "attempt-2.jsonl", 30.0)
        self.assertEqual(popen.call_args.kwargs["cwd"], None)
        self.assertIsNone(result["session_id"])

    def test_run_review_forwards_cwd_and_keeps_its_summary(self):
        with patch.object(runner.core, "current_snapshot", return_value={"dirty": []}), \
             patch.object(runner, "run_once", return_value={
                 "returncode": 0, "session_id": "ses_9", "timed_out": False, "log": "attempt-1.jsonl", "duration_seconds": 0.2,
             }) as run_once:
            summary, code = runner.run_review(self.project, "review-1", FAKE_COMMAND, ["run", "msg"], {}, 30.0,
                                              self.project, cwd="C:\\w")
        run_once.assert_called_once_with(FAKE_COMMAND, ["run", "msg"], {}, self.project / "attempt-1.jsonl", 30.0, cwd="C:\\w")
        self.assertEqual((code, summary["status"], summary["session_id"], summary["attempts"][0]["resumed"]),
                         (runner.EXIT_OK, "read_only_no_change", "ses_9", False))
        self.assertEqual(set(summary), SUMMARY_KEYS)

    def test_session_ids_are_read_from_every_event_shape(self):
        events = [
            {"type": "session", "properties": {"info": {"id": "ses_a"}}},
            {"type": "step_start", "sessionID": "ses_b"},
            {"type": "step_finish", "session_id": "ses_c"},
            {"type": "text", "properties": {"sessionID": "ses_d"}},
            {"type": "text", "properties": {"session_id": "ses_e"}},
            {"type": "tool_use", "properties": {"info": {"sessionID": "ses_f"}}},
            {"type": "text", "properties": {"info": {"id": "ses_g"}}},
            {"type": "step_start", "properties": {"part": {"sessionID": "ses_h"}}},
            [{"type": "text", "properties": {"text": "no session"}}, {"sessionID": "ses_i"}],
        ]
        self.assertEqual([runner.session_from(event) for event in events],
                         ["ses_a", "ses_b", "ses_c", "ses_d", "ses_e", "ses_f", "ses_g", "ses_h", "ses_i"])

    def test_events_without_a_session_or_past_the_depth_limit_return_none(self):
        for value in (None, "text", 7, [], {}, {"type": "step_start", "properties": {"text": "hi"}},
                      {"type": "text", "sessionID": ""}, {"type": "text", "sessionID": 42}):
            self.assertIsNone(runner.session_from(value), value)
        edge, deep = {}, {}
        current = edge
        for _ in range(8):
            current["nested"] = {}
            current = current["nested"]
        current["sessionID"] = "ses_edge"
        current = deep
        for _ in range(9):
            current["nested"] = {}
            current = current["nested"]
        current["sessionID"] = "ses_deep"
        self.assertEqual((runner.session_from(edge), runner.session_from(deep)), ("ses_edge", None))


class WslShimTests(unittest.TestCase):
    SHIM = "/mnt/c/Users/x/AppData/Roaming/npm/opencode.cmd"
    WINDOWS = "C:\\Users\\x\\AppData\\Roaming\\npm\\opencode.cmd"

    def test_is_wsl_requires_a_microsoft_kernel_outside_windows(self):
        for text, expected in (("Linux version 6.18.33.2-microsoft-standard-WSL2 (root@x) #1 SMP\n", True),
                               ("Linux version 6.1.0 (gcc) #1\n", False)):
            pointer = Mock()
            pointer.read_text.return_value = text
            with patch.object(runner, "os", SimpleNamespace(name="posix")), patch.object(runner, "Path", return_value=pointer):
                self.assertIs(runner.is_wsl(), expected, text)
        pointer = Mock()
        pointer.read_text.side_effect = OSError("no procfs")
        with patch.object(runner, "os", SimpleNamespace(name="posix")), patch.object(runner, "Path", return_value=pointer):
            self.assertFalse(runner.is_wsl())
        with patch.object(runner, "os", SimpleNamespace(name="nt")):
            self.assertFalse(runner.is_wsl())

    def test_to_windows_path_converts_drive_paths(self):
        with patch.object(runner.shutil, "which", return_value=None):
            self.assertEqual(runner.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
            self.assertEqual(runner.to_windows_path("/mnt/d"), "D:\\")
            self.assertEqual(runner.to_windows_path(PurePosixPath("/mnt/e/deep/project")), "E:\\deep\\project")
            with self.assertRaises(ValueError):
                runner.to_windows_path(PurePosixPath("/home/u/repo"))

    def test_to_windows_path_prefers_wslpath_and_falls_back_to_the_drive_rule(self):
        with patch.object(runner.shutil, "which", return_value="/usr/bin/wslpath"), patch.object(runner.subprocess, "run") as run:
            run.return_value = completed("C:\\Users\\x\\wt\r\n")
            self.assertEqual(runner.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")
            run.assert_called_once_with(["/usr/bin/wslpath", "-w", "/mnt/c/Users/x/wt"], stdin=subprocess.DEVNULL,
                                        capture_output=True, text=True)
            run.return_value = completed("", "wslpath failed", returncode=1)
            self.assertEqual(runner.to_windows_path(PurePosixPath("/mnt/c/Users/x/wt")), "C:\\Users\\x\\wt")

    def test_wsl_batch_shim_runs_through_cmd_exe_with_a_windows_path(self):
        with patch.object(runner, "Path", FakePosixPath), patch.object(runner, "is_wsl", return_value=True), \
             patch.object(runner.shutil, "which", return_value=None):
            self.assertEqual(runner.opencode_command(self.SHIM, ["--pure"]),
                             [runner.CMD_EXE_FALLBACK, "/d", "/c", self.WINDOWS, "--pure"])
            self.assertEqual(runner.opencode_command("opencode", []), ["opencode"])
            with self.assertRaises(ValueError):
                runner.opencode_command("/home/u/opencode.cmd", [])
            self.assertEqual(runner.CMD_EXE_FALLBACK, "/mnt/c/Windows/System32/cmd.exe")
        found = {"opencode": self.SHIM, "cmd.exe": "/mnt/c/Windows/system32/cmd.exe"}
        with patch.object(runner, "Path", FakePosixPath), patch.object(runner, "is_wsl", return_value=True), \
             patch.object(runner.shutil, "which", side_effect=lambda name: found.get(name)):
            self.assertEqual(runner.opencode_command("opencode", ["--pure", "run"]),
                             ["/mnt/c/Windows/system32/cmd.exe", "/d", "/c", self.WINDOWS, "--pure", "run"])

    def test_native_batch_shim_keeps_comspec_and_the_native_path(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        shim = str(Path(self.temp.name).resolve() / "opencode.cmd")
        with patch.object(runner, "is_wsl", return_value=False), patch.dict(runner.os.environ, {"COMSPEC": "C:\\Windows\\system32\\cmd.exe"}), \
             patch.object(runner.shutil, "which", return_value=None), \
             patch.object(runner, "to_windows_path", side_effect=AssertionError("native hosts keep native paths")):
            self.assertEqual(runner.opencode_command(shim, ["--pure"]),
                             ["C:\\Windows\\system32\\cmd.exe", "/d", "/c", shim, "--pure"])
            self.assertEqual(runner.opencode_command("runner.py", ["run"]), [sys.executable, "runner.py", "run"])
            self.assertEqual(runner.opencode_command("opencode", []), ["opencode"])


if __name__ == "__main__":
    unittest.main()
