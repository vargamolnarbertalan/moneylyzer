"""The online demo's invented market (scripts/demo.py): nothing real in it, and file names the browser part expects."""
import importlib.util
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("demo_script", ROOT / "scripts" / "demo.py")
demo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(demo)


class DemoTests(unittest.TestCase):
    def test_file_names_match_the_browser_side(self):
        # frontend/src/demo.ts fileName() does the same three steps
        self.assertEqual(demo.file_name("/api/risk?range=1Y"), "risk_range-1Y.json")
        self.assertEqual(demo.file_name("/api/instruments/KUMO/chart?range=1W&interval=15m"), "instruments_KUMO_chart_range-1W_interval-15m.json")
        browser = (ROOT / "frontend" / "src" / "demo.ts").read_text(encoding="utf-8")
        self.assertIn('.replaceAll("=", "-").replace(/[^A-Za-z0-9.-]+/g, "_")', browser)

    def test_prices_are_invented_and_the_same_on_every_run(self):
        first, again = demo._path("KUMO", 212.75, .34, .34), demo._path("KUMO", 212.75, .34, .34)
        self.assertTrue(first.equals(again))
        self.assertAlmostEqual(float(first.iloc[-1]), 212.75)
        self.assertGreater(float(first.min()), 0)
        self.assertEqual(demo.fake_quote("AAPL")["error"], "Not in the demo's market.")

    def test_every_default_step_of_a_range_is_exported(self):
        source = (ROOT / "frontend" / "src" / "intraday.ts").read_text(encoding="utf-8")
        defaults = re.search(r"DEFAULT_INTERVAL[^{]*\{([^}]*)\}", source).group(1)
        for range_, step in re.findall(r'"(\w+)": "(\w+)"', defaults):
            self.assertIn(step, demo.STEPS[range_])


if __name__ == "__main__":
    unittest.main()
