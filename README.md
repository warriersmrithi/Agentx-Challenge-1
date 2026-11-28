# AgentX Challenge 1: anticipatory commerce

This repository contains the Challenge 1 benchmark agent and a browser demo built into the StyleFit shop. The benchmark agent reads a request one word at a time, updates its filters and searches the supplied product catalogue. It keeps a broad candidate list so it can apply corrections and late constraints before choosing the final item.

Repository: <https://github.com/abhiramkmarar/AgentX-Challenge1>

## Public dev-set results

I ran the supplied evaluator on all 300 public requests on 27 November 2026.

| Measure | Agent | Baseline |
| --- | ---: | ---: |
| Final accuracy | 79.0% | 52.7% |
| Score | 31.6 | 20.0 |
| Wrong commits | 0 | 0 |
| Searches per request | 1.00 | 1.53 |
| Average earliness | 0.00 words | 0.00 words |

Accuracy by request type was 81.9% for plain requests, 72.7% for corrections, 80.0% for late constraints, and 68.0% for code-mixed requests. These are public-set measurements, not a prediction of the hidden-set result. The agent usually waits until the request ends, so this run does not show an early recommendation advantage.

The per-request output is in [outputs/dev-results.jsonl](outputs/dev-results.jsonl), with a summary in [outputs/dev-summary.md](outputs/dev-summary.md).

## Run the benchmark and tests

Install Python 3.9 or later. From the repository root, use PowerShell on Windows:

```powershell
py -3 src/demo.py
py -3 starter_kit/ps1-anticipatory-commerce/evaluate.py --agent src/agent.py --log outputs/dev-results.jsonl
py -3 -m unittest discover -s tests -v
```

On Ubuntu, replace `py -3` with `python3`. The benchmark and tests need no third-party Python packages. To try your own request in the terminal demo, add `--text "..."`. Add `--delay 0.5` to slow the word-by-word display. The benchmark compares results with the supplied baseline by default; add `--no-baseline` to skip that comparison.

## Run the StyleFit browser demo

The assistant searches the same in-stock products used by the StyleFit Shop. It shows the product's existing photo and links to its Shop page. This demo uses StyleFit's own product list. The benchmark uses the separate catalogue supplied for Challenge 1.

You need Node.js 22.13+ and Python 3.9+. Open two terminals in the `StyleFit` folder. Start the Python bridge in the first terminal:

```powershell
python assistant/agent_server.py
```

On Ubuntu, use `python3` instead of `python`. In the second terminal, install the Node packages once, then start the shop:

```powershell
npm install
npm start
```

Open <http://localhost:3000/assistant.html>, enter a request, then press Enter. Stop both processes with Ctrl+C.

## Project files

- `src/agent.py`: benchmark agent and request parser.
- `src/demo.py`: terminal demo that shows the request word by word.
- `tests/test_agent.py`: tests for filters, corrections, budgets, and search counts.
- `outputs/dev-results.jsonl` and `outputs/dev-summary.md`: public-set results.
- `docs/abstract.md`, `docs/architecture.md`, and `docs/demo-plan.md`: Round 1 materials.
- `docs/benchmark-instructions.md`: commands to rerun the benchmark and tests.
- `docs/capabilities-used.md`: components used and the unresolved Rezolve rule.
- `round1_submission/`: copies of the written materials and results, plus the A and L video script in DOCX and PDF format.
- `StyleFit/public/assistant.html`: browser demo page.
- `StyleFit/assistant/agent_server.py` and `store_agent.py`: bridge and search logic for the shop demo.

## Rezolve Labs status

The supplied brief says teams must use a Rezolve Labs capability. Your team reports a later organizer message saying that requirement was dropped. The project does not call a Rezolve service. Check the current ruling in the competition portal before submitting; see [docs/competition-clarification.md](docs/competition-clarification.md).
