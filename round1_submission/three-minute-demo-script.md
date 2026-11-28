# Three-minute demo plan

## Before recording

From the repository root, open two terminals and enter `StyleFit` in each. Start the bridge in terminal 1 with `python assistant/agent_server.py` on Windows or `python3 assistant/agent_server.py` on Ubuntu. In terminal 2, run `npm install` once and then `npm start`. Open <http://localhost:3000/assistant.html>. The browser demo uses the same live StyleFit items shown on the Shop page, including their existing photos and product links. The benchmark command remains separate and runs against the official challenge catalogue. Neither path makes Rezolve Labs API calls; the team reports that use was later omitted. See [the competition clarification](competition-clarification.md).

## 0:00–0:25 — The problem

Show the streaming prompt: “olive silk dress, size M, under two hundred.” Explain that a conventional search waits for the whole request, while this assistant updates its interpretation as each word arrives.

## 0:25–1:20 — Live request and correction

Use the browser page to enter a request word by word. Show the filter state and search count, then show the real product image and **View in StyleFit Shop** link. Try the size-correction example (“size S, actually size M”) and add a late budget. If a product has already appeared, show its invalidated state as the new constraint arrives. Explain that the final answer comes from in-stock items and must satisfy the recognized filters.

## 1:20–2:20 — Public benchmark

Run the documented evaluator command on all 300 public dev examples. Show the evaluator output and the saved per-request JSONL. The 27 November 2026 run measured 79.0% accuracy vs. 52.7% baseline, score 31.6 vs. 20.0, zero wrong commits, 1.00 searches/request, and 0.00 average early words. Explain that this demonstrates improved final selection on the public set but not yet an early-commit advantage.

## 2:20–3:00 — Design and capability status

Summarize the correction-aware browser assistant and the separate Challenge 1 benchmark agent. State that both use local catalogue search, and neither calls Rezolve Labs; explain that the team received a later clarification that it is not required, while the older supplied brief says otherwise. Close by showing the refreshed public benchmark output and noting it is separate from the 15-item StyleFit storefront demo.
