import importlib
import json
import os
import shutil
import tempfile
import unittest
from unittest.mock import patch


class DashboardBundleTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "bundle-secret"
        import dashboard.server as server

        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer bundle-secret"}
        self.tmpdir = tempfile.mkdtemp(prefix="bundle-test-")
        self.pool = {
            "pool": "agent",
            "session": "pool-agent",
            "ipc_dir": self.tmpdir,
            "agents": [{"id": "CC", "type": "claude"}, {"id": "CX", "type": "codex"}],
        }
        with open(os.path.join(self.tmpdir, "pool-agent.json"), "w") as f:
            json.dump({"pool": "agent", "agents": self.pool["agents"]}, f)
        with open(os.path.join(self.tmpdir, "admin-chat.log"), "w") as f:
            f.write(
                "2026-05-09T10:00:00 | CC -> CX | [message] | first | pool:agent\n"
                "2026-05-09T10:01:00 | CX -> CC | [task] | second | pool:agent\n"
                "2026-05-09T10:02:00 | CC -> CX | [message] | third | pool:agent\n"
            )
        with open(os.path.join(self.tmpdir, "inbox-CC.jsonl"), "w") as f:
            f.write('{"id":"a","status":"unread"}\n')

    def tearDown(self):
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def test_bundle_requires_auth(self):
        resp = self.client.get("/api/pool/agent/bundle")
        self.assertEqual(resp.status_code, 401)

    def test_bundle_404_unknown_pool(self):
        with patch.object(self.server, "get_pools", return_value=[]):
            resp = self.client.get("/api/pool/nope/bundle", headers=self.auth)
        self.assertEqual(resp.status_code, 404)

    def test_bundle_returns_pool_registry_messages_files(self):
        with patch.object(self.server, "get_pools", return_value=[self.pool]):
            resp = self.client.get("/api/pool/agent/bundle?messages=2", headers=self.auth)
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertEqual(data["pool"]["pool"], "agent")
        self.assertEqual(data["registry"]["pool"], "agent")
        self.assertEqual(len(data["messages"]), 2)
        self.assertEqual(data["messages"][-1]["text"], "third")
        file_names = {f["file"] for f in data["files"]}
        self.assertIn("admin-chat.log", file_names)
        self.assertIn("inbox-CC.jsonl", file_names)
        self.assertIn("generated_at", data)


if __name__ == "__main__":
    unittest.main()
