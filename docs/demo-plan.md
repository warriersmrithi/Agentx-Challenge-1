# Three-minute demo plan

## 0:00–0:25 — The problem

Show the streaming prompt: “black running shoes, size nine, under two thousand.” Explain that a conventional search waits for the whole request, while this agent updates its interpretation as each word arrives.

## 0:25–1:20 — Live request and correction

Run a request word by word. Show the filter state and the early counted catalogue search. Then use a correction such as “black — no, white” and add a late size or budget constraint. Show that the final answer is chosen after applying the complete corrected filter state. Explain that the current commit policy is deliberately conservative because wrong commits receive a severe penalty.

## 1:20–2:20 — Public benchmark

Run the documented evaluator command on all 300 public dev examples. Show the evaluator output and the saved per-request JSONL. Report the measured values: 72.3% accuracy vs. 52.7% baseline, score 28.9 vs. 20.0, zero wrong commits, 1.00 searches/request. Point out that average earliness is 0.00 words; do not present this run as proof of an early-commit advantage.

## 2:20–3:00 — Design and capability status

Summarize the streaming parser, broad early candidate pool, correction-aware final filtering, and standard-library footprint. State plainly that Rezolve Labs integration remains outstanding because no API documentation, endpoint information, coupon setup, or credentials were present in the supplied materials. Do not claim a Rezolve capability in the demo until it is wired and shown working. Close with the next milestone: integrate the documented capability and re-run the benchmark before submission.
