"""Local HTTP bridge from StyleFit's browser UI to its live product inventory.

Run from the StyleFit folder with ``python assistant/agent_server.py``. Products
are loaded from the Node app's public read-only API when each assistant session starts.
"""
import json
import os
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import URLError
from urllib.request import urlopen

from store_agent import Agent, StoreTools

PORT = int(os.environ.get("AGENT_PORT", "8001"))
STORE_API = os.environ.get("STYLEFIT_PRODUCTS_URL", "http://127.0.0.1:3000/api/products")
MAX_SESSIONS = 200
LOCK = threading.RLock()
SESSIONS = {}


class StoreUnavailable(Exception):
    pass


def load_products():
    try:
        with urlopen(STORE_API, timeout=5) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except (URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
        raise StoreUnavailable("StyleFit is offline. Start the website before opening the assistant.") from exc
    products = payload.get("products") if isinstance(payload, dict) else None
    if not isinstance(products, list):
        raise StoreUnavailable("StyleFit returned an unreadable product list.")
    return products


def public(product):
    if not product:
        return None
    keys = ("product_id", "id", "title", "name", "brand", "category", "colour", "size",
            "sizes", "price", "stock", "image", "description")
    return {key: product.get(key) for key in keys}


def need(body, key):
    if key not in body:
        raise ValueError(f"missing '{key}'")
    return body[key]


def handle(path, body):
    if path == "/start":
        tools = StoreTools(load_products())
        if not tools.products:
            raise StoreUnavailable("There are no in-stock StyleFit products to recommend.")
        with LOCK:
            sid = uuid.uuid4().hex
            agent = Agent(tools)
            agent.start(sid)
            if len(SESSIONS) >= MAX_SESSIONS:
                SESSIONS.pop(next(iter(SESSIONS)))
            SESSIONS[sid] = {"agent": agent, "tools": tools, "words": 0}
        return {"sid": sid, "mode": "safe", "catalogue": "StyleFit shop"}

    sid = str(need(body, "sid"))
    with LOCK:
        session = SESSIONS.get(sid)
    if session is None:
        raise KeyError("unknown session; call /start first")
    agent, tools = session["agent"], session["tools"]

    if path == "/observe":
        word = str(need(body, "word"))[:80]
        with LOCK:
            out = agent.observe(word) or {}
            session["words"] += 1
            committed = agent.committed
            product = tools.seen.get(committed) if committed else None
            filters = out.get("filters", {})
            valid = product is not None and all(
                (str(product.get("category", "")).casefold() == str(value).casefold() if key == "category" else
                 str(product.get("colour", "")).casefold() == str(value).casefold() if key == "colour" else
                 str(product.get("size", "")).casefold() == str(value).casefold() if key == "size" else
                 str(product.get("brand", "")).casefold() == str(value).casefold() if key == "brand" else
                 float(product.get("price", 0)) <= float(value) if key == "max_price" else False)
                for key, value in filters.items()
            ) if committed else None
        return {
            "word_index": session["words"],
            "filters": filters,
            "confidence": out.get("confidence", 0.0),
            "commit": public(tools.seen.get(out["commit"])) if out.get("commit") else None,
            # A live preview is informational and may change as more words arrive.
            "preview": public(agent.last_hits[0]) if filters and agent.last_hits else None,
            "still_valid": valid,
            "searches": tools.searches,
        }

    if path == "/finish":
        with LOCK:
            final_id = agent.finish() or agent.committed
            final = tools.seen.get(final_id) if final_id else None
            committed = agent.committed
        return {
            "final": public(final),
            "committed_early": committed,
            "commit_stood": committed is None or committed == final_id,
            "searches": tools.searches,
            "words": session["words"],
        }
    raise KeyError("unknown endpoint")


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"ok": True, "sessions": len(SESSIONS), "catalogue": "StyleFit shop"})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size > 8192:
                return self._send(413, {"error": "too large"})
            body = json.loads(self.rfile.read(size) or b"{}")
            self._send(200, handle(self.path, body))
        except StoreUnavailable as exc:
            self._send(503, {"error": str(exc), "code": "store_unavailable"})
        except KeyError as exc:
            self._send(404, {"error": str(exc).strip("'")})
        except (ValueError, json.JSONDecodeError) as exc:
            self._send(400, {"error": str(exc)})
        except Exception as exc:  # Keep tracebacks out of browser responses.
            print("[agent_server] error:", repr(exc), file=__import__("sys").stderr)
            self._send(500, {"error": "agent error"})

    def log_message(self, *_args):
        pass


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"StyleFit agent server on http://127.0.0.1:{PORT}  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
