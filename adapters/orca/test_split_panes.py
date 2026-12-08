import contextlib
import io
import importlib.util
import json
import shlex
import subprocess
import tempfile
import unittest
from pathlib import Path, PurePosixPath
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("split_panes", ROOT / "adapters/orca/split_panes.py")
panes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(panes)
LEAD = "Lead (Neon)"
WORKERS = "Workers (glm-5.4)"
ENV = ["--environment", "local", "--json"]
LOGS = str(ROOT / "logs")


def reply(data):
    return {"exit": 0, "stdout": json.dumps({"id": "fixture", "ok": True, "result": data}), "stderr": ""}


SHAPES = {
    "terminal": lambda n: {"terminal": {"handle": f"term_{n}", "tabId": "tab_1"}},
    "pane": lambda n: {"pane": {"handle": f"term_{n}", "leafId": "leaf_1"}},
    "created": lambda n: {"createdTerminal": {"handle": f"term_{n}"}},
    "flat": lambda n: {"handle": f"term_{n}"},
}


class Runtime:
    def __init__(self, shapes=("terminal",), failure=None):
        self.calls = []
        self.count = 0
        self.shapes = shapes
        self.failure = failure or {}

    def __call__(self, argv):
        self.calls.append(argv)
        verb = argv[2]
        if verb in self.failure:
            return self.failure[verb]
        if verb == "set-pane-title":
            return reply({"ok": True})
        self.count += 1
        return reply(SHAPES[self.shapes[(self.count - 1) % len(self.shapes)]](self.count))

    def verb(self, name):
        return [argv for argv in self.calls if argv[2] == name]

    def flag(self, argv, name):
        return argv[argv.index(name) + 1]

    def splits(self):
        return [(self.flag(argv, "--terminal"), self.flag(argv, "--direction")) for argv in self.verb("split")]

    def titles(self):
        return [(self.flag(argv, "--terminal"), self.flag(argv, "--title")) for argv in self.verb("set-pane-title")]


def quoted(parts):
    return " ".join(shlex.quote(str(part)) for part in parts)


def worker_command(name, log_dir=LOGS):
    return quoted(["python3", panes.SCRIPT, "watch", "--mode", "worker", "--log-dir", log_dir, "--name", name])


def lead_command(workers, log_dir=LOGS, repo=ROOT, lead_log=None):
    parts = ["python3", panes.SCRIPT, "watch", "--mode", "lead", "--repo", repo, "--log-dir", log_dir]
    if lead_log:
        parts += ["--lead-log", lead_log]
    return quoted(parts + ["--workers", ",".join(workers)])


def run(argv):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = panes.main(argv)
    return code, out.getvalue()


def git(repo, *args):
    return subprocess.run(["git", "-C", str(repo), "-c", "user.name=Fixture", "-c",
                           "user.email=fixture@example.invalid", *args], check=True, capture_output=True,
                          encoding="utf-8").stdout.strip()


class TopologyTests(unittest.TestCase):
    def test_split_steps_for_one_to_four_workers_and_rejects_overflow(self):
        horizontal, vertical = (0, "horizontal"), (0, "vertical")
        self.assertEqual(panes.topology(1), [])
        self.assertEqual(panes.topology(2), [horizontal])
        self.assertEqual(panes.topology(3), [horizontal, vertical])
        self.assertEqual(panes.topology(4), [horizontal, vertical, (1, "vertical")])
        with self.assertRaises(ValueError):
            panes.topology(0)
        with self.assertRaises(ValueError):
            panes.topology(5)

    def test_chunk_workers_and_tab_title_numbering(self):
        self.assertEqual(panes.chunk_workers(["w1", "w2", "w3", "w4"]), [["w1", "w2", "w3", "w4"]])
        self.assertEqual(panes.chunk_workers(["w1", "w2", "w3", "w4", "w5"]),
                         [["w1", "w2", "w3", "w4"], ["w5"]])
        self.assertEqual(panes.worker_tab_title(WORKERS, 1, 1), WORKERS)
        self.assertEqual(panes.worker_tab_title(WORKERS, 1, 2), f"{WORKERS} #1")
        self.assertEqual(panes.worker_tab_title(WORKERS, 2, 2), f"{WORKERS} #2")


