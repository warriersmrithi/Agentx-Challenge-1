# AgentX Challenge 1: Anticipatory Commerce

This repository contains a streaming product-finding agent for the Techfest AgentX Challenge 1 starter kit. It parses filters while the shopper is still speaking, runs a counted early search, accounts for corrections and late constraints, and checks its final selection against the completed request.

## Current benchmark

Measured locally on the supplied 300-request `dev.jsonl` with the supplied evaluator:

| Measure | Agent | Starter baseline |
| --- | ---: | ---: |
| Final accuracy | 72.3% | 52.7% |
| Score | 28.9 | 20.0 |
| Wrong commits | 0 | 0 |
| Searches per request | 1.00 | 1.53 |
| Average earliness | 0.00 words | 0.00 words |

Tag accuracy: plain 76.3%, corrections 63.6%, late constraints 72.0%, code-mixed 64.0%. These are public dev-set results, not a prediction of hidden-set performance. A handful of strict unique results were committed on explicit completion cues; aggregate earliness rounds to 0.00 words/request, so the agent has not yet demonstrated a meaningful early-commit advantage.

The measured per-request output is [outputs/dev-results.jsonl](outputs/dev-results.jsonl), and the compact report is [outputs/dev-summary.md](outputs/dev-summary.md).

## Run it

Use Python 3.9 or later. From the repository root in PowerShell:

```powershell
py -3 src/demo.py
py -3 starter_kit/ps1-anticipatory-commerce/evaluate.py --agent src/agent.py --log outputs/dev-results.jsonl
py -3 -m unittest discover -s tests -v
```

The demo streams a sample request word by word; pass `--text "..."` to try a different request and `--delay 0.5` to slow the animation. The evaluator reads the public dev set by default. Re-running the benchmark command overwrites only `outputs/dev-results.jsonl` with a fresh per-request log. To compare against the baseline, keep the default baseline comparison enabled. For a deterministic run without comparison, add `--no-baseline`.

## Files

- `src/agent.py`: streaming filter parser, candidate search, conservative commit rule, and final answer.
- `src/demo.py`: visible word-by-word terminal demo.
- `tests/test_agent.py`: parser, correction, budget, search accounting, and final identifier checks.
- `outputs/dev-results.jsonl`: measured result for each public dev request.
- `docs/architecture.md`: design and capability status.
- `docs/abstract.md`: Round 1 abstract (under 500 words).
- `docs/demo-plan.md`: timed 3-minute demonstration plan.
- `docs/benchmark-instructions.md`: reproducible benchmark and test commands.

## Rezolve Labs status

The official brief requires a Rezolve Labs capability. The supplied folder has no Rezolve API reference, documented endpoint, coupon setup instructions, or credentials. The implementation therefore uses only the starter kit's counted local catalogue search and does **not** claim Rezolve Labs use or Round 1 compliance. No endpoint or credential has been guessed, and no secret was put in this repository. Add the official API documentation and keep any issued secret in a local, ignored `.env` file before wiring and benchmarking the capability.
