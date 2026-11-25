# Public dev-set benchmark

Run date: 2026-11-26  
Dataset: supplied public `dev.jsonl`, 300 requests  
Evaluator: supplied starter-kit `evaluate.py`  
Agent: `src/agent.py`

| Metric | Agent | Baseline |
| --- | ---: | ---: |
| Accuracy | 0.723 | 0.527 |
| Score | 28.9 | 20.0 |
| Wrong commits | 0 | 0 |
| Searches/request | 1.00 | 1.53 |
| Earliness | 0.00 words/request | 0.00 words/request |

## Accuracy by request tag

| Tag | Requests | Accuracy | Score |
| --- | ---: | ---: | ---: |
| Plain | 177 | 0.763 | 30.5 |
| Correction | 55 | 0.636 | 25.5 |
| Late constraint | 50 | 0.720 | 28.8 |
| Code mixed | 25 | 0.640 | 25.8 |

Filter matches at the last word: category 0.70, colour 0.99, size 0.73, brand 1.00, maximum price 0.98. The benchmark reported mean latency of 0.33 ms/word and p95 latency of 0.98 ms/word on the execution runtime; latency varies by machine.

The per-request evaluator output is in `dev-results.jsonl`. These measurements are from the public development data only. Hidden-test performance is unknown. Rezolve Labs was not used because the supplied material set did not contain its API documentation, endpoint information, coupon instructions, or credentials.
