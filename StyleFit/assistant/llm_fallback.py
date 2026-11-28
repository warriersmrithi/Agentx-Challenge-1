"""Optional rescue path: a local Ollama model fills slots the rules could not read.

Runs ONLY at finish() and ONLY when the rule-based answer is ambiguous (not unique), so it
costs ~0 on normal requests.  Fails safe: any error -> returns None and the rules decide.

    ollama pull qwen3:8b            # or whatever tag you installed
    OLLAMA_MODEL=qwen3:8b AGENT_LLM=1 python evaluate.py --agent my_agent.py
"""
import json
import os
import re
import urllib.request

from parser import BRANDS, COLOURS, CATEGORY_WORDS

CATEGORIES = sorted(set(CATEGORY_WORDS.values()))
COLOUR_LIST = sorted(set(COLOURS.values()))


def ask_filters(text, known, timeout=20):
    prompt = (
        "Extract shopping filters from the request. Reply with ONE JSON object only.\n"
        f"category must be one of {CATEGORIES} or null.\n"
        f"colour must be one of {COLOUR_LIST} or null.\n"
        f"brand must be one of {BRANDS} or null.\n"
        "size is a string like 'M', 'XL', '9', '32' or null. max_price is an integer rupees or null.\n"
        "If the shopper corrected themselves, keep the corrected value.\n"
        f"Request: {text}\nAlready known: {json.dumps(known)}\nJSON:"
    )
    body = json.dumps({"model": os.environ.get("OLLAMA_MODEL", "qwen3:8b"), "prompt": prompt,
                       "stream": False, "format": "json", "options": {"temperature": 0}}).encode()
    try:
        req = urllib.request.Request(os.environ.get("OLLAMA_URL", "http://localhost:11434/api/generate"),
                                     body, {"Content-Type": "application/json"})
        raw = json.loads(urllib.request.urlopen(req, timeout=timeout).read())["response"]
        data = json.loads(re.search(r"\{.*\}", raw, re.S).group(0))
    except Exception:
        return None
    out = {}
    if data.get("category") in CATEGORIES:
        out["category"] = data["category"]
    if data.get("colour") in COLOUR_LIST:
        out["colour"] = data["colour"]
    if data.get("brand") in BRANDS:
        out["brand"] = data["brand"]
    if isinstance(data.get("size"), (str, int)) and str(data["size"]).strip():
        out["size"] = str(data["size"]).strip().upper() if not str(data["size"]).isdigit() else str(data["size"])
    if isinstance(data.get("max_price"), int):
        out["max_price"] = data["max_price"]
    return out