class LayoutTests(unittest.TestCase):
    def layout(self, workers, shapes=("terminal",), **options):
        self.runtime = Runtime(shapes)
        lead_log = options.pop("lead_log", None)
        self.orca = panes.Orca("orca", self.runtime, shell=options.pop("shell", ""), **options)
        return panes.layout(self.orca, ROOT, LOGS, workers, lead_log=lead_log)

    def test_one_worker_opens_lead_tab_and_focused_worker_tab(self):
        lead_log = str(ROOT / "lead.log")
        result = self.layout(["alpha"], lead_log=lead_log)
        self.assertEqual(result, {
            "ok": True,
            "lead_handle": "term_1",
            "workers": [{"name": "alpha", "handle": "term_2"}],
            "worker_tabs": [{"index": 1, "title": WORKERS, "workers": [{"name": "alpha", "handle": "term_2"}]}],
        })
        self.assertEqual(self.runtime.verb("create"), [
            ["orca", "terminal", "create", "--worktree", "current", "--title", LEAD,
             "--command", lead_command(["alpha"], lead_log=lead_log), *ENV],
            ["orca", "terminal", "create", "--worktree", "current", "--title", WORKERS,
             "--command", worker_command("alpha"), "--focus", *ENV],
        ])
        self.assertEqual(self.runtime.splits(), [])
        self.assertEqual(self.runtime.titles(), [("term_2", "alpha")])
        self.assertEqual(len(self.runtime.calls), 3)
        self.assertNotIn("--focus", self.runtime.verb("create")[0])

    def test_two_and_three_workers_split_worker_one(self):
        result = self.layout(["alpha", "beta"])
        self.assertEqual(result["lead_handle"], "term_1")
        self.assertEqual(result["workers"], [{"name": "alpha", "handle": "term_2"},
                                             {"name": "beta", "handle": "term_3"}])
        self.assertEqual(self.runtime.splits(), [("term_2", "horizontal")])
        self.assertEqual(self.runtime.verb("split"), [
            ["orca", "terminal", "split", "--terminal", "term_2", "--direction", "horizontal",
             "--command", worker_command("beta"), *ENV]])
        self.assertEqual(self.runtime.titles(), [("term_2", "alpha"), ("term_3", "beta")])

        result = self.layout(["alpha", "beta", "gamma"])
        self.assertEqual(result["workers"], [{"name": "alpha", "handle": "term_2"},
                                             {"name": "beta", "handle": "term_3"},
                                             {"name": "gamma", "handle": "term_4"}])
        self.assertEqual(self.runtime.splits(), [("term_2", "horizontal"), ("term_2", "vertical")])
        self.assertEqual(self.runtime.titles(), [("term_2", "alpha"), ("term_3", "beta"), ("term_4", "gamma")])

    def test_four_workers_build_two_by_two_and_more_than_four_paginate_numbered_tabs(self):
        result = self.layout(["w1", "w2", "w3", "w4"])
        self.assertEqual(self.runtime.splits(), [("term_2", "horizontal"), ("term_2", "vertical"),
                                                 ("term_3", "vertical")])
        self.assertEqual(result["workers"], [{"name": "w1", "handle": "term_2"}, {"name": "w2", "handle": "term_3"},
                                             {"name": "w3", "handle": "term_4"}, {"name": "w4", "handle": "term_5"}])
        self.assertEqual(len(result["worker_tabs"]), 1)
        self.assertEqual(result["worker_tabs"][0]["title"], WORKERS)
        self.assertEqual(self.runtime.titles(), [("term_2", "w1"), ("term_3", "w2"),
                                                 ("term_4", "w3"), ("term_5", "w4")])

        # 6 workers -> 1 Lead tab + 2 numbered Worker tabs (#1: 2x2 = 4 panes, #2: 2 panes)
        six = ["a", "b", "c", "d", "e", "f"]
        res6 = self.layout(six)
        creates6 = self.runtime.verb("create")
        self.assertEqual(len(creates6), 3)
        self.assertEqual(self.runtime.flag(creates6[0], "--title"), LEAD)
        self.assertEqual(self.runtime.flag(creates6[1], "--title"), f"{WORKERS} #1")
        self.assertIn("--focus", creates6[1])
        self.assertEqual(self.runtime.flag(creates6[2], "--title"), f"{WORKERS} #2")
        self.assertNotIn("--focus", creates6[2])
        self.assertEqual(self.runtime.splits(), [
            ("term_2", "horizontal"), ("term_2", "vertical"), ("term_3", "vertical"),
            ("term_6", "horizontal"),
        ])
        self.assertEqual(self.runtime.titles(), [
            ("term_2", "a"), ("term_3", "b"), ("term_4", "c"), ("term_5", "d"),
            ("term_6", "e"), ("term_7", "f"),
        ])
        self.assertEqual([t["title"] for t in res6["worker_tabs"]], [f"{WORKERS} #1", f"{WORKERS} #2"])
        self.assertEqual([[w["name"] for w in t["workers"]] for t in res6["worker_tabs"]],
                         [["a", "b", "c", "d"], ["e", "f"]])

        # 9 workers -> 3 numbered Worker tabs (#1: 4 panes, #2: 4 panes, #3: 1 pane)
        nine = [f"w{i}" for i in range(1, 10)]
        res9 = self.layout(nine)
        self.assertEqual([t["title"] for t in res9["worker_tabs"]],
                         [f"{WORKERS} #1", f"{WORKERS} #2", f"{WORKERS} #3"])
        self.assertEqual([len(t["workers"]) for t in res9["worker_tabs"]], [4, 4, 1])

    def test_handles_are_read_from_every_response_shape(self):
        for shape, sample in SHAPES.items():
            with self.subTest(shape=shape):
                self.assertEqual(panes.find_handle({"ok": True, "result": sample(7)}), "term_7")
        self.assertEqual(panes.find_handle({"result": {"a": {"b": [{"handle": "term_deep"}]}}}), "term_deep")
        self.assertEqual(panes.find_handle({"result": ["term_list"]}), "term_list")
        self.assertEqual(panes.find_handle({"result": {"handle": "term_with-dash"}}), "term_with-dash")
        self.assertIsNone(panes.find_handle({"result": {"handle": "tab_123"}}))
        self.assertEqual(panes.find_handle({"result": {"terminal": {"id": "term_any_key"}}}), "term_any_key")
        self.assertIsNone(panes.find_handle({"result": {"handle": "term_ trailing"}}))
        self.assertIsNone(panes.find_handle(None))

        result = self.layout(["a", "b", "c", "d"], shapes=("terminal", "pane", "created", "flat"))
        self.assertEqual(result["lead_handle"], "term_1")
        self.assertEqual([w["handle"] for w in result["workers"]], ["term_2", "term_3", "term_4", "term_5"])
        self.assertEqual(self.runtime.splits(), [("term_2", "horizontal"), ("term_2", "vertical"),
                                                 ("term_3", "vertical")])

    def test_wsl_shell_rewrites_drive_paths_for_pane_commands(self):
        self.layout(["alpha"], shell="wsl.exe")
        creates = self.runtime.verb("create")
        self.assertEqual([self.runtime.flag(argv, "--shell") for argv in creates], ["wsl.exe", "wsl.exe"])
        script = panes.to_wsl_path(str(panes.SCRIPT))
        self.assertEqual(self.runtime.flag(creates[0], "--command"), quoted([
            "python3", script, "watch", "--mode", "lead", "--repo", panes.to_wsl_path(str(ROOT)),
            "--log-dir", panes.to_wsl_path(LOGS), "--workers", "alpha"]))
        self.assertEqual(self.runtime.flag(creates[1], "--command"), quoted([
            "python3", script, "watch", "--mode", "worker", "--log-dir", panes.to_wsl_path(LOGS), "--name", "alpha"]))
        with patch.object(panes, "absolute", side_effect=lambda text: text):
            command = panes.watch_command("lead", "C:\\logs dir", workers=["a", "b"], repo="C:\\src\\repo",
                                          lead_log="C:\\logs dir\\lead.log", shell="wsl.exe")
        self.assertEqual(command, quoted([
            "python3", script, "watch", "--mode", "lead", "--repo", "/mnt/c/src/repo", "--log-dir", "/mnt/c/logs dir",
            "--lead-log", "/mnt/c/logs dir/lead.log", "--workers", "a,b"]))
        self.assertEqual(panes.watch_command("worker", LOGS, name="a b", shell="powershell.exe"),
                         quoted(["python3", panes.SCRIPT, "watch", "--mode", "worker", "--log-dir", LOGS, "--name", "a b"]))


