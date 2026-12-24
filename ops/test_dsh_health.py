"""Offline DSH diagnostics. No live service, user files or installed Node packages required."""
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().with_name("check-dsh-health.py")
spec = importlib.util.spec_from_file_location("dsh_health", SCRIPT)
health = importlib.util.module_from_spec(spec)
spec.loader.exec_module(health)
CANARY = "private-DO-NOT-PRINT"
HOME = SCRIPT.parent / CANARY
RUN_ID = "4d29a1f6-90fc-4474-a3b8-c882785821e8"


class OfflineChecks(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            "HAINAN_HARNESS_HOME": str(HOME), "HAINAN_HARNESS_NODE": str(HOME / health.NODE),
            "DEEPSEEK_API_KEY": CANARY, "DEEPSEEK_MODEL": CANARY, "NODE_OPTIONS": CANARY,
            "HAINAN_REQUEST_METER": CANARY, "HAINAN_POLICY_RAG_INDEX": CANARY,
            "HTTPS_PROXY": CANARY, "APP_DATA_DIR": CANARY,
        }, clear=True))
        self.pins, self.minimum = health.requirements()
        self.enterContext(patch.object(Path, "is_dir", return_value=True))
        self.enterContext(patch.object(Path, "is_file", return_value=True))
        real_manifest = health.manifest
        self.bad = {}

        def manifest(path):
            if path.parent == health.SCRIPTS:
                return real_manifest(path)
            self.assertEqual(path.parent.parent, HOME / "node_modules/@deepseek-ai")
            name = path.parent.name
            if isinstance(self.bad.get(name), Exception):
                raise self.bad[name]
            return {"name": "@deepseek-ai/" + name, "version": self.bad.get(name, self.pins[name])}

        self.enterContext(patch.object(health, "manifest", side_effect=manifest))
        version = self.pins["dsh-agent-loop"]
        self.receipt = {"ok": True, "engine": "deepseek-harness", "runtimeVersion": version,
                        "mode": "tool-only", "modelCalls": 0, "runId": RUN_ID, "callId": RUN_ID,
                        "usedTools": ["route_tariff_turn"], "scene": "journey", "action": "local",
                        "capability": "browser-only", "private": CANARY}
        self.results = {
            "--version": ("v%d.%d.%d" % self.minimum).encode(),
            "--health": json.dumps({"loaded": True, "version": version}).encode(),
            "dispatch": json.dumps(self.receipt).encode(),
        }
        self.run = self.enterContext(patch.object(subprocess, "run", side_effect=self.child))

    def child(self, args, **options):
        action = args[-1]
        self.assertEqual(options["env"], {} if action == "--version" else {"HAINAN_HARNESS_HOME": str(HOME)})
        self.assertEqual(options["stderr"], subprocess.DEVNULL)
        self.assertGreater(options["timeout"], 0)
        self.assertFalse(options.get("shell"))
        self.assertEqual(options["input"], b'{"scene":"journey","kind":"local"}' if action == "dispatch" else b"")
        if action != "--version":
            self.assertIn("--permission", args)
            self.assertEqual(args[-2], "turn.mjs" if action == "dispatch" else "agent.mjs")
            self.assertFalse(any(arg.startswith("--allow-") and not arg.startswith("--allow-fs-read=")
                                 for arg in args))
        out = self.results[action]
        if isinstance(out, Exception):
            raise out
        return subprocess.CompletedProcess(args, 0, stdout=out, stderr=CANARY.encode())

    def layers(self, ok=False):
        result = health.diagnose()
        self.assertNotIn(CANARY, json.dumps(result))
        self.assertEqual(result["scope"], "offline")
        self.assertEqual(result["providerStatus"], "not_checked")
        self.assertIs(result["generated"], False)
        self.assertIs(result["ok"], ok)
        return result["layers"]

    def test_only_version_load_and_zero_model_dispatch(self):
        rows = self.layers(ok=True)
        self.assertTrue(all(item["state"] == "ok" for item in rows.values()))
        self.assertEqual(rows["dispatch"]["modelCalls"], 0)
        self.assertNotIn(RUN_ID, json.dumps(rows))
        self.assertEqual([c.args[0][-1] for c in self.run.call_args_list], ["--version", "--health", "dispatch"])

    def test_missing_or_corrupt_core_prevents_execution(self):
        self.bad.update({"dsh-agent-loop": FileNotFoundError(CANARY), "cordis": ValueError(CANARY),
                         "dsh-tools": CANARY})
        rows = self.layers()
        self.assertEqual(rows["dependencies"]["packages"],
                         {"cordis": "unreadable", "dsh-agent-loop": "missing", "dsh-tools": "mismatch"})
        self.assertEqual([rows[k]["state"] for k in ("load", "dispatch")], ["skipped", "skipped"])
        self.assertEqual(self.run.call_count, 1)

    def test_provider_plugin_missing_dispatch_still_works(self):
        self.bad["dsh-llm-deepseek"] = FileNotFoundError()
        rows = self.layers()
        self.assertEqual(rows["load"]["state"], "skipped")
        self.assertEqual(rows["dispatch"]["state"], "ok")

    def test_web_and_site_plugins_degrade_separately(self):
        self.bad["dsh-web"] = FileNotFoundError()
        self.bad["dsh-mcp-client"] = FileNotFoundError()
        self.assertEqual(self.layers(ok=True)["dependencies"]["state"], "warning")
        self.bad = {"dsh-skill": FileNotFoundError()}
        self.assertEqual(self.layers()["dependencies"]["state"], "error")

    def test_invalid_config_is_not_conflated_with_unavailable_runtime(self):
        os.environ.update(DEEPSEEK_MODEL=" ", AI_TASKS_PER_DAY="0", AI_CALLS_PER_DAY=CANARY,
                          AI_CALLS_PER_5MIN="-2")
        rows = self.layers()
        self.assertEqual(rows["limits"]["variables"], {"AI_TASKS_PER_DAY": "disabled",
                         "AI_CALLS_PER_DAY": "invalid", "AI_CALLS_PER_5MIN": "invalid"})
        self.assertEqual(rows["model"]["state"], "error")
        self.assertEqual(rows["dispatch"]["state"], "ok")

    def test_credential_fallback_never_reads_contents(self):
        os.environ["DEEPSEEK_API_KEY"] = "   "
        with patch.object(Path, "open", side_effect=AssertionError), patch.object(Path, "stat") as stat:
            stat.return_value.st_size = 1
            self.assertEqual(health.credentials()["state"], "warning")
            stat.return_value.st_size = 0
            self.assertEqual(health.credentials()["state"], "error")
            with patch.object(Path, "is_file", return_value=False):
                self.assertEqual(health.credentials()["state"], "error")

    def test_old_unstartable_or_malformed_node(self):
        for output in (b"v20.8.0", CANARY.encode(), OSError(CANARY), subprocess.TimeoutExpired(CANARY, 10)):
            self.results["--version"] = output
            rows = self.layers()
            self.assertEqual(rows["node"]["state"], "error")
            self.assertEqual(rows["dispatch"]["state"], "skipped")

    def test_probe_failures_are_independent_and_redacted(self):
        self.results["--health"] = subprocess.TimeoutExpired(CANARY, 10)
        self.assertEqual(self.layers()["dispatch"]["state"], "ok")
        self.results["dispatch"] = OSError(CANARY)
        rows = self.layers()
        self.assertEqual(rows["load"]["code"], "timeout")
        self.assertEqual(rows["dispatch"]["code"], "start_failed")

    def test_missing_entry_script_does_not_hide_a_working_loader(self):
        with patch.object(Path, "is_file", lambda path: path.name != "tool-only.mjs"):
            rows = self.layers()
        self.assertEqual(rows["load"]["state"], "ok")
        self.assertEqual(rows["dispatch"]["code"], "scripts_missing")
        self.assertEqual(rows["dispatch"]["files"], ["tool-only.mjs"])
        self.assertEqual(self.run.call_count, 2)

    def test_nonzero_exit_or_invalid_load_record_cannot_pass(self):
        failed = subprocess.CompletedProcess([], 1, stdout=CANARY.encode(), stderr=CANARY.encode())
        with patch.object(health, "invoke", return_value=failed):
            row = health.probe(HOME / health.NODE, HOME, self.pins["dsh-agent-loop"], dispatch=False)
        self.assertEqual(row["code"], "process_failed")
        self.assertNotIn(CANARY, json.dumps(row))
        self.results["--health"] = json.dumps({"loaded": True, "version": self.pins["dsh-agent-loop"],
                                               "extra": CANARY}).encode()
        rows = self.layers()
        self.assertEqual(rows["load"]["code"], "invalid_receipt")
        self.assertEqual(rows["dispatch"]["state"], "ok")

    def test_bundled_node_precedes_path_but_not_explicit_setting(self):
        self.assertEqual(health.find_node(HOME), HOME / health.NODE)
        os.environ.pop("HAINAN_HARNESS_NODE")
        with patch.object(health.shutil, "which", return_value=str(HOME / "fallback" / health.NODE)):
            self.assertEqual(health.find_node(HOME), HOME / "bin" / health.NODE)
            with patch.object(Path, "is_file", return_value=False):
                self.assertEqual(health.find_node(HOME), HOME / "fallback" / health.NODE)

    def test_untrusted_receipts_fail_closed(self):
        for change in ({"runId": CANARY}, {"callId": CANARY}, {"mode": "agent-loop"},
                       {"runtimeVersion": CANARY}, {"modelCalls": 1}, {"modelCalls": False},
                       {"usedTools": []}, {"action": "resolve"}, {"ok": 1}):
            self.results["dispatch"] = json.dumps({**self.receipt, **change}).encode()
            self.assertEqual(self.layers()["dispatch"]["state"], "error")
        for output in (b"{", b"[]", b"0" * 1601, b"\xff"):
            self.results["dispatch"] = output
            self.assertEqual(self.layers()["dispatch"]["state"], "error")

    def test_broken_contract_is_separate_from_runtime(self):
        with patch.object(health, "requirements", side_effect=ValueError(CANARY)):
            rows = self.layers()
        self.assertEqual(rows["contract"]["state"], "error")
        self.assertEqual(rows["runtime"]["state"], "ok")
        self.assertEqual(rows["dispatch"]["state"], "skipped")

    def test_no_relative_or_remote_executable(self):
        for path in (CANARY, "//" + CANARY + "/share/" + health.NODE, str(HOME / "echo.cmd")):
            os.environ.update(HAINAN_HARNESS_NODE=path, HAINAN_HARNESS_HOME="//" + CANARY + "/share")
            rows = self.layers()
            self.assertEqual(rows["runtime"]["state"], "error")
            self.assertEqual(rows["node"]["state"], "error")
        self.run.assert_not_called()

    def test_cli_never_prints_exceptions_or_arguments(self):
        with patch.object(health, "diagnose", side_effect=RuntimeError(CANARY)), \
                patch.object(sys, "argv", ["cli"]), patch.object(sys, "stdout", io.StringIO()) as stream:
            self.assertEqual(health.main(), 1)
            self.assertFalse(json.loads(stream.getvalue())["ok"])
            sys.argv.append(CANARY)
            self.assertEqual(health.main(), 2)
            self.assertNotIn(CANARY, stream.getvalue())


class CliTest(unittest.TestCase):
    def test_bad_runtime_and_config_together_without_node_or_service(self):
        env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR") if k in os.environ}
        env.update(DEEPSEEK_API_KEY=CANARY, DEEPSEEK_MODEL=" " + CANARY,
                   HAINAN_HARNESS_HOME=str(SCRIPT / CANARY), HAINAN_HARNESS_NODE=str(SCRIPT / CANARY))
        proc = subprocess.run([sys.executable, "-I", "-B", "-S", "-X", "utf8", str(SCRIPT)],
                              env=env, input=b"", capture_output=True, timeout=10)
        self.assertEqual(proc.returncode, 1)
        self.assertFalse(proc.stderr)
        self.assertNotIn(CANARY, proc.stdout.decode())
        rows = json.loads(proc.stdout)["layers"]
        self.assertEqual([rows[k]["state"] for k in ("runtime", "node", "model")], ["error"] * 3)
        self.assertEqual(rows["dispatch"]["state"], "skipped")


if __name__ == "__main__":
    unittest.main()
