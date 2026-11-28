"""Incremental request parser.

parse(words) re-reads the words seen so far and returns the shopper's current filters
plus a few "is it safe to act yet?" signals. Pure Python, no catalogue lookups: the
vocabulary below was built from catalogue.csv (brands, colours, categories, sizes) plus
hand-written synonyms, Hindi words and number words.
"""
import difflib
import re

# ---------------------------------------------------------------- vocabulary
BRANDS = ["Urbanyx", "Pacevo", "Loomsy", "Strydo", "Northweft", "Tanaro", "Zentrail", "Kudova",
          "Mehrin", "Kesar Loom", "Wavlo", "Carrafel", "Audora", "Packwise", "Sonquil",
          "Horavo", "Tikkra", "Ledgerly"]
BRAND_BY_WORD = {b.split()[0].lower(): b for b in BRANDS}

COLOURS = {
    "black": "black", "navy": "navy", "grey": "grey", "gray": "grey", "blue": "blue",
    "white": "white", "olive": "olive", "red": "red", "maroon": "maroon", "green": "green",
    "beige": "beige", "brown": "brown", "yellow": "yellow", "pink": "pink", "tan": "tan",
    "gold": "gold", "golden": "gold", "silver": "silver",
    # Hindi / Hinglish
    "kaala": "black", "kala": "black", "kaali": "black", "safed": "white", "safeed": "white",
    "laal": "red", "lal": "red", "neela": "blue", "neeli": "blue", "hara": "green", "hari": "green",
    "peela": "yellow", "peeli": "yellow", "gulabi": "pink", "bhura": "brown", "bhuri": "brown",
    "sunehri": "gold", "chandi": "silver", "slate": "grey", "charcoal": "grey",
    "cream": "beige", "khaki": "beige", "burgundy": "maroon",
}

CATEGORY_WORDS = {
    "sneakers": "sneakers", "sneaker": "sneakers", "kicks": "sneakers", "trainers": "sneakers",
    "runners": "running shoes", "runner": "running shoes",
    "sandals": "sandals", "sandal": "sandals", "slides": "sandals", "slide": "sandals",
    "floaters": "sandals", "floater": "sandals", "chappals": "sandals", "chappal": "sandals",
    "slippers": "sandals", "flipflops": "sandals",
    "kurta": "kurtas", "kurtas": "kurtas", "kurti": "kurtas", "kurtis": "kurtas",
    "shirt": "shirts", "shirts": "shirts",
    "t-shirt": "t-shirts", "t-shirts": "t-shirts", "tshirt": "t-shirts", "tshirts": "t-shirts",
    "tee": "t-shirts", "tees": "t-shirts",
    "hoodie": "hoodies", "hoodies": "hoodies", "sweatshirt": "hoodies", "sweatshirts": "hoodies",
    "pullover": "hoodies",
    "jacket": "jackets", "jackets": "jackets", "windcheater": "jackets", "bomber": "jackets",
    "jeans": "jeans", "denims": "jeans", "denim": "jeans",
    "trackpants": "track pants", "trackpant": "track pants", "joggers": "track pants",
    "jogger": "track pants", "trackies": "track pants", "lowers": "track pants",
    "dress": "dresses", "dresses": "dresses", "frock": "dresses", "gown": "dresses",
    "backpack": "backpacks", "backpacks": "backpacks", "rucksack": "backpacks",
    "rucksacks": "backpacks", "bag": "backpacks", "bags": "backpacks", "knapsack": "backpacks",
    "cap": "caps", "caps": "caps", "hat": "caps",
    "headphones": "headphones", "headphone": "headphones", "headset": "headphones",
    "headsets": "headphones", "earphones": "headphones", "earphone": "headphones",
    "watch": "watches", "watches": "watches", "wristwatch": "watches", "wristwatches": "watches",
    "wallet": "wallets", "wallets": "wallets", "purse": "wallets",
}
# two-word category phrases (checked at the second word)
CATEGORY_PAIRS = {
    ("running", "shoes"): "running shoes", ("running", "shoe"): "running shoes",
    ("jogging", "shoes"): "running shoes", ("running", "sneakers"): "running shoes",
    ("jogging", "sneakers"): "running shoes", ("sports", "shoes"): "running shoes",
    ("track", "pants"): "track pants", ("track", "pant"): "track pants",
    ("hooded", "sweatshirt"): "hoodies", ("t", "shirt"): "t-shirts", ("t", "shirts"): "t-shirts",
    ("bag", "pack"): "backpacks", ("back", "pack"): "backpacks", ("wrist", "watch"): "watches",
    ("casual", "shoes"): "sneakers", ("casual", "sneakers"): "sneakers",
    ("flip", "flops"): "sandals", ("hand", "watch"): "watches",
}
# words that, alone, make a category *likely* but need the next word (so don't act yet)
CATEGORY_OPENERS = {"running": "running shoes", "jogging": "running shoes", "track": "track pants",
                    "hooded": "hoodies", "casual": None, "t": "t-shirts", "wrist": "watches",
                    "sports": "running shoes", "flip": "sandals", "back": None}

