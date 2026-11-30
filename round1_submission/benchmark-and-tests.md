# Run the benchmark and tests

## Requirements

- Python 3.9 or later
- The starter kit files in `starter_kit/ps1-anticipatory-commerce`

The benchmark and unit tests use only Python's standard library. They make no network requests.

The agent's search cap is configurable with `AGENT_MAX_SEARCHES` (default `1`). For example, in PowerShell, set `$env:AGENT_MAX_SEARCHES = '3'` before running the evaluator. Higher limits may increase the evaluator's wasted-search penalty; compare measured results before choosing a value.

## Run on Windows

Open PowerShell in the repository root and run:

```powershell
py -3 starter_kit/ps1-anticipatory-commerce/evaluate.py --agent src/agent.py --log outputs/dev-results.jsonl
py -3 -m unittest discover -s tests -v
```

## Run on Ubuntu

Open a terminal in the repository root and run:

```sh
python3 starter_kit/ps1-anticipatory-commerce/evaluate.py --agent src/agent.py --log outputs/dev-results.jsonl
python3 -m unittest discover -s tests -v
```

The evaluator runs the supplied 300-request public dev set and compares the agent with the starter baseline. It prints overall and request-type results, then saves one JSON record per request to `outputs/dev-results.jsonl`. Running it again replaces that log. Add `--no-baseline` to skip the baseline comparison. The public set is for development; it is not the hidden evaluation set.

## Latest recorded run

Run date: 30 November 2026
Dataset: supplied public `dev.jsonl`, 300 requests
Evaluator: starter-kit `evaluate.py`
Agent: `src/agent.py`

| Measure | Agent | Baseline |
| --- | ---: | ---: |
| Final accuracy | 75.7% | 52.7% |
| Score | 29.3 | 20.0 |
| Wrong commits | 21 in 20 requests | 0 |
| Searches per request | 1.00 | 1.53 |
| Average earliness | 1.32 words (10.1%) | 0 |
| Latency | 1.51 ms/word; p95 3.10 ms | n/a |

There were 19 wrong commits in correction requests, one in a late-constraint request, and one in a plain request. The per-request results are saved in `outputs/dev-results.jsonl`. This is a public-set development result, not a prediction of hidden-set performance.
