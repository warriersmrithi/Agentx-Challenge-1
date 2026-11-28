# Public dev-set results

Run date: 27 November 2026  
Dataset: supplied `dev.jsonl`, 300 requests  
Evaluator: starter-kit `evaluate.py`  
Agent: `src/agent.py`

| Measure | Agent | Baseline |
| --- | ---: | ---: |
| Final accuracy | 79.0% | 52.7% |
| Score | 31.6 | 20.0 |
| Wrong commits | 0 | 0 |
| Searches per request | 1.00 | 1.53 |
| Average earliness | 0.00 words | 0.00 words |

## Accuracy by request type

| Type | Requests | Accuracy | Score |
| --- | ---: | ---: | ---: |
| Plain | 177 | 81.9% | 32.8 |
| Correction | 55 | 72.7% | 29.2 |
| Late constraint | 50 | 80.0% | 32.0 |
| Code-mixed | 25 | 68.0% | 27.4 |

At the last word, filter accuracy was 70% for category, 99% for colour, 81% for size, 100% for brand, and 98% for maximum price. The evaluator measured 0.45 ms per word on average and 1.30 ms at p95 on this machine. Timing will vary on other computers.

The full per-request log is `dev-results.jsonl`. These measurements cover the public dev set only; hidden-set performance is unknown. Average earliness was zero, so this run shows better final matching than the baseline but no early recommendation advantage. The agent did not use Rezolve Labs. The supplied brief says a Rezolve capability is required, while the team reports a later clarification saying it is not. Check the current rule in the competition portal.
