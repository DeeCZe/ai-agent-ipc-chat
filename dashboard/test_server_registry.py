import importlib
import json
import os
import tempfile
import unittest


class NormalizeRegistryTest(unittest.TestCase):
    def setUp(self):
        os.environ["DASHBOARD_TOKEN"] = "reg-secret"
        import dashboard.server as server
        self.server = importlib.reload(server)

    def test_v1_registry_normalized_in_memory(self):
        v1 = {
            "pool": "bet",
            "session": "pool-bet",
            "project_dir": "/x",
            "created": "2026-05-12T20:51:15+02:00",
            "agents": [
                {"id": "ORCH", "type": "claude", "pane": "pool-bet-orch:1.1"},
                {"id": "CC", "type": "claude", "pane": "pool-bet:1.1"},
                {"id": "CX", "type": "codex", "pane": "pool-bet:1.2"},
            ],
        }
        out = self.server.normalize_registry(v1)
        self.assertEqual(out["schema"], 2)
        sess_names = [s["name"] for s in out["sessions"]]
        self.assertIn("pool-bet", sess_names)
        self.assertIn("pool-bet-orch", sess_names)
        orch_sess = next(s for s in out["sessions"] if s["name"] == "pool-bet-orch")
        self.assertEqual(orch_sess["role"], "orch")
        primary_sess = next(s for s in out["sessions"] if s["name"] == "pool-bet")
        self.assertEqual(primary_sess["role"], "agents")
        for a in out["agents"]:
            self.assertIn("session", a)
        orch_agent = next(a for a in out["agents"] if a["id"] == "ORCH")
        self.assertEqual(orch_agent["session"], "pool-bet-orch")

    def test_v2_registry_idempotent(self):
        v2 = {
            "pool": "x",
            "schema": 2,
            "sessions": [{"name": "pool-x", "role": "agents", "tmux": "pool-x"}],
            "agents": [{"id": "CC", "type": "claude", "pane": "pool-x:1.1", "session": "pool-x"}],
        }
        out = self.server.normalize_registry(v2)
        self.assertEqual(out, v2)

    def test_non_dict_passthrough(self):
        self.assertEqual(self.server.normalize_registry(None), None)
        self.assertEqual(self.server.normalize_registry("x"), "x")

    def test_empty_agents(self):
        v1 = {"pool": "x", "session": "pool-x", "agents": []}
        out = self.server.normalize_registry(v1)
        self.assertEqual(out["schema"], 2)
        self.assertEqual(len(out["sessions"]), 1)
        self.assertEqual(out["sessions"][0]["name"], "pool-x")

    def test_load_registry_file_missing(self):
        self.assertEqual(self.server.load_registry(""), {})
        self.assertEqual(self.server.load_registry("/nonexistent/path.json"), {})

    def test_load_registry_normalizes_v1_from_disk(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "pool-bet.json")
            v1 = {
                "pool": "bet",
                "session": "pool-bet",
                "agents": [{"id": "CC", "type": "claude", "pane": "pool-bet:1.1"}],
            }
            with open(path, "w") as f:
                json.dump(v1, f)
            out = self.server.load_registry(path)
            self.assertEqual(out["schema"], 2)
            self.assertEqual(out["agents"][0]["session"], "pool-bet")

    def test_load_registry_handles_corrupt(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "pool-x.json")
            with open(path, "w") as f:
                f.write("{not json")
            self.assertEqual(self.server.load_registry(path), {})


if __name__ == "__main__":
    unittest.main()
