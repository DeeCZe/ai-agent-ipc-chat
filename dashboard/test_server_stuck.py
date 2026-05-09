import importlib
import json
import os
import shutil
import tempfile
import time
import unittest
from unittest.mock import patch


class DashboardStuckTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "stuck-secret"
        import dashboard.server as server

        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer stuck-secret"}
        self.tmpdir = tempfile.mkdtemp(prefix="stuck-test-")
        self.pool = {
            "pool": "agent",
            "session": "pool-agent",
            "ipc_dir": self.tmpdir,
            "agents": [
                {"id": "CC", "type": "claude", "pane": "pool-agent:1.1"},
                {"id": "CX", "type": "codex", "pane": "pool-agent:1.2"},
            ],
        }

    def tearDown(self):
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def _write_inbox(self, agent_id, age_seconds, count=1):
        path = os.path.join(self.tmpdir, f"inbox-{agent_id}.jsonl")
        with open(path, "w") as f:
            for i in range(count):
                f.write('{"id":"%s%d","status":"unread"}\n' % (agent_id, i))
        old = time.time() - age_seconds
        os.utime(path, (old, old))

    def test_stuck_404_unknown(self):
        with patch.object(self.server, "get_pools", return_value=[]):
            resp = self.client.get("/api/pool/nope/stuck", headers=self.auth)
        self.assertEqual(resp.status_code, 404)

    def test_no_warnings_when_idle_under_threshold(self):
        self._write_inbox("CC", age_seconds=60, count=1)  # 1 minute old
        with patch.object(self.server, "get_pools", return_value=[self.pool]), \
             patch.object(self.server, "run_cmd", return_value="123"):
            resp = self.client.get(
                "/api/pool/agent/stuck?unread_minutes=10&idle_minutes=60",
                headers=self.auth,
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["warnings"], [])

    def test_unread_old_warning(self):
        self._write_inbox("CC", age_seconds=20 * 60, count=2)  # 20 min old
        with patch.object(self.server, "get_pools", return_value=[self.pool]), \
             patch.object(self.server, "run_cmd", return_value="123"):
            resp = self.client.get(
                "/api/pool/agent/stuck?unread_minutes=10",
                headers=self.auth,
            )
        warnings = resp.get_json()["warnings"]
        unread_warnings = [w for w in warnings if w["reason"] == "unread_old"]
        self.assertTrue(unread_warnings)
        self.assertEqual(unread_warnings[0]["agent"], "CC")

    def test_pane_missing_warning(self):
        def fake_run(cmd, *args, **kwargs):
            # CC pane exists, CX pane missing
            if "1.1" in (cmd if isinstance(cmd, str) else ""):
                return "123"
            return ""

        with patch.object(self.server, "get_pools", return_value=[self.pool]), \
             patch.object(self.server, "run_cmd", side_effect=fake_run):
            resp = self.client.get("/api/pool/agent/stuck", headers=self.auth)
        warnings = resp.get_json()["warnings"]
        pane_warnings = [w for w in warnings if w["reason"] == "pane_missing"]
        self.assertTrue(pane_warnings)
        agents = {w["agent"] for w in pane_warnings}
        self.assertIn("CX", agents)


if __name__ == "__main__":
    unittest.main()
