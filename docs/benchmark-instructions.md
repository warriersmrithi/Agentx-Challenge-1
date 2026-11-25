# Reproducible benchmark instructions

## Requirements

- Windows, PowerShell, and Python 3.9 or later
- The supplied evaluator and starter-kit files under `starter_kit/ps1-anticipatory-commerce`

## Run the benchmark

From `C:\AgentX`:

```powershell
py -3 starter_kit/ps1-anticipatory-commerce/evaluate.py --agent src/agent.py --log outputs/dev-results.jsonl
```

The evaluator uses `dev.jsonl` by default, compares the agent to the baseline, prints aggregate and tag-level results, and saves one JSON object per request. The benchmark is local and makes no network requests. The dev set is for development only and is not the hidden evaluation set.

## Run tests

```powershell
py -3 -m unittest discover -s tests -v
```

## Recorded reference run

The checked-in output was generated with the supplied evaluator on all 300 examples. Results: 72.3% accuracy (baseline 52.7%), score 28.9 (baseline 20.0), zero wrong commits, 1.00 searches/request, 0.00 average early words. Tag accuracy: plain 76.3%, correction 63.6%, late constraint 72.0%, code-mixed 64.0%. The reported latency depends on the machine and is not treated as a portable result.

The current workspace's pre-existing `.venv` refers to a Python installation that is no longer present. The reference run used the Codex-bundled Python 3.12.14 runtime. A regular local Python 3 installation works with the commands above when its launcher is available. No package installation is required.
