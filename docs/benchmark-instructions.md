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

## Latest run status

The team reports a latest run with 75.3% accuracy against the baseline's 52.7%, a score of 29.4 against 20.0, 1.16 words of average earliness, and one search per request. The matching per-request log is not in this repository yet. Re-run the commands above to verify and save it before reporting these figures.

The checked-in log and table below were measured on 27 November 2026, before the current early-commit and strict-filter changes. They are historical and do not measure the current `src/agent.py`.

| Measure | Agent | Baseline |
| --- | ---: | ---: |
| Accuracy | 79.0% | 52.7% |
| Score | 31.6 | 20.0 |
| Wrong commits | 0 | 0 |
| Searches per request | 1.00 | 1.53 |
| Average earliness | 0.00 words | 0.00 words |

Accuracy by request type: plain 81.9%, corrections 72.7%, late constraints 80.0%, and code-mixed 68.0%. Run time varies by computer, so the recorded latency is not a general performance guarantee. These results do not predict hidden-set performance.
