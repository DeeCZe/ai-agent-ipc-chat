import importlib
import os
import unittest
from unittest.mock import patch


class DashboardTaskComposerTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "task-secret"
        import dashboard.server as server

        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer task-secret"}
        self.pool = {
            "pool": "agent",
            "session": "pool-agent",
            "ipc_dir": "/tmp/diag-fake-ipc",
            "agents": [
                {"id": "CC", "type": "claude"},
                {"id": "CX", "type": "codex"},
            ],
        }

    def test_requires_pool_target_message(self):
        resp = self.client.post("/api/task", json={}, headers=self.auth)
        self.assertEqual(resp.status_code, 400)

    def test_rejects_unknown_type(self):
        with patch.object(self.server, "get_pools", return_value=[self.pool]):
            resp = self.client.post(
                "/api/task",
                json={"pool": "agent", "target": "CC", "type": "garbage", "message": "hi"},
                headers=self.auth,
            )
        self.assertEqual(resp.status_code, 400)
        self.assertIn("type", resp.get_json().get("error", "").lower())

    def test_rejects_unknown_target(self):
        with patch.object(self.server, "get_pools", return_value=[self.pool]):
            resp = self.client.post(
                "/api/task",
                json={"pool": "agent", "target": "ZZ", "type": "task", "message": "hi"},
                headers=self.auth,
            )
        self.assertEqual(resp.status_code, 400)
        self.assertIn("target", resp.get_json().get("error", "").lower())

    def test_rejects_unknown_pool(self):
        with patch.object(self.server, "get_pools", return_value=[]):
            resp = self.client.post(
                "/api/task",
                json={"pool": "ghost", "target": "ALL", "type": "message", "message": "hi"},
                headers=self.auth,
            )
        self.assertEqual(resp.status_code, 404)

    def test_dispatches_task_via_ipc_send(self):
        calls = []

        def fake_run(cmd, *args, **kwargs):
            calls.append(cmd)
            class R:
                returncode = 0
                stdout = ""
                stderr = ""
            return R()

        with patch.object(self.server, "get_pools", return_value=[self.pool]), \
             patch.object(self.server.subprocess, "run", side_effect=fake_run):
            resp = self.client.post(
                "/api/task",
                json={
                    "pool": "agent",
                    "target": "CX",
                    "type": "review_request",
                    "message": "review src/auth.py",
                    "sender": "DASHBOARD",
                },
                headers=self.auth,
            )

        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        self.assertTrue(resp.get_json()["ok"])
        # Must have invoked ipc-send with correct args
        ipc_send_calls = [c for c in calls if isinstance(c, list) and c and c[0] == "ipc-send"]
        self.assertTrue(ipc_send_calls, f"ipc-send not invoked. calls={calls}")
        cmd = ipc_send_calls[0]
        self.assertEqual(cmd[1], "DASHBOARD")
        self.assertEqual(cmd[2], "CX")
        self.assertEqual(cmd[3], "review_request")
        self.assertEqual(cmd[4], "review src/auth.py")


if __name__ == "__main__":
    unittest.main()
