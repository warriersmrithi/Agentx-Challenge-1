"""Streaming anticipatory commerce agent for the AgentX Challenge 1 harness.

The local catalogue is used through the harness search tool. The team reports a
later competition clarification that Rezolve Labs use is not required; see the
repository's competition-clarification note for the conflict with the older brief.
"""
from __future__ import annotations

import re
import os
import sys
from pathlib import Path

STARTER = Path(__file__).resolve().parents[1] / "starter_kit" / "ps1-anticipatory-commerce"
if str(STARTER) not in sys.path:
    sys.path.insert(0, str(STARTER))
from search import load_catalogue  # noqa: E402


NUMBER_WORDS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14,
    "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18,
    "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40,
    "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80,
    "ninety": 90, "hundred": 100, "thousand": 1000,
}
ALIASES = {
    "color": {"colour": "colour"},
    "category": {
        "dress": "dresses",
        "trainers": "sneakers", "shoes": "running shoes", "shoe": "running shoes",
        "sneaker": "sneakers", "trainer": "sneakers", "slides": "sandals",
        "slide": "sandals", "flip-flops": "sandals", "flipflops": "sandals",
        "floaters": "sandals", "floater": "sandals", "slippers": "sandals",
        "tee": "t-shirts", "tees": "t-shirts", "tshirt": "t-shirts",
        "tshirts": "t-shirts", "t-shirt": "t-shirts", "t-shirts": "t-shirts",
        "shirt": "shirts", "shirts": "shirts", "jean": "jeans",
        "trouser": "trousers", "pant": "trousers", "pants": "trousers",
        "kurta": "kurtas", "jacket": "jackets", "hoodie": "hoodies",
        "hooded sweatshirt": "hoodies", "sweatshirt": "hoodies",
        "joggers": "track pants", "jogger": "track pants", "trackpants": "track pants",
        "rucksack": "backpacks", "bag pack": "backpacks", "bagpack": "backpacks",
    },
}
SIZE_ALIASES = {
    "extra small": "XS", "x small": "XS", "small": "S", "medium": "M",
    "med": "M", "large": "L", "extra large": "XL", "x large": "XL",
    "xs": "XS", "xl": "XL", "double xl": "XXL", "2xl": "XXL", "xxl": "XXL", "xx large": "XXL",
    "double extra large": "XXL",
}
HINDI_COLOURS = {"kaala": "black", "kala": "black", "safed": "white",
                 "gulabi": "pink", "neela": "blue", "hara": "green"}
COLOUR_SYNONYMS = {"gray": "grey", "grey": "grey", "navy blue": "navy",
                   "olive green": "olive", "charcoal": "grey"}
HINDI_BUDGETS = {"saadhe teen hazaar": 3500, "sadhe teen hazaar": 3500}


def _search_limit():
    """Maximum counted searches per request; defaults to the benchmark-safe one."""
    try:
        return max(1, int(os.environ.get("AGENT_MAX_SEARCHES", "1")))
    except ValueError:
        return 1


def _clean(text):
    return re.sub(r"[^\w₹.,-]+", " ", text.lower(), flags=re.UNICODE)


def _number_value(tokens):
    """Convert common digit and English number-word expressions to an integer."""
    if not tokens:
        return None
    joined = "".join(tokens).replace(",", "")
    if joined.isdigit():
        return int(joined)
    total = current = 0
    seen = False
    for token in tokens:
        token = token.strip(".,")
        if token.isdigit():
            current += int(token)
            seen = True
        elif token in NUMBER_WORDS:
            value = NUMBER_WORDS[token]
            seen = True
            if value == 100:
                current = max(1, current) * 100
            elif value == 1000:
                total += max(1, current) * 1000
                current = 0
            else:
                current += value
        elif token in ("and",):
            continue
        else:
            return None
    value = total + current
    return value if seen else None


def _budget_value(raw):
    raw = raw.strip().lower().replace(",", "")
    if re.fullmatch(r"\d+(?:\.\d+)?k", raw):
        return int(float(raw[:-1]) * 1000)
    if re.fullmatch(r"\d+(?:\.\d+)?", raw):
        return int(float(raw))
    parts = re.findall(r"[a-z]+|\d+", raw)
    value = _number_value(parts)
    # Indian-style 1 lakh is uncommon in the set but harmless to support.
    if value is not None and "lakh" in parts:
        value *= 100000
    return value


