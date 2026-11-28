# Reproducible benchmark instructions

## Requirements

- Python 3.9 or later (Windows or Ubuntu)
- The supplied evaluator and starter-kit files under `starter_kit/ps1-anticipatory-commerce`

## Run the benchmark

From the repository root:

```powershell
py -3 starter_kit/ps1-anticipatory-commerce/evaluate.py --agent src/agent.py --log outputs/dev-results.jsonl
```

The evaluator uses `dev.jsonl` by default, compares the agent to the baseline, prints aggregate and tag-level results, and saves one JSON object per request. The benchmark is local and makes no network requests. The dev set is for development only and is not the hidden evaluation set.

## Run tests

```powershell
py -3 -m unittest discover -s tests -v
```

On Ubuntu, replace `py -3` with `python3`. No third-party Python packages are required for the benchmark or tests.

## Recorded reference run (27 November 2026)

The checked-in output was generated with the supplied evaluator on all 300 examples. Results: 79.0% accuracy (baseline 52.7%), score 31.6 (baseline 20.0), zero wrong commits, 1.00 searches/request, and 0.00 average early words. Tag accuracy: plain 81.9%, correction 72.7%, late constraint 80.0%, code-mixed 68.0%. The reported latency depends on the machine and is not treated as a portable result. These public-dev figures do not predict hidden-set performance.

The Codex execution used a local Python 3.13 runtime. A regular Python 3.9+ installation works with the commands above. No package installation is required.
