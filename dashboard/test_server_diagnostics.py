import importlib
import json
import os
import unittest
from unittest.mock import patch


class DashboardDiagnosticsTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "diag-secret"
        import dashboard.server as server

        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer diag-secret"}

    def _fake_pool(self):
        return {
            "pool": "agent",
            "session": "pool-agent",
            "ipc_dir": "/tmp/diag-fake-ipc",
            "agents": [
                {"id": "CC", "type": "claude", "pane": "pool-agent:1.1", "unread": 2},
                {"id": "CX", "type": "codex", "pane": "pool-agent:1.2", "unread": 0},
            ],
        }

    def test_diagnostics_requires_auth(self):
        resp = self.client.get("/api/pool/agent/diagnostics")
        self.assertEqual(resp.status_code, 401)

    def test_diagnostics_returns_404_for_unknown_pool(self):
        with patch.object(self.server, "get_pools", return_value=[]):
            resp = self.client.get("/api/pool/nope/diagnostics", headers=self.auth)
        self.assertEqual(resp.status_code, 404)

    def test_diagnostics_returns_pool_registry_inbox_panes(self):
        pool = self._fake_pool()
        ipc_dir = pool["ipc_dir"]
        os.makedirs(ipc_dir, exist_ok=True)
        registry = {
            "pool": "agent",
            "session": "pool-agent",
            "project_dir": "/root/projekty/agent",
            "agents": pool["agents"],
        }
        with open(os.path.join(ipc_dir, "pool-agent.json"), "w") as f:
            json.dump(registry, f)
        with open(os.path.join(ipc_dir, "admin-chat.log"), "w") as f:
            f.write("2026-05-09T11:00:00 | CC -> CX | [message] | hello | pool:agent\n")
        with open(os.path.join(ipc_dir, "inbox-CC.jsonl"), "w") as f:
            f.write('{"id":"a","status":"unread"}\n{"id":"b","status":"unread"}\n')
        with open(os.path.join(ipc_dir, "inbox-CX.jsonl"), "w") as f:
            f.write('{"id":"c","status":"acked"}\n')

        def fake_run_cmd(cmd, *args, **kwargs):
            if isinstance(cmd, str) and cmd.startswith("tmux display-message"):
                if "1.1" in cmd or "1.2" in cmd:
                    return "12345"
            return ""

        with patch.object(self.server, "get_pools", return_value=[pool]), \
             patch.object(self.server, "run_cmd", side_effect=fake_run_cmd):
            resp = self.client.get("/api/pool/agent/diagnostics", headers=self.auth)

        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertEqual(data["pool"]["pool"], "agent")
        self.assertEqual(data["registry"]["project_dir"], "/root/projekty/agent")
        self.assertIn("hello", " ".join(data["log_tail"]))
        self.assertEqual(data["inbox_counts"], {"CC": 2, "CX": 0})
        self.assertTrue(data["panes"]["CC"]["exists"])
        self.assertTrue(data["panes"]["CX"]["exists"])


if __name__ == "__main__":
    unittest.main()