LETTER_SIZES = {"xxs": "XS", "xs": "XS", "s": "S", "m": "M", "l": "L", "xl": "XL", "xxl": "XXL",
                "2xl": "XXL", "3xl": "XXL", "xxxl": "XXL"}
WORD_SIZES = {"small": "S", "medium": "M", "large": "L", "med": "M", "sml": "S",
              "x-large": "XL", "xlarge": "XL", "x-small": "XS", "xsmall": "XS", "xx-large": "XXL",
              "xxlarge": "XXL", "2xlarge": "XXL"}

# --------------------------------------------------------------- numbers
UNITS = {"zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
         "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13,
         "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18,
         "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60,
         "seventy": 70, "eighty": 80, "ninety": 90}
HI_UNITS = {"ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5,
            "chhe": 6, "chah": 6, "chhah": 6, "saat": 7, "aath": 8, "nau": 9, "das": 10,
            "gyarah": 11, "barah": 12, "terah": 13, "chaudah": 14, "pandrah": 15, "solah": 16,
            "satrah": 17, "atharah": 18, "unnis": 19, "bees": 20, "pachees": 25, "tees": 30,
            "chalis": 40, "pachaas": 50, "saath": 60, "sattar": 70, "assi": 80, "nabbe": 90}
AMBIGUOUS_HI = {"ek", "do", "teen", "char", "saat", "nau", "das"}     # also plain words/names
MULT = {"hundred": 100, "sau": 100, "thousand": 1000, "hazaar": 1000, "hazar": 1000}
NUM_RE = re.compile(r"^[₹]?(\d[\d,]*(?:\.\d+)?)(k)?$")

BUDGET_CUES = {"under", "below", "within", "max", "maximum", "budget", "upto", "beneath",
               "than", "most", "cheaper", "limit"}
BUDGET_POST = {"tak", "andar", "kam", "rupees", "rupaye", "rs", "inr", "rupee"}
CURRENCY = {"rs", "inr", "rupees", "rupee", "₹", "rs."}
SIZE_CUES = {"size", "uk", "waist", "sz", "number"}
MARKERS = {"no", "wait", "actually", "oops", "oops,", "sorry", "mean", "meant", "rather",
           "instead", "nahi", "nahin", "matlab", "make", "change", "correction", "scratch",
           "whoops", "ignore", "or"}
FILLERS = {"uh", "um", "hmm", "umm", "uhh", "er", "like", "so", "well", "ok", "okay"}
ADD_MARKERS = {"also", "oh", "and", "aur", "plus", "haan", "ek", "one", "baat", "more", "thing"}


def norm(w):
    w = w.strip().lower()
    w = w.strip(" ,.;:!?\"()[]{}")
    return w


def punct(w):
    m = re.search(r"[,.;:!?]+$", w.strip())
    return m.group(0) if m else ""


