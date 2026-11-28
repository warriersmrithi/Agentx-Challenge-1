"""AgentX Challenge 1 agent: anticipatory commerce.

Per word:  parse the prefix  ->  decide if a search is worth its 0.02 cost  ->
           commit only when the match is unique AND the reading is stable.
At finish: re-check against the full request and answer.
"""
import os

from parser import parse
from search import load_catalogue

# Vocabulary from the catalogue (allowed: "read catalogue.csv to build vocabularies").
# Categories whose products come in sizes can never be unique before a size is known.
_cat = load_catalogue()
SIZED = {c for c in {p["category"] for p in _cat}
         if all(p["size"] for p in _cat if p["category"] == c)}

# --- policy knobs (tuned on dev.jsonl; see tune.py) --------------------------------
CFG = {
    "settle": 2,         # words that must pass after the last slot change (lets "no wait" show up)
    "min_slots": 3,      # slots (incl. category) needed before an early search is worth it
    "max_wasted": 4,     # tunable limit on wasted searches per request (stretch goal)
    "use_llm": False,    # optional local-LLM fallback (Ollama) for words the rules don't know
    "need_category": True,
    "punct_extra": 1,    # extra settle words when the last slot word ended a clause (, or .)
    "size_gate": True,   # don't search a sized category before its size is known
}
if os.environ.get("AGENT_MODE") == "fast":      # settle 1: ~+1.3 score on dev, but 2 wrong commits
    CFG["settle"] = 1
if os.environ.get("AGENT_LLM") == "1":
    CFG["use_llm"] = True
if os.environ.get("AGENT_CFG"):
    import json
    CFG.update(json.loads(os.environ["AGENT_CFG"]))

SLOTS = ("category", "colour", "size", "brand", "max_price")


class Agent:
    def __init__(self, tools):
        self.tools = tools

    # ------------------------------------------------------------------ lifecycle
    def start(self, request_id):
        self.words = []
        self.committed = None
        self.cache = {}              # frozen filters -> list of hits
        self.n_search = 0

    def _search(self, filters, k=3):
        key = tuple(sorted(filters.items()))
        if key not in self.cache:
            self.n_search += 1
            self.cache[key] = self.tools.search(" ".join(self.words), dict(filters), k=k)
        return self.cache[key]

    # ------------------------------------------------------------------- per word
    def observe(self, word):
        self.words.append(word)
        p = parse(self.words)
        f = dict(p.filters)
        out = {"filters": dict(f), "confidence": self._confidence(p)}

        if p.open_reason:                         # incomplete number/size/marker: wait
            return out
        need = CFG["settle"]
        if p.last_end >= 0 and self.words[p.last_end].strip()[-1:] in ",.;!?":
            need += CFG["punct_extra"]
        if len(self.words) - 1 - p.last_end < need:
            return out
        if CFG["size_gate"] and f.get("category") in SIZED and "size" not in f:
            return out
        if CFG["need_category"] and "category" not in f:
            return out
        if len(f) < CFG["min_slots"]:
            return out
        key = tuple(sorted(f.items()))
        if key not in self.cache and self.n_search >= 1 + CFG["max_wasted"]:
            return out
        hits = self._search(f, k=2)
        if len(hits) == 1 and hits[0]["product_id"] != self.committed:
            self.committed = hits[0]["product_id"]
            out["commit"] = self.committed
            out["confidence"] = 1.0
        return out

    def _llm_rescue(self, text, f):
        """Only when rules leave the final answer ambiguous: ask a local model to fill the gaps."""
        from llm_fallback import ask_filters
        extra = ask_filters(text, f)
        if not extra:
            return None
        g = dict(f)
        for k, v in extra.items():
            g.setdefault(k, v)
        if g == f:
            return None
        return self.tools.search(text, g, k=3)

    def _confidence(self, p):
        if p.open_reason:
            return 0.0
        return min(1.0, len(p.filters) / 5)

    # --------------------------------------------------------------------- finish
    def finish(self):
        p = parse(self.words)
        f = dict(p.filters)
        text = " ".join(self.words)
        key = tuple(sorted(f.items()))
        hits = self.cache.get(key)
        if hits is None or (len(hits) != 1 and len(hits) < 2):
            self.n_search += 1
            hits = self.tools.search(text, dict(f), k=3)
            self.cache[key] = hits
        if CFG["use_llm"] and len(hits) != 1:
            hits = self._llm_rescue(text, f) or hits
        if hits:
            return hits[0]["product_id"]
        # nothing fits: relax the least certain slots first
        for drop in ("max_price", "size", "brand", "colour", "category"):
            if drop in f:
                f = {k: v for k, v in f.items() if k != drop}
                hits = self.tools.search(text, f, k=3)
                if hits:
                    return hits[0]["product_id"]
        return self.committed
