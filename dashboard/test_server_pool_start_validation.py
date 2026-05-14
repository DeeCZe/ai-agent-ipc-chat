import importlib
import os
import tempfile
import unittest
from unittest.mock import patch, MagicMock


class PoolStartValidationTest(unittest.TestCase):
    """Regression tests for the P0 pool-name-with-space bug.

    `/api/pool/start` and `/api/pool/restart` must reject names that do not
    match POOL_NAME_RE before any side effects (no pool-auto-start invocation,
    no audit success entry, no live tmux session created).
    """

    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "start-val-secret"
        import dashboard.server as server
        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer start-val-secret"}
        self.tmpdir = tempfile.mkdtemp(prefix="start-val-")

    def tearDown(self):
        import shutil
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def test_rejects_name_with_space(self):
        with patch.object(self.server, "start_pool") as mock_start:
            resp = self.client.post(
                "/api/pool/start",
                headers=self.auth,
                json={"project_dir": self.tmpdir, "name": "digi martin"},
            )
        self.assertEqual(resp.status_code, 400)
        body = resp.get_json()
        self.assertEqual(body["error"], "invalid pool name")
        self.assertIn("regex", body)
        mock_start.assert_not_called()

    def test_rejects_uppercase(self):
        with patch.object(self.server, "start_pool") as mock_start:
            resp = self.client.post(
                "/api/pool/start",
                headers=self.auth,
                json={"project_dir": self.tmpdir, "name": "DigiMartin"},
            )
        self.assertEqual(resp.status_code, 400)
        mock_start.assert_not_called()

    def test_rejects_leading_digit(self):
        with patch.object(self.server, "start_pool") as mock_start:
            resp = self.client.post(
                "/api/pool/start",
                headers=self.auth,
                json={"project_dir": self.tmpdir, "name": "1pool"},
            )
        self.assertEqual(resp.status_code, 400)
        mock_start.assert_not_called()

    def test_rejects_shell_metachar(self):
        with patch.object(self.server, "start_pool") as mock_start:
            resp = self.client.post(
                "/api/pool/start",
                headers=self.auth,
                json={"project_dir": self.tmpdir, "name": "a;b"},
            )
        self.assertEqual(resp.status_code, 400)
        mock_start.assert_not_called()

    def test_rejects_too_long(self):
        long_name = "a" + ("b" * 32)  # 33 chars
        with patch.object(self.server, "start_pool") as mock_start:
            resp = self.client.post(
                "/api/pool/start",
                headers=self.auth,
                json={"project_dir": self.tmpdir, "name": long_name},
            )
        self.assertEqual(resp.status_code, 400)
        mock_start.assert_not_called()

    def test_accepts_safe_slug(self):
        with patch.object(self.server, "start_pool", return_value=True) as mock_start:
            resp = self.client.post(
                "/api/pool/start",
                headers=self.auth,
                json={"project_dir": self.tmpdir, "name": "digi_martin"},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.get_json()["ok"])
        mock_start.assert_called_once()

    def test_accepts_dash(self):
        with patch.object(self.server, "start_pool", return_value=True) as mock_start:
            resp = self.client.post(
                "/api/pool/start",
                headers=self.auth,
                json={"project_dir": self.tmpdir, "name": "bet-orch"},
            )
        self.assertEqual(resp.status_code, 200)
        mock_start.assert_called_once()

    def test_restart_rejects_invalid_pool(self):
        with patch.object(self.server, "restart_pool") as mock_restart:
            resp = self.client.post(
                "/api/pool/restart",
                headers=self.auth,
                json={"session": "pool-digi martin", "pool": "digi martin"},
            )
        self.assertEqual(resp.status_code, 400)
        body = resp.get_json()
        self.assertEqual(body["error"], "invalid pool name")
        mock_restart.assert_not_called()

    def test_restart_accepts_safe_pool(self):
        with patch.object(self.server, "restart_pool", return_value=True) as mock_restart:
            resp = self.client.post(
                "/api/pool/restart",
                headers=self.auth,
                json={"session": "pool-digi_martin", "pool": "digi_martin"},
            )
        self.assertEqual(resp.status_code, 200)
        mock_restart.assert_called_once()


if __name__ == "__main__":
    unittest.main()
