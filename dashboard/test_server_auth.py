import importlib
import os
import unittest


class DashboardAuthTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "test-secret"
        import dashboard.server as server

        self.server = importlib.reload(server)
        self.client = self.server.app.test_client()

    def test_login_sets_cookie_and_allows_dashboard_without_bearer_token(self):
        locked = self.client.get("/")
        self.assertEqual(locked.status_code, 401)

        bad_login = self.client.post("/api/auth/login", json={"token": "wrong"})
        self.assertEqual(bad_login.status_code, 401)

        login = self.client.post("/api/auth/login", json={"token": "test-secret", "next": "/"})
        self.assertEqual(login.status_code, 200)
        self.assertTrue(login.json["ok"])
        self.assertEqual(login.json["redirect"], "/")
        self.assertIn("HttpOnly", login.headers["Set-Cookie"])

        unlocked = self.client.get("/")
        self.assertEqual(unlocked.status_code, 200)

    def test_login_page_is_public_and_logout_clears_cookie(self):
        login_page = self.client.get("/login?next=/")
        self.assertEqual(login_page.status_code, 200)
        self.assertIn(b"Pool Dashboard", login_page.data)

        self.client.post("/api/auth/login", json={"token": "test-secret"})
        logout = self.client.post("/api/auth/logout")
        self.assertEqual(logout.status_code, 200)
        self.assertIn("dash_session=;", logout.headers["Set-Cookie"])

        locked = self.client.get("/")
        self.assertEqual(locked.status_code, 401)


if __name__ == "__main__":
    unittest.main()
