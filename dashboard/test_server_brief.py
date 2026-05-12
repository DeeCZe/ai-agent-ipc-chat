import importlib
import json
import os
import unittest
from unittest.mock import patch, MagicMock


class BriefEndpointTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "brief-secret"
        import dashboard.server as server
        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer brief-secret"}
        self.pool = {
            "pool": "bet",
            "session": "pool-bet",
            "ipc_dir": "",
            "agents": [
                {"id": "ORCH", "type": "claude", "pane": "pool-bet-orch:1.1"},
                {"id": "CC", "type": "claude", "pane": "pool-bet:1.1"},
                {"id": "CX", "type": "codex", "pane": "pool-bet:1.2"},
            ],
        }

    def _patch_pools(self, pools):
        return patch.object(self.server, "get_pools", return_value=pools)

    def _good_vars(self):
        return {
            "sprint_goal": "Ship F33",
            "milestones": ["audit", "plan", "exec"],
            "completion_promise": "build clean",
            "work_dir": "/x/y",
        }

    def test_pool_not_found(self):
        with self._patch_pools([]):
            resp = self.client.post("/api/pool/bet/brief", headers=self.auth, json={"template_id": "sprint-orch", "vars": self._good_vars()})
        self.assertEqual(resp.status_code, 404)

    def test_missing_template_id(self):
        with self._patch_pools([self.pool]):
            resp = self.client.post("/api/pool/bet/brief", headers=self.auth, json={"vars": self._good_vars()})
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.get_json()["field"], "template_id")

    def test_unknown_template_id(self):
        with self._patch_pools([self.pool]):
            resp = self.client.post("/api/pool/bet/brief", headers=self.auth, json={"template_id": "nope", "vars": self._good_vars()})
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.get_json()["error"], "unknown template_id")

    def test_missing_vars(self):
        bad = {"sprint_goal": "X"}
        with self._patch_pools([self.pool]):
            resp = self.client.post("/api/pool/bet/brief", headers=self.auth, json={"template_id": "sprint-orch", "vars": bad})
        self.assertEqual(resp.status_code, 400)
        body = resp.get_json()
        self.assertEqual(body["error"], "missing vars")
        self.assertIn("milestones", body["missing"])

    def test_dry_run_returns_preview(self):
        with self._patch_pools([self.pool]):
            resp = self.client.post("/api/pool/bet/brief", headers=self.auth, json={"template_id": "sprint-orch", "vars": self._good_vars(), "dry_run": True})
        self.assertEqual(resp.status_code, 200)
        body = resp.get_json()
        self.assertTrue(body["dry_run"])
        self.assertIn("Ship F33", body["preview"])
        self.assertIn("1. audit", body["preview"])
        self.assertIn("ORCH", body["preview"])
        self.assertGreater(body["chars"], 500)

    def test_no_orch_agent_in_pool(self):
        pool = dict(self.pool)
        pool["agents"] = [{"id": "CC", "type": "claude", "pane": "pool-bet:1.1"}]
        with self._patch_pools([pool]):
            resp = self.client.post("/api/pool/bet/brief", headers=self.auth, json={"template_id": "sprint-orch", "vars": self._good_vars()})
        self.assertEqual(resp.status_code, 422)

    def test_successful_delivery(self):
        with self._patch_pools([self.pool]):
            with patch.object(self.server.subprocess, "run") as mock_run:
                mock_run.return_value = MagicMock(returncode=0, stderr="", stdout="")
                resp = self.client.post("/api/pool/bet/brief", headers=self.auth, json={"template_id": "sprint-orch", "vars": self._good_vars()})
        self.assertEqual(resp.status_code, 200)
        body = resp.get_json()
        self.assertTrue(body["ok"])
        self.assertEqual(body["target_pane"], "pool-bet-orch:1.1")

    def test_delivery_failure_propagates(self):
        with self._patch_pools([self.pool]):
            with patch.object(self.server.subprocess, "run") as mock_run:
                mock_run.return_value = MagicMock(returncode=1, stderr="tmux: no server", stdout="")
                resp = self.client.post("/api/pool/bet/brief", headers=self.auth, json={"template_id": "sprint-orch", "vars": self._good_vars()})
        self.assertEqual(resp.status_code, 500)

    def test_templates_listing(self):
        resp = self.client.get("/api/brief/templates", headers=self.auth)
        self.assertEqual(resp.status_code, 200)
        body = resp.get_json()
        ids = [t["id"] for t in body["templates"]]
        self.assertIn("sprint-orch", ids)


if __name__ == "__main__":
    unittest.main()