def read_number(toks, i, ends=None):
    """Read a number starting at toks[i]. Returns (value, next_i, has_multiplier, ambiguous_only)
    or None.  Handles 1,500 / ₹2000 / 2.5k / forty five hundred / one thousand five hundred /
    saadhe teen hazaar / pandrah sau / dhai hazaar."""
    n = len(toks)
    t = toks[i]
    m = NUM_RE.match(t)
    if m:
        v = float(m.group(1).replace(",", ""))
        if m.group(2):
            v *= 1000
        j = i + 1
        has_mult = bool(m.group(2))
        if j < n and toks[j] in MULT and v < 1000:
            v *= MULT[toks[j]]
            has_mult = True
            j += 1
        return int(round(v)), j, has_mult, False
    total, cur, j, seen, has_mult = 0.0, 0.0, i, False, False
    only_ambig = True
    half = False
    while j < n:
        w = toks[j]
        if j > i and ends is not None and ends[j - 1] and seen:
            break                      # punctuation after the previous word ends the number
        if w == "saadhe":
            half = True
            j += 1
            seen = True
            continue
        if w in ("dhai", "dhaai"):
            cur += 2.5
            seen = True
            only_ambig = False
            j += 1
            continue
        if w in ("derh", "dedh"):
            cur += 1.5
            seen = True
            only_ambig = False
            j += 1
            continue
        if w in UNITS or w in HI_UNITS:
            if w in HI_UNITS and w not in UNITS:
                # Hindi words may also be ordinary words: only count them inside a multiplier phrase
                nxt = toks[j + 1] if j + 1 < n else None
                if w in AMBIGUOUS_HI and nxt in ("number", "size", "uk", "waist"):
                    pass
                elif w in AMBIGUOUS_HI and not (nxt in MULT or seen):
                    # allow when it's the start of a phrase that ends in a multiplier later
                    if not (j + 1 < n and (toks[j + 1] in MULT)):
                        break
                v = HI_UNITS[w]
            else:
                v = UNITS[w]
            if w not in AMBIGUOUS_HI:
                only_ambig = False
            if half:
                v += 0.5
                half = False
            cur += v
            seen = True
            j += 1
            continue
        if w in MULT:
            if not seen:
                cur = 1
            total += (cur or 1) * MULT[w] if MULT[w] == 1000 else 0
            if MULT[w] == 1000:
                cur = 0
            else:
                cur = (cur or 1) * 100
            has_mult = True
            seen = True
            j += 1
            continue
        if w == "and" and seen and j + 1 < n and (toks[j + 1] in UNITS or toks[j + 1] in MULT):
            j += 1
            continue
        break
    if not seen:
        return None
    return int(round(total + cur)), j, has_mult, only_ambig


# --------------------------------------------------------------------- parse
class Parsed:
    def __init__(self):
        self.filters = {}
        self.last_end = -1          # index of last token consumed by a slot value
        self.marker_idx = -1        # last correction-marker token index
        self.marker_resolved = True
        self.open_reason = None     # why we must not act yet
        self.changes = 0            # how many slot overrides (corrections) happened
        self.cue_wait = None
        self.n = 0
        self.slot_end = {}


def _brand_fuzzy(w):
    if len(w) < 5 or w in COLOURS or w in CATEGORY_WORDS or w in UNITS or w in HI_UNITS:
        return None
    hit = difflib.get_close_matches(w, list(BRAND_BY_WORD), n=1, cutoff=0.84)
    return BRAND_BY_WORD[hit[0]] if hit else None


STOP = {"please", "thanks", "thank", "urgent", "urgently", "gift", "wedding", "office", "brother",
        "diwali", "formal", "casual", "black", "white", "which", "other", "there", "these", "those",
        "about", "would", "could", "should", "budget", "within", "under", "below", "maximum",
        "looking", "something", "available", "anything", "nothing", "flashy", "week", "wanted",
        "dikhao", "milega", "chahiye", "kuch", "hamare", "bhaiya", "aapke", "matlab", "wala",
        "purchase", "search", "buying", "pieces", "number", "brand", "colour", "color", "extra",
        "double", "sports", "formal", "shorts", "pants", "shoes", "shoe", "from", "mother", "father"}


def _fuzzy_vocab(w):
    """Typo-tolerant lookup for category / colour words (e.g. 'sneekers', 'jaket', 'blak')."""
    if len(w) < 5 or w in STOP or w in UNITS or w in HI_UNITS or w in MULT or NUM_RE.match(w):
        return None
    for vocab, kind in ((CATEGORY_WORDS, "category"), (COLOURS, "colour")):
        hit = difflib.get_close_matches(w, [k for k in vocab if len(k) >= 4], n=1, cutoff=0.86)
        if hit:
            return kind, vocab[hit[0]]
    return None


