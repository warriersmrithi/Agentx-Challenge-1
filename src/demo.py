"""Run a visible word-by-word demo of the anticipatory commerce agent.

Usage from the project root:
    py -3 src/demo.py
    py -3 src/demo.py --text "Find Urbanyx sandals in black size eight sorry size seven under seven hundred please"
"""
import argparse
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STARTER = ROOT / "starter_kit" / "ps1-anticipatory-commerce"
sys.path.insert(0, str(STARTER))
sys.path.insert(0, str(ROOT / "src"))

from agent import Agent  # noqa: E402
from evaluate import Tools  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--text",
        default="Find Urbanyx sandals in black size eight sorry size seven under seven hundred please",
        help="A sample shopping request to stream word by word.",
    )
    parser.add_argument("--delay", type=float, default=0.28,
                        help="Seconds between words (default: 0.28).")
    args = parser.parse_args()

    tools = Tools()
    agent = Agent(tools)
    agent.start("terminal-demo")
    print("AgentX Anticipatory Commerce — live word stream")
    print("Press Ctrl+C to stop.\n")

    last_filters = None
    for word in args.text.split():
        result = agent.observe(word) or {}
        filters = result.get("filters", {})
        print(f"Shopper: {word}", flush=True)
        if filters != last_filters:
            print(f"  Agent filters: {filters or 'still listening'}", flush=True)
            last_filters = dict(filters)
        if result.get("confidence") is not None:
            print(f"  Confidence: {result['confidence']:.2f}", flush=True)
        if tools.searches:
            print(f"  Early searches run: {tools.searches}", flush=True)
        if result.get("commit"):
            print(f"  Product shown: {result['commit']}", flush=True)
        time.sleep(max(0, args.delay))

    product_id = agent.finish()
    product = next((p for p in agent.last_hits if p["product_id"] == product_id), None)
    print("\nFinal full-request check:", flush=True)
    if product:
        print(f"  {product['product_id']} — {product['title']}", flush=True)
        print(f"  {product['colour']}, size {product['size']}, Rs {product['price']:,}", flush=True)
    else:
        print(f"  Product ID: {product_id}", flush=True)
    print(f"  Counted searches: {tools.searches}", flush=True)


if __name__ == "__main__":
    main()
