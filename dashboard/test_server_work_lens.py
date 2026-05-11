import importlib
import json
import os
import shutil
import tempfile
import unittest
from unittest.mock import MagicMock, patch


class WorkLensTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "wl-secret"
        import dashboard.server as server

        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer wl-secret"}
        self.tmp = tempfile.mkdtemp(prefix="wl-")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _fake_pool(self):
        return {
            "pool": "agent",
            "session": "pool-agent",
            "ipc_dir": self.tmp,
            "agents": [
                {"id": "CC", "type": "claude", "pane": "pool-agent:1.1"},
            ],
        }

    def _write_inbox(self, agent, records):
        inbox = os.path.join(self.tmp, f"inbox-{agent}.jsonl")
        with open(inbox, "w", encoding="utf-8") as f:
            for rec in records:
                f.write(json.dumps(rec) + "\n")
        return inbox

    def test_work_context_requires_auth(self):
        resp = self.client.get("/api/pool/agent/agent/CC/work-context")
        self.assertEqual(resp.status_code, 401)

    def test_work_context_404_unknown_pool(self):
        with patch.object(self.server, "find_pool", return_value=None):
            resp = self.client.get(
                "/api/pool/nope/agent/CC/work-context", headers=self.auth
            )
        self.assertEqual(resp.status_code, 404)

    def test_work_context_404_unknown_agent(self):
        pool = self._fake_pool()
        with patch.object(self.server, "find_pool", return_value=pool), patch.object(
            self.server, "resolve_pane", return_value=""
        ):
            resp = self.client.get(
                "/api/pool/agent/agent/NOSUCH/work-context", headers=self.auth
            )
        self.assertEqual(resp.status_code, 404)

    def test_work_context_200_happy(self):
        pool = self._fake_pool()
        # Inbox with one recent task targeted at CC.
        self._write_inbox(
            "CC",
            [
                {
                    "ts": "2099-01-01T00:00:00+00:00",
                    "from": "CX",
                    "to": "CC",
                    "type": "task",
                    "body": "do thing",
                }
            ],
        )
        fake_cap = MagicMock(
            returncode=0,
            stdout="\x1b[31msome ansi\x1b[0m\nrunning pytest dashboard/\nOK\n",
        )
        with patch.object(
            self.server, "find_pool", return_value=pool
        ), patch.object(
            self.server, "resolve_pane", return_value="pool-agent:1.1"
        ), patch.object(self.server.subprocess, "run", return_value=fake_cap):
            resp = self.client.get(
                "/api/pool/agent/agent/CC/work-context", headers=self.auth
            )
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertEqual(data["pool"], "agent")
        self.assertEqual(data["agent"], "CC")
        self.assertEqual(data["pane"], "pool-agent:1.1")
        self.assertIsNone(data["cwd"])
        self.assertIsNone(data["git_status"])
        self.assertIsNone(data["git_diff_stat"])
        self.assertIn("running pytest dashboard/", data["pane_tail"])
        self.assertNotIn("\x1b[", data["pane_tail"])  # ANSI stripped
        self.assertEqual(len(data["recent_ipc"]), 1)
        self.assertEqual(data["recent_ipc"][0]["from"], "CX")
        self.assertIsNotNone(data["last_test_command"])
        self.assertIn("pytest", data["last_test_command"])
        self.assertIn(data["stale"], ("active", "stale", "frozen"))
        self.assertIn("fetched_at", data)


if __name__ == "__main__":
    unittest.main()