class LayoutCliTests(unittest.TestCase):
    def test_cli_resolution_order_and_graceful_absence(self):
        table = {"/explicit/orca": "/explicit/orca", "orca-ide": "/bin/orca-ide", "orca": "/bin/orca"}
        with patch.object(panes.shutil, "which", side_effect=lambda name: table.get(name)):
            self.assertEqual(panes.resolve_cli("/explicit/orca", {"ORCA_CLI_COMMAND": "orca-ide"}), "/explicit/orca")
            self.assertEqual(panes.resolve_cli(None, {"ORCA_CLI_COMMAND": "orca-ide"}), "/bin/orca-ide")
            self.assertEqual(panes.resolve_cli(None, {"ORCA_CLI_COMMAND": "missing"}), "/bin/orca-ide")
        with patch.object(panes.shutil, "which", side_effect=lambda name: {"orca": "/bin/orca"}.get(name)):
            self.assertEqual(panes.resolve_cli(None, {}), "/bin/orca")
        with patch.object(panes.shutil, "which", return_value=None), patch.object(panes, "invoke") as invoke:
            self.assertIsNone(panes.resolve_cli(None, {"ORCA_CLI_COMMAND": "orca-ide"}))
            code, out = run(["layout", "--repo", str(ROOT), "--log-dir", LOGS, "--worker", "alpha"])
            invoke.assert_not_called()
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out), {"ok": False, "reason": "orca_cli_unavailable"})

    def test_orca_failures_and_bad_slugs_report_clean_json(self):
        failure = {"split": {"exit": 1, "stderr": "", "stdout": json.dumps({
            "ok": False, "error": {"code": "runtime_unavailable", "message": "retry via https://relay.example.invalid"}})}}
        with patch.object(panes, "resolve_cli", return_value="orca"), patch.object(panes, "invoke", Runtime(failure=failure)):
            code, out = run(["layout", "--repo", str(ROOT), "--log-dir", LOGS, "--worker", "a", "--worker", "b"])
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out), {"ok": False, "reason": "orca_command_failed", "command": "split",
                                           "code": "runtime_unavailable", "detail": "retry via [REDACTED]"})

        no_handle = {"create": {"exit": 0, "stdout": json.dumps({"ok": True, "result": {"tabId": "tab_9"}}), "stderr": ""}}
        with patch.object(panes, "resolve_cli", return_value="orca"), patch.object(panes, "invoke", Runtime(failure=no_handle)):
            code, out = run(["layout", "--repo", str(ROOT), "--log-dir", LOGS, "--worker", "a"])
        self.assertEqual((code, json.loads(out)["code"]), (1, "handle_missing"))

        with patch.object(panes, "resolve_cli", return_value="orca"), patch.object(panes, "invoke") as invoke:
            code, out = run(["layout", "--repo", str(ROOT), "--log-dir", LOGS, "--worker", "bad*slug"])
            self.assertEqual((code, json.loads(out)["reason"], json.loads(out)["detail"]),
                             (1, "layout_failed", "Invalid worker slug: 'bad*slug'"))
            code, out = run(["layout", "--repo", str(ROOT), "--log-dir", LOGS, "--worker", "a", "--worker", "a"])
            self.assertEqual(json.loads(out)["detail"], "Worker slugs must be unique")
            invoke.assert_not_called()

    def test_help_lists_both_subcommands(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), self.assertRaises(SystemExit) as caught:
            panes.main(["--help"])
        self.assertEqual(caught.exception.code, 0)
        self.assertIn("{layout,watch}", out.getvalue())


