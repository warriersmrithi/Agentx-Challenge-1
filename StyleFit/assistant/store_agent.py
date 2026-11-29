"""Correction-aware shopping helper over StyleFit's live in-stock products."""
from __future__ import annotations

import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
STARTER = REPO_ROOT / "starter_kit" / "ps1-anticipatory-commerce"
sys.path.insert(0, str(STARTER))
sys.path.insert(0, str(REPO_ROOT / "src"))

from agent import _budget_value  # noqa: E402


COLOUR_WORDS = (
    "champagne", "oatmeal", "charcoal", "maroon", "beige", "brown", "green",
    "yellow", "silver", "orange", "purple", "violet", "black", "white", "olive",
    "cream", "tan", "navy", "blue", "grey", "gray", "red", "pink", "gold", "sand",
)
COLOUR_CANONICAL = {"gray": "grey"}
HINDI_COLOURS = {"gulabi": "pink", "lal": "red", "kaala": "black", "kala": "black", "laal": "red",
                 "neela": "blue", "neeli": "blue", "hara": "green", "hari": "green",
                 "peela": "yellow", "peeli": "yellow", "safed": "white"}
SIZE_WORDS = {
    "extra small": "XS", "x small": "XS", "xs": "XS", "small": "S", "s": "S",
    "medium": "M", "med": "M", "m": "M", "large": "L", "l": "L",
    "extra large": "XL", "x large": "XL", "xl": "XL", "xxl": "XXL",
    "2xl": "XXL", "double xl": "XXL", "xx large": "XXL",
}
CATEGORY_TERMS = {
    "Dresses": ("sundress", "sundresses", "dress", "dresses"),
    "Tops": ("cardigan", "blouse", "t-shirt", "tshirt", "tee", "top", "tops"),
    "Pants & Jeans": ("trousers", "trouser", "pants", "pant", "jeans", "denim", "chino"),
    "Skirts": ("skirts", "skirt"),
    "Outerwear": ("outerwear", "trench", "coat", "jacket"),
}
STOPWORDS = {"a", "an", "and", "for", "i", "in", "looking", "me", "my", "of", "please", "show", "the", "want", "with"}
NUMBER_WORDS = (
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
    "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
    "eighteen", "nineteen", "twenty", "thirty", "forty", "fifty", "sixty", "seventy",
    "eighty", "ninety", "hundred", "thousand",
)


def _matches(text: str, term: str):
    return list(re.finditer(r"(?<!\w)" + re.escape(term) + r"(?!\w)", text))


def _extract_filters(text: str, products: list[dict]) -> dict:
    normalized = text.lower()
    filters = {}

    categories = []
    for category, terms in CATEGORY_TERMS.items():
        for term in terms:
            categories.extend((m.start(), category) for m in _matches(normalized, term))
    if categories:
        filters["category"] = max(categories)[1]

    known_colours = set()
    for product in products:
        known_colours.update(product["colours"])
    colour_mentions = []
    for colour in known_colours:
        for term in (colour, "gray" if colour == "grey" else colour):
            colour_mentions.extend((m.start(), colour) for m in _matches(normalized, term))
    for word, colour in HINDI_COLOURS.items():
        colour_mentions.extend((m.start(), colour) for m in _matches(normalized, word))
    if colour_mentions:
        filters["colour"] = max(colour_mentions)[1]

    brands = {}
    for product in products:
        brand = str(product.get("brand") or "").strip()
        if brand:
            brands[brand.casefold()] = brand
    # Brands are explicit in the catalogue feed; Mehrin also appears in the
    # bundled Shop demo and is kept as a known name for older saved databases.
    brands.setdefault("mehrin", "Mehrin")
    # English-India speech recognition often hears the catalogue brand as "Mehra".
    brands.setdefault("mehra", "Mehrin")
    brand_mentions = []
    for normalized_brand, brand in brands.items():
        brand_mentions.extend((m.start(), brand) for m in _matches(normalized, normalized_brand))
    if brand_mentions:
        filters["brand"] = max(brand_mentions)[1]

    sizes = {size.upper() for product in products for size in product.get("sizes", [])}
    size_terms = dict(SIZE_WORDS)
    size_terms.update({size.lower(): size for size in sizes})
    size_mentions = []
    for term, value in size_terms.items():
        for match in _matches(normalized, term):
            # Single-letter sizes are only meaningful after a size cue or a correction marker.
            if len(term) == 1 and not re.search(
                r"\b(?:size|sized|actually|instead|rather|make that|sorry)\s+$",
                normalized[:match.start()],
            ):
                continue
            size_mentions.append((match.start(), match.end(), len(term), value))
    # Prefer a complete size phrase over a shorter word nested inside it:
    # otherwise "extra small" is first read as XS, then overwritten by "small" (S).
    size_mentions = [
        mention for mention in size_mentions
        if not any(
            other[0] <= mention[0] and other[1] >= mention[1] and other[2] > mention[2]
            for other in size_mentions
        )
    ]
    if size_mentions:
        filters["size"] = max(size_mentions, key=lambda mention: (mention[0], mention[2]))[3]

    number_words = "|".join(sorted(NUMBER_WORDS, key=len, reverse=True))
    amount = rf"(?:\d+(?:,\d{{3}})*(?:\.\d+)?k?|(?:{number_words})(?:\s+(?:and\s+)?(?:{number_words})){{0,3}})"
    budget_pattern = re.compile(
        rf"\b(?:under|below|less than|within|not more than|no more than|up to|max(?:imum)?|budget(?: of)?)\s+"
        rf"(?:rs\.?\s*|inr\s*|₹\s*)?({amount})",
        re.I,
    )
    budgets = []
    # Common Hinglish spoken amount; accept it as soon as the amount is complete,
    # even if the shopper has not typed the optional "tak" yet.
    hindi_budget = re.compile(r"\b(?:saadhe|sadhe|saade|sade)\s+teen\s+haza{1,2}r(?:\s+tak)?\b", re.I)
    budgets.extend((match.start(), 3500) for match in hindi_budget.finditer(normalized))
    for match in budget_pattern.finditer(normalized):
        value = _budget_value(match.group(1))
        if value is not None:
            budgets.append((match.start(), value))
    if budgets:
        filters["max_price"] = max(budgets)[1]
    return filters


