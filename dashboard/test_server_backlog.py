import importlib
import json
import os
import tempfile
import unittest
from unittest.mock import patch


class BacklogEndpointTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "backlog-secret"
        import dashboard.server as server
        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer backlog-secret"}
        self.tmpdir = tempfile.mkdtemp(prefix="backlog-test-")
        self.pool = {
            "pool": "x",
            "session": "pool-x",
            "ipc_dir": self.tmpdir,
            "project_dir": self.tmpdir,
            "agents": [],
        }

    def tearDown(self):
        import shutil
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def _patch_pools(self, pools):
        return patch.object(self.server, "get_pools", return_value=pools)

    def test_pool_not_found(self):
        with self._patch_pools([]):
            resp = self.client.get("/api/pool/x/backlog", headers=self.auth)
        self.assertEqual(resp.status_code, 404)

    def test_no_project_dir(self):
        pool = dict(self.pool)
        pool["project_dir"] = ""
        with self._patch_pools([pool]):
            resp = self.client.get("/api/pool/x/backlog", headers=self.auth)
        self.assertEqual(resp.status_code, 422)

    def test_missing_backlog_returns_exists_false(self):
        with self._patch_pools([self.pool]):
            resp = self.client.get("/api/pool/x/backlog", headers=self.auth)
        self.assertEqual(resp.status_code, 200)
        body = resp.get_json()
        self.assertFalse(body["exists"])
        self.assertEqual(body["checkboxes"], {"total": 0, "done": 0, "open": 0})

    def test_reads_and_counts_checkboxes(self):
        path = os.path.join(self.tmpdir, "SPRINT_BACKLOG.md")
        with open(path, "w") as f:
            f.write("# Sprint\n\n- [x] F30 done\n- [ ] F31 todo\n- [X] F32 done\n- [ ] F33\n")
        with self._patch_pools([self.pool]):
            resp = self.client.get("/api/pool/x/backlog", headers=self.auth)
        self.assertEqual(resp.status_code, 200)
        body = resp.get_json()
        self.assertTrue(body["exists"])
        self.assertEqual(body["checkboxes"]["total"], 4)
        self.assertEqual(body["checkboxes"]["done"], 2)
        self.assertEqual(body["checkboxes"]["open"], 2)
        self.assertIn("F30 done", body["markdown"])

    def test_too_large_returns_413(self):
        path = os.path.join(self.tmpdir, "SPRINT_BACKLOG.md")
        with open(path, "w") as f:
            f.write("x" * (256 * 1024 + 1))
        with self._patch_pools([self.pool]):
            resp = self.client.get("/api/pool/x/backlog", headers=self.auth)
        self.assertEqual(resp.status_code, 413)

    def test_path_escape_blocked(self):
        # Symlink SPRINT_BACKLOG.md -> /etc/passwd
        path = os.path.join(self.tmpdir, "SPRINT_BACKLOG.md")
        os.symlink("/etc/passwd", path)
        with self._patch_pools([self.pool]):
            resp = self.client.get("/api/pool/x/backlog", headers=self.auth)
        self.assertEqual(resp.status_code, 403)


if __name__ == "__main__":
    unittest.main()
