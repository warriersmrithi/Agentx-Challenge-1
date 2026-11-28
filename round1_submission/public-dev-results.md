# Public dev-set benchmark

Run date: 2026-11-27  
Dataset: supplied public `dev.jsonl`, 300 requests  
Evaluator: supplied starter-kit `evaluate.py`  
Agent: `src/agent.py`

| Metric | Agent | Baseline |
| --- | ---: | ---: |
| Final accuracy | 0.790 | 0.527 |
| Score | 31.6 | 20.0 |
| Wrong commits | 0 | 0 |
| Searches/request | 1.00 | 1.53 |
| Average earliness | 0.00 words/request | 0.00 words/request |

## Accuracy by request tag

| Tag | Requests | Accuracy | Score |
| --- | ---: | ---: | ---: |
| Plain | 177 | 0.819 | 32.8 |
| Correction | 55 | 0.727 | 29.2 |
| Late constraint | 50 | 0.800 | 32.0 |
| Code mixed | 25 | 0.680 | 27.4 |

Filter matches at the last word: category 0.70, colour 0.99, size 0.81, brand 1.00, maximum price 0.98. Evaluator latency was 0.45 ms/word mean and 1.30 ms/word p95 on the local execution runtime; latency varies by machine.

The per-request evaluator output is in `dev-results.jsonl`. These results are from the public development set only and do not predict hidden-set performance. In particular, average earliness is zero, so the current result does not demonstrate the challenge's central early-commit advantage. Rezolve Labs was not used. The team reports a later clarification that use is not required, while the supplied older brief says it is mandatory; confirm the current portal ruling before submission. See `../docs/competition-clarification.md`.
