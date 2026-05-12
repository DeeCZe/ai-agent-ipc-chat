import importlib
import os
import tempfile
import unittest
from unittest.mock import patch, MagicMock


class PoolTemplateTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "tpl-secret"
        import dashboard.server as server
        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer tpl-secret"}
        self.tmpdir = tempfile.mkdtemp(prefix="tpl-test-")
        with open(os.path.join(self.tmpdir, "CLAUDE.md"), "w") as f:
            f.write("# placeholder\n")

    def tearDown(self):
        import shutil
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def test_listing(self):
        resp = self.client.get("/api/pool/templates", headers=self.auth)
        self.assertEqual(resp.status_code, 200)
        ids = [t["id"] for t in resp.get_json()["templates"]]
        for need in ("solo", "pair", "orchestrated", "swarm"):
            self.assertIn(need, ids)

    def test_missing_template(self):
        resp = self.client.post("/api/pool/start-template", headers=self.auth, json={"project_dir": self.tmpdir, "name": "x"})
        self.assertEqual(resp.status_code, 400)

    def test_unknown_template(self):
        resp = self.client.post("/api/pool/start-template", headers=self.auth, json={"template": "bogus", "project_dir": self.tmpdir, "name": "x"})
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.get_json()["error"], "unknown template")

    def test_invalid_name(self):
        resp = self.client.post("/api/pool/start-template", headers=self.auth, json={"template": "solo", "project_dir": self.tmpdir, "name": "Bad-Name!"})
        self.assertEqual(resp.status_code, 400)

    def test_project_dir_missing(self):
        resp = self.client.post("/api/pool/start-template", headers=self.auth, json={"template": "solo", "project_dir": "/nonexistent", "name": "x"})
        self.assertEqual(resp.status_code, 404)

    def test_claude_md_missing(self):
        import shutil
        os.remove(os.path.join(self.tmpdir, "CLAUDE.md"))
        resp = self.client.post("/api/pool/start-template", headers=self.auth, json={"template": "solo", "project_dir": self.tmpdir, "name": "x"})
        self.assertEqual(resp.status_code, 422)

    def test_orchestrated_not_implemented(self):
        with patch.object(self.server.subprocess, "run") as mock_run:
            mock_run.return_value = MagicMock(returncode=1)
            resp = self.client.post("/api/pool/start-template", headers=self.auth, json={"template": "orchestrated", "project_dir": self.tmpdir, "name": "test_orch"})
        self.assertEqual(resp.status_code, 501)

    def test_solo_starts(self):
        with patch.object(self.server.subprocess, "run") as mock_run:
            mock_run.return_value = MagicMock(returncode=1)
            with patch.object(self.server.subprocess, "Popen") as mock_popen:
                resp = self.client.post("/api/pool/start-template", headers=self.auth, json={"template": "solo", "project_dir": self.tmpdir, "name": "test_solo"})
        self.assertEqual(resp.status_code, 200)
        body = resp.get_json()
        self.assertTrue(body["ok"])
        self.assertEqual(body["session"], "pool-test_solo")

    def test_already_running(self):
        with patch.object(self.server.subprocess, "run") as mock_run:
            mock_run.return_value = MagicMock(returncode=0)
            resp = self.client.post("/api/pool/start-template", headers=self.auth, json={"template": "solo", "project_dir": self.tmpdir, "name": "running"})
        self.assertEqual(resp.status_code, 409)


if __name__ == "__main__":
    unittest.main()
