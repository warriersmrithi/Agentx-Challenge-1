# AgentX Challenge 1: Anticipatory Commerce

This repository contains a streaming product-finding agent for the Techfest AgentX Challenge 1 starter kit. It parses filters while the shopper is still speaking, runs a counted early search, accounts for corrections and late constraints, and checks its final selection against the completed request.

Repository: <https://github.com/abhiramkmarar/AgentX-Challenge1>

## Current benchmark

Measured locally on the supplied 300-request `dev.jsonl` with the supplied evaluator:

| Measure | Agent | Starter baseline |
| --- | ---: | ---: |
| Final accuracy | 79.0% | 52.7% |
| Score | 31.6 | 20.0 |
| Wrong commits | 0 | 0 |
| Searches per request | 1.00 | 1.53 |
| Average earliness | 0.00 words | 0.00 words |

Tag accuracy: plain 81.9%, corrections 72.7%, late constraints 80.0%, code-mixed 68.0%. These are public dev-set results, not a prediction of hidden-set performance. Aggregate earliness is 0.00 words/request, so this version improves final selection while not yet demonstrating the challenge's central early-commit advantage. Measurements are from the current code and supplied evaluator on 27 November 2026.

The measured per-request output is [outputs/dev-results.jsonl](outputs/dev-results.jsonl), and the compact report is [outputs/dev-summary.md](outputs/dev-summary.md).

## Run it

Use Python 3.9 or later. From the repository root in PowerShell:

```powershell
py -3 src/demo.py
py -3 starter_kit/ps1-anticipatory-commerce/evaluate.py --agent src/agent.py --log outputs/dev-results.jsonl
py -3 -m unittest discover -s tests -v
```

On Ubuntu, install Python 3 and run the same paths with `python3` in place of `py -3`. No third-party Python packages are required for the benchmark or tests.

The demo streams a sample request word by word; pass `--text "..."` to try a different request and `--delay 0.5` to slow the animation. The evaluator reads the public dev set by default. Re-running the benchmark command overwrites only `outputs/dev-results.jsonl` with a fresh per-request log. To compare against the baseline, keep the default baseline comparison enabled. For a deterministic run without comparison, add `--no-baseline`.

## StyleFit browser demo

The `StyleFit/` folder contains the supplied storefront UI. Its assistant now searches the same live in-stock products served to the Shop, displays their existing product photos, and links to their Shop detail pages. The public benchmark still uses `src/agent.py` and the official challenge catalogue. The team reports Rezolve Labs use was later omitted from the competition; see [the clarification note](docs/competition-clarification.md).

Requirements: Node.js 22.13+ and Python 3.9+. In PowerShell, open two terminals:

```powershell
cd StyleFit
python assistant/agent_server.py
```

In the second terminal:

```powershell
cd StyleFit
npm install
npm start
```

Then open <http://localhost:3000/assistant.html>. Type a request one word at a time; press Enter to finish. The browser assistant searches StyleFit's current in-stock catalogue; the benchmark continues to use the competition catalogue. The UI marks an earlier product as invalid as soon as new filters no longer match it. Stop each server with Ctrl+C.

## Files

- `src/agent.py`: streaming filter parser, candidate search, conservative commit rule, and final answer.
- `src/demo.py`: visible word-by-word terminal demo.
- `tests/test_agent.py`: parser, correction, budget, search accounting, and final identifier checks.
- `outputs/dev-results.jsonl`: measured result for each public dev request.
- `docs/architecture.md`: design and capability status.
- `docs/capabilities-used.md`: explicit capability list and unresolved rules clarification.
- `docs/abstract.md`: Round 1 abstract (under 500 words).
- `docs/demo-plan.md`: timed 3-minute demonstration plan.
- `docs/benchmark-instructions.md`: reproducible benchmark and test commands.
- `StyleFit/public/assistant.html`: browser-based demo UI.
- `StyleFit/assistant/agent_server.py`: local bridge to the StyleFit product API.
- `StyleFit/assistant/store_agent.py`: streaming filter and ranking logic for live StyleFit inventory.

## Competition clarification

The team reports a later WhatsApp clarification dated 26 November 2026 stating that Rezolve Labs use has been omitted and is not required. The current [Techfest AgentX page](https://techfest.org/competitions/agentx) also lists the Round 1 deliverables without a Rezolve integration. The supplied older brief still says Rezolve is mandatory; see [the clarification note](docs/competition-clarification.md) for the change history. This project uses the starter kit's local catalogue search and does not claim to use a Rezolve API.