def parse(words):
    toks = [norm(w) for w in words]
    ends = [bool(re.search(r"[,.;!?]$", w.strip())) for w in words]
    n = len(toks)
    P = Parsed()
    P.n = n
    F = P.filters

    def setslot(slot, val, start, end):
        if slot in F and F[slot] != val:
            P.changes += 1
        F[slot] = val
        P.slot_end[slot] = end
        P.last_end = max(P.last_end, end)
        if P.marker_idx >= 0 and start > P.marker_idx:
            P.marker_resolved = True

    i = 0
    while i < n:
        t = toks[i]
        if not t:
            i += 1
            continue
        # ---- correction markers
        if t in MARKERS and t != "or":
            if t == "make" and i + 1 < n and toks[i + 1] == "sure":
                i += 2
                continue
            if t == "no" and i + 1 < n and toks[i + 1] in ("brand", "preference"):
                i += 1
                continue
            P.marker_idx, P.marker_resolved = i, False
            i += 1
            continue
        if t == "or" and i + 1 < n and toks[i + 1] == "rather":
            i += 1
            continue
        if t == "or" and F:
            # "blue Wavlo, or Sonquil": a new value may follow
            P.marker_idx, P.marker_resolved = i, False
            i += 1
            continue
        if t in FILLERS:
            i += 1
            continue

        # ---- two-word category phrases
        if i > 0 and (toks[i - 1], t) in CATEGORY_PAIRS:
            setslot("category", CATEGORY_PAIRS[(toks[i - 1], t)], i - 1, i)
            i += 1
            continue
        if t == "pair" or t == "of":
            i += 1
            continue
        # a lone ambiguous 'shoes' (running shoes vs sneakers): not a category on its own
        if t in ("shoes", "shoe"):
            if i > 0 and toks[i - 1] in ("running", "jogging", "sports", "casual"):
                i += 1
                continue
            P.open_reason = P.open_reason or "ambiguous_shoes"
            i += 1
            continue
        # category opener at end of the words so far (next word could change the meaning)
        if t in CATEGORY_OPENERS and i == n - 1:
            val = CATEGORY_OPENERS[t]
            if val and t not in CATEGORY_WORDS:
                P.open_reason = "category_opener"
                i += 1
                continue
            if val is None:
                P.open_reason = "category_opener"
                i += 1
                continue
        if t in CATEGORY_WORDS:
            setslot("category", CATEGORY_WORDS[t], i, i)
            i += 1
            continue

        # ---- brands
        if t in BRAND_BY_WORD:
            b = BRAND_BY_WORD[t]
            if b == "Kesar Loom":
                if i + 1 < n and toks[i + 1] == "loom":
                    setslot("brand", b, i, i + 1)
                    i += 2
                    continue
                if i + 1 >= n:
                    P.open_reason = "brand_opener"
                    i += 1
                    continue
            setslot("brand", b, i, i)
            i += 1
            continue
        if t == "loom" and i > 0 and toks[i - 1] == "kesar":
            i += 1
            continue

        # ---- colours
        if t in COLOURS:
            c = COLOURS[t]
            if t in ("blue", "green") and i > 0 and (
                    (t == "blue" and toks[i - 1] == "navy") or (t == "green" and toks[i - 1] == "olive")):
                P.slot_end["colour"] = i
                P.last_end = max(P.last_end, i)
                i += 1
                continue
            setslot("colour", c, i, i)
            i += 1
            continue

        # ---- sizes: words & letters
        if t == "extra" or t == "double":
            # extra large / extra small / double xl / double extra large / extra extra large
            nxt = toks[i + 1] if i + 1 < n else None
            nxt2 = toks[i + 2] if i + 2 < n else None
            if nxt is None:
                P.open_reason = "size_opener"
                i += 1
                continue
            if nxt == "large":
                setslot("size", "XL", i, i + 1)
                i += 2
                continue
            if nxt == "small":
                setslot("size", "XS", i, i + 1)
                i += 2
                continue
            if nxt in ("xl", "l"):
                setslot("size", "XXL", i, i + 1)
                i += 2
                continue
            if nxt == "extra":
                if nxt2 is None:
                    P.open_reason = "size_opener"
                    i += 2
                    continue
                if nxt2 == "large":
                    setslot("size", "XXL", i, i + 2)
                    i += 3
                    continue
            i += 1
            continue
        if t in LETTER_SIZES and not (t in ("s", "m", "l") and False):
            setslot("size", LETTER_SIZES[t], i, i)
            i += 1
            continue
        if t in WORD_SIZES:
            setslot("size", WORD_SIZES[t], i, i)
            i += 1
            continue

        # ---- numbers: budget or numeric size
        prev = toks[i - 1] if i > 0 else ""
        prev2 = toks[i - 2] if i > 1 else ""
        r = read_number(toks, i, ends)
        if r is not None:
            val, j, has_mult, only_ambig = r
            # is the number group still growing at the end of the words?
            open_num = (j >= n and not NUM_RE.match(t))
            cue_before = prev in BUDGET_CUES or (prev == "to" and prev2 == "up") or (
                prev in CURRENCY and (prev2 in BUDGET_CUES or (prev2 == "to") or prev2 == "")) or (
                prev in ("rs", "inr", "₹")) or t.startswith("₹")
            if t.startswith("₹") or prev in CURRENCY and prev2 in BUDGET_CUES | {"to"}:
                cue_before = True
            size_cue = prev in SIZE_CUES or (prev == "uk" and prev2 == "size")
            nxt = toks[j] if j < n else None
            nxt2 = toks[j + 1] if j + 1 < n else None
            post_budget = nxt in BUDGET_POST and (nxt != "kam" or True)
            post_size = nxt in ("uk", "number", "size", "waist", "inch", "inches")
            if cue_before and val >= 50 and not only_ambig or (cue_before and has_mult):
                setslot("max_price", val, i, j - 1)
                if open_num:
                    P.open_reason = "number_open"
                i = j
                continue
            if size_cue and val < 60 and not (only_ambig and not NUM_RE.match(t)) and not (
                    t in ("one", "two") and not NUM_RE.match(t)):
                setslot("size", str(val), i, j - 1)
                i = j
                if i < n and toks[i] in ("uk", "size", "number"):
                    P.slot_end["size"] = i
                    P.last_end = max(P.last_end, i)
                    i += 1
                if open_num:
                    P.open_reason = "number_open"
                continue
            if post_size and val < 60:
                end = j
                if nxt in ("inch", "inches") and nxt2 == "waist":
                    end = j + 1
                setslot("size", str(val), i, end)
                i = end + 1
                continue
            if (post_budget or (nxt == "se" and nxt2 == "kam")) and val >= 100:
                setslot("max_price", val, i, j - 1)
                i = j
                continue
            if val >= 100 and has_mult and not only_ambig:
                setslot("max_price", val, i, j - 1)    # "2 thousand" with no cue word
                if open_num:
                    P.open_reason = "number_open"
                i = j
                continue
            if (not only_ambig) and NUM_RE.match(t) and val >= 200:
                # a bare big number in a shopping request is almost always the budget
                setslot("max_price", val, i, j - 1)
                i = j
                continue
            # bare small number right after a correction marker => size correction
            if (P.marker_idx >= 0 and not P.marker_resolved and "size" in F
                    and val < 60 and i - P.marker_idx <= 4):
                setslot("size", str(val), i, j - 1)
                i = j
                continue
            if open_num and (cue_before or size_cue):
                P.open_reason = "number_open"
            i = j if j > i else i + 1
            continue

        # ---- cue seen but the value has not arrived yet (end of the words)
        if t in SIZE_CUES and t != "number" and i == n - 1:
            P.open_reason = "size_cue"
            i += 1
            continue
        if t in BUDGET_CUES and i >= n - 2 and t != "than":
            P.open_reason = "budget_cue"
            i += 1
            continue
        if t in ("up",) and i == n - 1:
            P.open_reason = "budget_cue"

        # ---- fuzzy brand (typos)
        fb = _brand_fuzzy(t)
        if fb:
            setslot("brand", fb, i, i)
        else:
            fv = _fuzzy_vocab(t)
            if fv:
                setslot(fv[0], fv[1], i, i)
        i += 1

    # "... size 8, I mean size 7": a trailing "I" after the first slot may open a correction
    if F and n >= 1 and toks[-1] in ("i", "i'd", "i'm") and n - 1 > P.last_end and P.last_end >= 0:
        P.open_reason = P.open_reason or "maybe_correction"
    # a marker with no new value after it => don't act yet (only for a few words)
    if P.marker_idx >= 0 and not P.marker_resolved and n - 1 - P.marker_idx <= 4:
        P.open_reason = P.open_reason or "marker_pending"
    return P


if __name__ == "__main__":
    import json
    import sys
    reqs = [json.loads(l) for l in open("dev.jsonl", encoding="utf-8")]
    keys = ["category", "colour", "size", "brand", "max_price"]
    ok = {k: 0 for k in keys}
    bad = []
    for r in reqs:
        p = parse(r["words"])
        allok = True
        for k in keys:
            if str(p.filters.get(k)).lower() == str(r["filters"].get(k)).lower():
                ok[k] += 1
            else:
                allok = False
        if not allok:
            bad.append((r, p.filters))
    print({k: round(v / len(reqs), 3) for k, v in ok.items()}, "full-match", len(reqs) - len(bad))
    for r, f in bad[:int(sys.argv[1]) if len(sys.argv) > 1 else 15]:
        print(r["tags"], r["text"], "\n   gold", r["filters"], "\n   got ", f)
