import sys
import os
import unittest
from unittest.mock import patch
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "starter_kit" / "ps1-anticipatory-commerce"))

from agent import Agent  # noqa: E402
from search import search  # noqa: E402


class CountingTools:
    def __init__(self):
        self.calls = 0

    def search(self, query="", filters=None, k=10):
        self.calls += 1
        return search(query, filters, k)

    def record_search(self, n=1):
        self.calls += n


class AgentParsingTests(unittest.TestCase):
    def setUp(self):
        self.search_limit = patch.dict(os.environ, {"AGENT_MAX_SEARCHES": "1"})
        self.search_limit.start()

    def tearDown(self):
        self.search_limit.stop()

    def agent_for(self, sentence):
        agent = Agent(CountingTools())
        agent.start("unit")
        for word in sentence.split():
            agent.observe(word)
        return agent

    def test_correction_uses_last_colour_and_size(self):
        agent = self.agent_for("black kurta size M no wait white size XS")
        self.assertEqual(agent.last_filters["colour"], "white")
        self.assertEqual(agent.last_filters["size"], "XS")

    def test_category_aliases_and_spoken_budget(self):
        agent = self.agent_for("joggers under two thousand five hundred")
        self.assertEqual(agent.last_filters["category"], "track pants")
        self.assertEqual(agent.last_filters["max_price"], 2500)

    def test_hindi_code_mixed_dress_request(self):
        agent = self.agent_for("Gulabi Mehrin dress, XS, saadhe teen hazaar tak")
        self.assertEqual(agent.last_filters["category"], "dresses")
        self.assertEqual(agent.last_filters["colour"], "pink")
        self.assertEqual(agent.last_filters["brand"], "mehrin")
        self.assertEqual(agent.last_filters["size"], "XS")
        self.assertEqual(agent.last_filters["max_price"], 3500)
        self.assertEqual(agent.finish(), "P0515")

    def test_compound_colour_and_size_alias(self):
        agent = self.agent_for("navy blue jacket extra large")
        self.assertEqual(agent.last_filters["colour"], "navy")
        self.assertEqual(agent.last_filters["size"], "XL")

    def test_budget_k_notation_and_correction(self):
        agent = self.agent_for("shirt under 1.1k then under 900")
        self.assertEqual(agent.last_filters["max_price"], 900)

    def test_stream_uses_at_most_one_counted_local_search(self):
        tools = CountingTools()
        agent = Agent(tools)
        agent.start("unit")
        for word in "black Pacevo cap under 500 please".split():
            agent.observe(word)
        agent.finish()
        self.assertEqual(tools.calls, 1)

    def test_finish_returns_catalogue_identifier(self):
        tools = CountingTools()
        agent = Agent(tools)
        agent.start("unit")
        for word in "black Pacevo cap under 500 please".split():
            agent.observe(word)
        result = agent.finish()
        self.assertTrue(result.startswith("P"))

    def test_finish_does_not_drop_an_impossible_budget(self):
        agent = self.agent_for("black Pacevo cap under 1")
        self.assertIsNone(agent.finish())

    def test_confidence_accounts_for_candidate_ambiguity(self):
        filters = {"category": "caps", "colour": "black", "brand": "Pacevo"}
        self.assertGreater(Agent._confidence(filters, 1), Agent._confidence(filters, 4))
        self.assertEqual(Agent._confidence(filters, 1), 0.9)

    def test_search_limit_is_configurable_and_defaults_to_one(self):
        from agent import _search_limit
        with patch.dict(os.environ):
            os.environ.pop("AGENT_MAX_SEARCHES", None)
            self.assertEqual(_search_limit(), 1)
        with patch.dict(os.environ, {"AGENT_MAX_SEARCHES": "3"}):
            self.assertEqual(_search_limit(), 3)
        with patch.dict(os.environ, {"AGENT_MAX_SEARCHES": "invalid"}):
            self.assertEqual(_search_limit(), 1)


if __name__ == "__main__":
    unittest.main()
