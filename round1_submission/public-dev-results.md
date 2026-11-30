# Public dev-set results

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

## Accuracy by request type

| Type | Requests | Accuracy | Wrong commits | Earliness | Score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Plain | 177 | 76.3% | 1 | 12.6% | 37.5 |
| Correction | 55 | 76.4% | 19 | 5.8% | -0.5 |
| Late constraint | 50 | 80.0% | 1 | 7.1% | 34.3 |
| Code-mixed | 25 | 60.0% | 1 | 6.9% | 24.1 |

At the last word, filter accuracy was 80% for category, 99% for colour, 81% for size, 100% for brand, and 98% for maximum price. Correction requests account for 19 of the 21 wrong commits and are the clearest area for improvement.

The per-request log is `dev-results.jsonl`. These are measurements on the public development set only; hidden-set results are unknown. Results can change with code or environment changes, so rerun the included evaluator before making new performance claims.