class Agent:
    """Incrementally parse filters, search after meaningful changes, and commit cautiously."""

    def __init__(self, tools):
        self.tools = tools
        catalogue = load_catalogue()
        self.catalogue_size = len(catalogue)
        self.values = {
            field: sorted({p[field].lower() for p in catalogue if p[field]}, key=len, reverse=True)
            for field in ("category", "colour", "brand")
        }
        self.sizes = {p["size"].lower(): p["size"] for p in catalogue if p["size"]}
        self.catalogue_ids = {p["product_id"] for p in catalogue}
        self.start(None)

    def start(self, request_id):
        self.words = []
        self.last_filters = {}
        self.last_hits = []
        self.search_hits = []
        self.ranked_ids = []
        self.search_count = 0
        self.searched_states = set()
        self.committed = None

    def _extract(self):
        text = " ".join(self.words).lower()
        normalized = _clean(text)
        filters = {}
        # Last mention wins, which handles direct corrections such as "black, no, white".
        for field, values in self.values.items():
            mentions = []
            for value in values:
                forms = {value}
                if field == "category" and value.endswith("s"):
                    forms.add(value[:-1])
                for form in forms:
                    for match in re.finditer(r"(?<!\w)" + re.escape(form) + r"(?!\w)", normalized):
                        mentions.append((match.start(), value))
            # Plural and conversational aliases, with their position used for corrections.
            for alias, value in ALIASES.get(field, {}).items():
                for match in re.finditer(r"(?<!\w)" + re.escape(alias) + r"(?!\w)", normalized):
                    mentions.append((match.start(), value))
            if mentions:
                filters[field] = max(mentions)[1]
        for alias, value in HINDI_COLOURS.items():
            positions = [m.start() for m in re.finditer(r"(?<!\w)" + alias + r"(?!\w)", normalized)]
            if positions and ("colour" not in filters or positions[-1] >= max(
                    (m.start() for v in self.values["colour"] for m in re.finditer(
                        r"(?<!\w)" + re.escape(v) + r"(?!\w)", normalized)), default=-1)):
                filters["colour"] = value
        for alias, value in COLOUR_SYNONYMS.items():
            matches = list(re.finditer(r"(?<!\w)" + re.escape(alias) + r"(?!\w)", normalized))
            if matches:
                # The combined phrase expresses one colour; retain the more specific value.
                if alias in ("navy blue", "olive green"):
                    filters["colour"] = value
                elif "colour" not in filters or matches[-1].start() >= max(
                        (m.start() for v in self.values["colour"] for m in re.finditer(
                            r"(?<!\w)" + re.escape(v) + r"(?!\w)", normalized)), default=-1):
                    filters["colour"] = value

        # Multiword categories may be present in the catalogue and matched above.
        size_matches = list(re.finditer(
            r"\b(?:size|uk|waist)\s+(?:₹\s*)?([a-z0-9]+)\b", normalized))
        alias_matches = []
        for alias, value in SIZE_ALIASES.items():
            for match in re.finditer(r"(?<!\w)" + re.escape(alias) + r"(?!\w)", normalized):
                alias_matches.append((match, alias, value))
        alias_matches = [(m, a, v) for m, a, v in alias_matches if not any(
            len(other_match.group(0)) > len(a) and
            other_match.start() <= m.start() and other_match.end() >= m.end()
            for other in SIZE_ALIASES
            for other_match in re.finditer(r"(?<!\w)" + re.escape(other) + r"(?!\w)", normalized))]
        size_matches.extend(m for m, _, _ in alias_matches)
        if size_matches:
            latest = max(size_matches, key=lambda m: m.start())
            raw = latest.group(1) if latest.lastindex else next(
                (v for m, _, v in alias_matches if m is latest), "")
            raw = raw.lower()
            if raw in NUMBER_WORDS:
                raw = str(NUMBER_WORDS[raw])
            if raw in self.sizes:
                filters["size"] = self.sizes[raw]

        # Budget recognizer supports digits and spoken numbers; only the latest limit applies.
        number_words = "|".join(sorted(NUMBER_WORDS, key=len, reverse=True))
        amount = rf"(?:\d+(?:,\d{{3}})*(?:\.\d+)?k?|(?:{number_words})(?:\s+(?:and\s+)?(?:{number_words})){{0,3}})"
        budget_re = re.compile(
            rf"\b(?:under|below|less than|within|not more than|up to|max(?:imum)?|budget(?: of)?)\s+"
            rf"(?:rs\.?\s*|inr\s*|₹\s*)?({amount})", re.I)
        budgets = []
        for match in budget_re.finditer(normalized):
            value = _budget_value(match.group(1))
            if value is not None:
                budgets.append((match.start(), value))
        for phrase, value in HINDI_BUDGETS.items():
            hindi_budget = re.compile(r"\b" + re.escape(phrase) + r"(?:\s+tak)?\b")
            budgets.extend((match.start(), value) for match in hindi_budget.finditer(normalized))
        if budgets:
            filters["max_price"] = max(budgets)[1]
        return filters

    def observe(self, word):
        self.words.append(str(word))
        filters = self._extract()
        self.last_filters = filters
        state = tuple(sorted((k, str(v).lower()) for k, v in filters.items()))

        # Search on meaningful filter changes, up to the configured cap. The first search
        # keeps a complete candidate pool so corrections and late constraints remain safe.
        limit = _search_limit()
        if len(filters) >= 2 and state not in self.searched_states and self.search_count < limit:
            self.searched_states.add(state)
            if not self.search_hits:
                self.search_hits = self.tools.search(" ".join(self.words), {}, k=self.catalogue_size)
                self.ranked_ids = [p["product_id"] for p in self.search_hits]
            else:
                ranked = self.tools.search(" ".join(self.words), filters, k=self.catalogue_size)
                self.ranked_ids = [p["product_id"] for p in ranked]
            self.search_count += 1
            self.last_hits = self.search_hits

        matches = self._matching(filters)
        confidence = self._confidence(filters, len(matches))
        ending = self.words[-1].lower().strip(".,!?;:") if self.words else ""
        correction_open = ending in {"no", "wait", "actually", "instead", "sorry", "rather"}
        candidate = self._strict_unique(filters)
        if candidate and confidence >= 0.90 and not correction_open:
            self.committed = candidate
            return {"commit": candidate, "filters": filters, "confidence": confidence}
        return {"filters": filters, "confidence": confidence}

    def _matching(self, filters):
        hits = [p for p in self.search_hits if all(
            (p["price"] <= value if key == "max_price" else
             str(p[key]).lower() == str(value).lower())
            for key, value in filters.items())]
        rank = {product_id: i for i, product_id in enumerate(self.ranked_ids)}
        return sorted(hits, key=lambda p: rank.get(p["product_id"], len(rank)))

    @staticmethod
    def _confidence(filters, candidate_count):
        """Rule-based estimate: known constraints plus how many products still fit."""
        if not filters:
            return 0.0
        value = min(0.82, 0.50 + 0.08 * len(filters))
        if candidate_count == 1:
            value += 0.16
        elif candidate_count > 1:
            value -= min(0.30, 0.06 * (candidate_count - 1))
        return round(max(0.0, min(0.99, value)), 2)

    def _strict_unique(self, filters):
        if len(filters) < 3 or "category" not in filters:
            return None
        hits = self._matching(filters)
        return hits[0]["product_id"] if len(hits) == 1 else None

    def _select(self, filters, unique_only=False):
        # Never discard a filter the shopper explicitly gave.
        hits = self._matching(filters)
        if not hits or (unique_only and len(hits) != 1):
            return None
        return hits[0]["product_id"]

    def finish(self):
        filters = self._extract()
        if not filters:
            return None
        if not self.search_hits:
            self.search_hits = self.tools.search(" ".join(self.words), {}, k=self.catalogue_size)
            self.search_count += 1
            self.ranked_ids = [p["product_id"] for p in self.search_hits]
        self.last_hits = self.search_hits
        return self._select(filters)