class SanitizeTests(unittest.TestCase):
    def test_secrets_and_endpoints_are_redacted_idempotently(self):
        cases = {
            "Authorization: Bearer tok-secret": "Authorization: [REDACTED]",
            "Authorization: Basic dXNlcjpwYXNz": "Authorization: [REDACTED]",
            "with Bearer tok-secret": "with Bearer [REDACTED]",
            "export KEY=sk-secret-999999": "export KEY=[REDACTED]",
            "at https://private-relay.example.invalid/v1 now": "at [REDACTED] now",
            "see http://10.0.0.5:8080/a)b": "see [REDACTED])b",
            '{"apiKey": "secret-val"}': '{"apiKey": "[REDACTED]"}',
            "api_key: secret-val": "api_key: [REDACTED]",
            "token=secret-val": "token=[REDACTED]",
            '"access_token": "eyJhbGciOi.abc", "n": 1}': '"access_token": "[REDACTED]", "n": 1}',
            "OPENAI_SECRET=abc": "OPENAI_SECRET=[REDACTED]",
            "password: hunter2}": "password: [REDACTED]}",
            '"secret": ["a","b"]': '"secret": [REDACTED]',
            "--token ghp_1234567890": "--token [REDACTED]",
            "--password hunter2 --user me": "--password [REDACTED] --user me",
        }
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(panes.sanitize(text), expected)
                self.assertEqual(panes.sanitize(expected), expected)

    def test_ordinary_text_survives(self):
        for text in ("task-123 risk-002 desk-4", "the token count is 12", "tokens: {\"input\": 5}",
                     "Bearer of the news", "Basic input validation", "sk-1 stays",
                     "authorization granted by the user", "file.ts token.ts password-reset.md"):
            with self.subTest(text=text):
                self.assertEqual(panes.sanitize(text), text)

    def check(self, cases):
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(panes.sanitize(text), expected)
                self.assertEqual(panes.sanitize(expected), expected)

    def test_quoted_key_values_redact_spaces_and_commas_but_keep_quotes(self):
        self.check({
            "api_key: 'secret val, more'": "api_key: '[REDACTED]'",
            'token: "a b, c"': 'token: "[REDACTED]"',
            'authToken: "secret val, more"': 'authToken: "[REDACTED]"',
            "clientSecret: 'a b, c'": "clientSecret: '[REDACTED]'",
            '"myApiKey": "sk live, key"': '"myApiKey": "[REDACTED]"',
            'Authorization: "Bearer abc def"': 'Authorization: "[REDACTED]"',
        })

    def test_camel_case_and_compound_secret_keys_are_redacted(self):
        self.check({
            "authToken: abc123": "authToken: [REDACTED]",
            "accessToken=abc": "accessToken=[REDACTED]",
            "clientSecret: abc": "clientSecret: [REDACTED]",
            "myApiKey = abc": "myApiKey = [REDACTED]",
            "API_TOKEN=abc": "API_TOKEN=[REDACTED]",
            '"authToken": "abc"': '"authToken": "[REDACTED]"',
            "--auth-token ghp_1234567890": "--auth-token [REDACTED]",
            "--auth-token=abc": "--auth-token=[REDACTED]",
        })

    def test_uppercase_bearer_tokens_are_redacted(self):
        self.check({
            "BEARER tok-secret": "BEARER [REDACTED]",
            "Authorization: BEARER tok-secret": "Authorization: [REDACTED]",
            "bearer TOK_SECRET": "bearer [REDACTED]",
        })

    def test_escaped_json_quotes_in_secret_values_are_redacted(self):
        self.check({
            '{"apiKey": "abc\\"def"}': '{"apiKey": "[REDACTED]"}',
            "apiKey: 'a\\'b'": "apiKey: '[REDACTED]'",
            '--api-key "a\\"b c"': '--api-key "[REDACTED]"',
        })

    def test_escaped_outer_json_quotes_are_redacted(self):
        self.check({
            '{\\"apiKey\\": \\"escaped-secret-val\\"}': '{\\"apiKey\\": \\"[REDACTED]\\"}',
            '{\\"apiKey\\": \\"escaped secret, val\\", \\"n\\": 1}': '{\\"apiKey\\": \\"[REDACTED]\\", \\"n\\": 1}',
            '{\\"apiKey\\": \\"p@ss\\\\\\"word\\"}': '{\\"apiKey\\": \\"[REDACTED]\\"}',
            '{\\"authorization\\": \\"Bearer escaped val, x\\"}': '{\\"authorization\\": \\"[REDACTED]\\"}',
            '{\\"Authorization\\": \\"Basic dXNl cjpwYXNz\\"}': '{\\"Authorization\\": \\"[REDACTED]\\"}',
            'curl -H \'{\\"apiKey\\": \\"a b, c\\"}\' --user me': 'curl -H \'{\\"apiKey\\": \\"[REDACTED]\\"}\' --user me',
            '--api-key \\"escaped val, x\\"': '--api-key \\"[REDACTED]\\"',
            '--auth-token \\"escaped val, x\\"': '--auth-token \\"[REDACTED]\\"',
            '{\\"apiKey\\": \\"cut off': '{\\"apiKey\\": \\"[REDACTED]',
        })

    def test_quoted_cli_secret_flags_are_redacted(self):
        self.check({
            '--api-key "secret val, more"': '--api-key "[REDACTED]"',
            "--auth-token 'secret val, more'": "--auth-token '[REDACTED]'",
            'run --access-token "x y" --user me': 'run --access-token "[REDACTED]" --user me',
        })

    def test_benign_token_counts_and_token_dicts_survive(self):
        for text in ("the token count is 12", 'tokens: {"input": 5}', "tokens input 5",
                     "my tokenizer: broken", "--token-refresh true"):
            with self.subTest(text=text):
                self.assertEqual(panes.sanitize(text), text)


class WatchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.logs = self.folder / "logs"
        self.logs.mkdir()

    def write(self, name, events, partial=""):
        (self.logs / name).write_text("".join(json.dumps(event) + "\n" for event in events) + partial, encoding="utf-8")

    def test_worker_once_formats_events_and_redacts_secrets(self):
        self.write("pr-002a.jsonl", [
            {"type": "step_start", "timestamp": 1731617060304, "sessionID": "ses_1", "messageID": "msg_1"},
            {"type": "text", "timestamp": 1731617060305, "part": {"type": "text", "text":
                'Calling {"apiKey": "secret-val"} at https://private-relay.example.invalid/v1\nwith Bearer tok-secret'}},
            {"type": "tool_use", "timestamp": 1731617060306, "part": {"type": "tool", "tool": "bash", "callID": "call_1",
             "state": {"status": "completed", "input": {"command": "export OPENAI_API_KEY=sk-secret-999999"}}}},
            {"type": "tool_use", "timestamp": 1731617060307, "tool": "read", "callID": "call_2", "input": {"filePath": "/w/src/app.ts"}},
            {"type": "error", "timestamp": 1731617060308, "errors": [{"name": "ProviderError", "data": {
                "message": "401 from https://private-relay.example.invalid/v1 token=secret-val"}}]},
            {"type": "step_finish", "timestamp": 1731617060309, "finish": "stop", "cost": 0.0123,
             "tokens": {"input": 120, "output": 34}},
            {"type": "lifecycle_start", "sessionID": "ses_1"},
        ], partial='{"type": "text", "part": {"text": "truncated')
        self.write("other.jsonl", [{"type": "text", "timestamp": 1, "part": {"text": "OTHER-WORKER"}}])
        code, out = run(["watch", "--mode", "worker", "--log-dir", str(self.logs), "--name", "pr-002a", "--once"])
        self.assertEqual(code, 0)
        for secret in ("sk-secret-999999", "tok-secret", "private-relay.example.invalid", "secret-val",
                       "https://", "http://", "OTHER-WORKER", "truncated", "\x1b[2J"):
            self.assertNotIn(secret, out)
        self.assertIn("== worker pr-002a ==", out)
        self.assertIn("-- pr-002a.jsonl", out)
        self.assertIn(" 7 events", out)
        for expected in ("step_start",
                         'text       Calling {"apiKey": "[REDACTED]"} at [REDACTED]',
                         "           with Bearer [REDACTED]",
                         "tool_use   bash  export OPENAI_API_KEY=[REDACTED]  [completed]",
                         "tool_use   read  /w/src/app.ts",
                         "error      401 from [REDACTED] token=[REDACTED]",
                         "step_finish finish=stop in=120 out=34 cost=0.0123"):
            self.assertIn(expected, out)
        code, out = run(["watch", "--mode", "worker", "--log-dir", str(self.logs), "--name", "pr-002a", "--once",
                         "--limit", "2"])
        self.assertEqual(code, 0)
        self.assertIn("step_finish", out)
        self.assertNotIn("step_start", out)
        code, out = run(["watch", "--mode", "worker", "--log-dir", str(self.logs), "--once"])
        self.assertIn("OTHER-WORKER", out)
        self.assertIn("pr-002a.jsonl", out)
        code, out = run(["watch", "--mode", "worker", "--log-dir", str(self.folder / "missing"), "--name", "x", "--once"])
        self.assertEqual((code, out.strip()), (0, "== worker x ==\n(no log yet)"))

    def test_step_finish_reads_nested_part_before_event(self):
        def row(event):
            return panes.format_event(dict({"type": "step_finish", "timestamp": 1}, **event))[0].split(" ", 1)[1]
        self.assertEqual(row({"finish": "length", "reason": "event", "tokens": {"input": 9, "output": 9}, "cost": 0.9,
                              "part": {"reason": "stop", "tokens": {"input": 120, "output": 34}, "cost": 0.0123}}),
                         "step_finish finish=stop in=120 out=34 cost=0.0123")
        self.assertEqual(row({"finish": "tool-calls", "cost": 0.5, "part": {"finish": "length", "cost": 0}}),
                         "step_finish finish=length in=- out=- cost=0")
        self.assertEqual(row({"finish": "stop", "tokens": {"input": 7, "output": 3}, "cost": 0.5}),
                         "step_finish finish=stop in=7 out=3 cost=0.5")
        self.assertEqual(row({"reason": "end", "tokens": {"input": 2}}), "step_finish finish=end in=2 out=-")
        self.assertEqual(row({"part": {"text": "ignored"}}), "step_finish finish=- in=- out=-")
        self.write("nested.jsonl", [{"type": "step_finish", "timestamp": 1731617060309, "finish": "stop",
                                     "part": {"reason": "tool-calls", "tokens": {"output": 5}}}])
        code, out = run(["watch", "--mode", "worker", "--log-dir", str(self.logs), "--name", "nested", "--once"])
        self.assertEqual(code, 0)
        self.assertIn("step_finish finish=tool-calls in=- out=5", out)

    def test_lead_once_renders_branches_workers_and_lead_log(self):
        repo = self.folder / "repo"
        subprocess.run(["git", "init", "-q", str(repo)], check=True)
        git(repo, "commit", "-qm", "Fixture", "--allow-empty")
        branch = git(repo, "rev-parse", "--abbrev-ref", "HEAD")
        self.write("alpha.jsonl", [{"type": "step_start", "timestamp": 1731617060304},
                                   {"type": "text", "timestamp": 1731617060305, "part": {"text": "done"}}])
        self.write("beta-attempt-2.jsonl", [{"type": "step_finish", "timestamp": 1731617060306, "finish": "stop"}])
        lead_log = self.folder / "lead.log"
        lead_log.write_text("".join(f"line {n}\n" for n in range(30)) + "final token=lead-secret-value\n", encoding="utf-8")
        code, out = run(["watch", "--mode", "lead", "--repo", str(repo), "--log-dir", str(self.logs), "--workers",
                         "alpha,beta, gamma", "--lead-log", str(lead_log), "--once", "--tail", "3"])
        self.assertEqual(code, 0)
        self.assertIn(f"* {branch} ", out)
        self.assertIn("alpha  alpha.jsonl", out)
        self.assertIn(" 2 events", out)
        self.assertIn("beta  beta-attempt-2.jsonl", out)
        self.assertIn(" 1 events  last: ", out)
        self.assertIn("gamma  (no log yet)", out)
        self.assertIn("== lead log lead.log (tail 3) ==", out)
        self.assertIn("line 29", out)
        self.assertNotIn("line 27", out)
        self.assertIn("final token=[REDACTED]", out)
        self.assertNotIn("lead-secret-value", out)
        self.assertNotIn("\x1b[2J", out)

        (self.logs / "alpha.jsonl").write_text("", encoding="utf-8")
        code, out = run(["watch", "--mode", "lead", "--log-dir", str(self.logs), "--workers", "alpha", "--once"])
        self.assertEqual(code, 0)
        self.assertIn("(no --repo)", out)
        self.assertIn("alpha  alpha.jsonl  0 B  0 events", out)

    def test_git_target_switches_to_git_exe_for_windows_drive_checkouts_under_wsl(self):
        checkout = PurePosixPath("/mnt/c/Users/x/wt")
        with patch.object(panes, "is_wsl", return_value=True), \
                patch.object(panes, "needs_windows_git", return_value=True), \
                patch.object(panes.shutil, "which", return_value="/mnt/c/Git/cmd/git.exe") as which:
            self.assertEqual(panes.git_target(checkout), ("/mnt/c/Git/cmd/git.exe", "C:\\Users\\x\\wt"))
            which.assert_called_once_with("git.exe")
        with patch.object(panes, "is_wsl", return_value=True), \
                patch.object(panes, "needs_windows_git", return_value=True), \
                patch.object(panes.shutil, "which", return_value=None), \
                patch.object(panes, "GIT_EXE_FALLBACK", "__missing__"):
            self.assertEqual(panes.git_target(checkout), ("git", str(checkout)))
        with patch.object(panes, "is_wsl", return_value=False), patch.object(panes.shutil, "which") as which:
            self.assertEqual(panes.git_target(checkout), ("git", str(checkout)))
            which.assert_not_called()
        pointer = self.folder / ".git"
        pointer.write_text("gitdir: C:/Users/x/.git/worktrees/wt\n", encoding="utf-8")
        self.assertTrue(panes.needs_windows_git(self.folder))
        pointer.write_text("gitdir: /home/u/.git/worktrees/wt\n", encoding="utf-8")
        self.assertFalse(panes.needs_windows_git(self.folder))
        self.assertEqual(panes.to_wsl_path("D:/People\\Bo"), "/mnt/d/People/Bo")
        self.assertEqual(panes.to_wsl_path("/home/u/repo"), "/home/u/repo")
        with self.assertRaises(ValueError):
            panes.to_windows_path("/home/u/repo")


if __name__ == "__main__":
    unittest.main()