class StoreTools:
    """Counted search against the product list returned by StyleFit's public API."""

    def __init__(self, products: list[dict]):
        self.products = []
        self.searches = 0
        self.seen = {}
        for product in products:
            if int(product.get("stock", 0) or 0) <= 0:
                continue
            explicit = product.get("colors") or []
            text = " ".join(str(product.get(k) or "") for k in ("name", "subtitle", "description", "fabric")).lower()
            colours = {str(c).lower() for c in explicit}
            # Seed products may leave color metadata empty. Only infer a color when its name or
            # supplied product copy explicitly contains that color word.
            colours.update(c for c in COLOUR_WORDS if _matches(text, c))
            self.products.append({**product, "colours": sorted({COLOUR_CANONICAL.get(c, c) for c in colours})})

    def search(self, query="", filters=None, k=20):
        self.searches += 1
        filters = filters or {}
        words = {w for w in re.findall(r"[a-z0-9]+", query.lower()) if w not in STOPWORDS}
        hits = []
        for product in self.products:
            if filters.get("category") and product["category"].casefold() != filters["category"].casefold():
                continue
            if filters.get("colour") and filters["colour"].casefold() not in product["colours"]:
                continue
            if filters.get("size") and filters["size"].upper() not in {s.upper() for s in product.get("sizes", [])}:
                continue
            if filters.get("brand"):
                brand = str(product.get("brand") or "").casefold()
                name = str(product.get("name") or "")
                if brand != str(filters["brand"]).casefold() and not _matches(name.casefold(), str(filters["brand"]).casefold()):
                    continue
            if filters.get("max_price") is not None and float(product["price"]) > float(filters["max_price"]):
                continue
            searchable = " ".join((product.get("name", ""), product.get("subtitle", ""),
                                   product.get("description", ""), product.get("category", ""))).lower()
            score = len(words & set(re.findall(r"[a-z0-9]+", searchable)))
            sizes = product.get("sizes", [])
            hit = {
                "product_id": product["id"],
                "id": product["id"],
                "title": product["name"],
                "name": product["name"],
                "brand": product.get("brand") or filters.get("brand", ""),
                "category": product["category"],
                "colour": (filters.get("colour") or (product["colours"][0] if len(product["colours"]) == 1 else "")),
                # Do not imply that a shopper selected a size when they did not.
                "size": filters.get("size", ""),
                "sizes": sizes,
                "price": product["price"],
                "stock": product["stock"],
                "image": product.get("image") or "",
                "description": product.get("description") or "",
                "score": score,
            }
            self.seen[hit["product_id"]] = hit
            hits.append(hit)
        hits.sort(key=lambda hit: (-hit["score"], float(hit["price"]), hit["title"].casefold()))
        return hits[:k]


class Agent:
    """Streaming filters and conservative matching over the actual StyleFit shop."""

    def __init__(self, tools: StoreTools):
        self.tools = tools
        self.start(None)

    def start(self, _request_id):
        self.words = []
        self.last_filters = {}
        self.last_hits = []
        self.searched_states = set()
        self.committed = None

    def _extract(self):
        return _extract_filters(" ".join(self.words), self.tools.products)

    def observe(self, word):
        self.words.append(str(word))
        filters = self._extract()
        self.last_filters = filters
        state = tuple(sorted((key, str(value).casefold()) for key, value in filters.items()))
        if filters and state not in self.searched_states:
            self.searched_states.add(state)
            self.last_hits = self.tools.search(" ".join(self.words), filters)
        ending = self.words[-1].lower().strip(".,!?;:")
        if ending in {"please", "thanks", "done"} and len(filters) >= 2 and len(self.last_hits) == 1:
            self.committed = self.last_hits[0]["product_id"]
            return {"commit": self.committed, "filters": filters, "confidence": 0.95}
        return {"filters": filters, "confidence": min(0.95, 0.35 + 0.12 * len(filters))}

    def finish(self):
        filters = self._extract()
        state = tuple(sorted((key, str(value).casefold()) for key, value in filters.items()))
        if not self.last_hits or state not in self.searched_states:
            self.last_hits = self.tools.search(" ".join(self.words), filters)
            self.searched_states.add(state)
        return self.last_hits[0]["product_id"] if self.last_hits else None
