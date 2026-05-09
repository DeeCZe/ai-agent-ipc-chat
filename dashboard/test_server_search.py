import importlib
import os
import shutil
import tempfile
import unittest
from unittest.mock import patch


class DashboardSearchTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "search-secret"
        import dashboard.server as server

        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer search-secret"}
        self.tmp_a = tempfile.mkdtemp(prefix="search-a-")
        self.tmp_b = tempfile.mkdtemp(prefix="search-b-")
        with open(os.path.join(self.tmp_a, "admin-chat.log"), "w") as f:
            f.write(
                "2026-05-09T10:00:00 | CC -> CX | [message] | review login flow | pool:agent\n"
                "2026-05-09T10:01:00 | CX -> CC | [task] | implement auth fix | pool:agent\n"
            )
        with open(os.path.join(self.tmp_b, "admin-chat.log"), "w") as f:
            f.write(
                "2026-05-09T10:02:00 | CC -> CX | [message] | merge login PR | pool:other\n"
            )
        self.pools = [
            {"pool": "agent", "session": "pool-agent", "ipc_dir": self.tmp_a, "agents": []},
            {"pool": "other", "session": "pool-other", "ipc_dir": self.tmp_b, "agents": []},
        ]

    def tearDown(self):
        shutil.rmtree(self.tmp_a, ignore_errors=True)
        shutil.rmtree(self.tmp_b, ignore_errors=True)

    def test_requires_query(self):
        resp = self.client.get("/api/search/messages", headers=self.auth)
        self.assertEqual(resp.status_code, 400)

    def test_search_across_pools_substring(self):
        with patch.object(self.server, "get_pools", return_value=self.pools):
            resp = self.client.get("/api/search/messages?q=login", headers=self.auth)
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertEqual(data["query"], "login")
        # Should find "review login flow" (agent) and "merge login PR" (other)
        texts = [r["text"] for r in data["results"]]
        self.assertEqual(len(data["results"]), 2)
        self.assertTrue(any("review login flow" in t for t in texts))
        self.assertTrue(any("merge login PR" in t for t in texts))
        # Each result tagged with pool
        pools = {r["pool"] for r in data["results"]}
        self.assertEqual(pools, {"agent", "other"})

    def test_search_filters_by_pool(self):
        with patch.object(self.server, "get_pools", return_value=self.pools):
            resp = self.client.get("/api/search/messages?q=login&pool=agent", headers=self.auth)
        data = resp.get_json()
        self.assertEqual(len(data["results"]), 1)
        self.assertEqual(data["results"][0]["pool"], "agent")

    def test_search_filters_by_from(self):
        with patch.object(self.server, "get_pools", return_value=self.pools):
            resp = self.client.get("/api/search/messages?q=login&from=CX", headers=self.auth)
        data = resp.get_json()
        # Only CX-originated messages — none in this dataset have "login" + from CX
        self.assertEqual(data["results"], [])


if __name__ == "__main__":
    unittest.main()
