import importlib
import os
import unittest


class DashboardTemplatesTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "tpl-secret"
        import dashboard.server as server

        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()
        self.auth = {"Authorization": "Bearer tpl-secret"}

    def test_templates_requires_auth(self):
        resp = self.client.get("/api/templates")
        self.assertEqual(resp.status_code, 401)

    def test_templates_returns_known_keys(self):
        resp = self.client.get("/api/templates", headers=self.auth)
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertIsInstance(data, list)
        keys = {tpl["key"] for tpl in data}
        for required in {"review", "implement", "verify", "status"}:
            self.assertIn(required, keys)
        for tpl in data:
            self.assertIn("label", tpl)
            self.assertIn("type", tpl)
            self.assertIn("body", tpl)


if __name__ == "__main__":
    unittest.main()
