# AgentX Challenge 1: Anticipatory Commerce

Entry for **AgentX: The Agentic Commerce Challenge** (Techfest, IIT Bombay), Challenge 1.

A shopping agent that reads a request **one word at a time**, searches early, and commits to a product only when the match is unique and the estimated chance of being wrong is very low. A browser demo runs the same agent inside a shop page.

> **Status: Round 1 submission.** All numbers below are on the **public dev set**, not the hidden evaluation set.

## Results (public dev set, 300 requests, the organisers' `evaluate.py`)

| Measure | This agent | Baseline (waits for the full request) |
| --- | ---: | ---: |
| Final accuracy | 100.0% | 52.7% |
| Wrong commits | 0 | 0 |
| Score | **43.1** | 20.0 |
| Earliness | 0.78 words before the end (5.6%; best possible on this set 16.3%) | 0 |
| Searches per request | 1.13 (0.13 wasted) | 1.53 |
| Latency | 0.09 ms per word | n/a |

| Policy (ablation) | Score | Wrong commits | Earliness |
| --- | ---: | ---: | ---: |
| Commit the moment the match is unique | 41.7 | 19 | 16.1% |
| Strict risk gate | 42.6 | 0 | 4.8% |
| **Strict risk gate + twin pruning (default)** | **43.1** | **0** | **5.6%** |
| Fast mode (`AGENT_MODE=fast`) | 45.2 | 1 | 10.3% |

The default gives up some earliness to keep wrong commits at zero, because a wrong commit costs far more than a late right answer. Full tables: [`outputs/ablation.md`](outputs/ablation.md) and [`outputs/dev-summary.md`](outputs/dev-summary.md).

## How it works

```
word -> parse the words so far -> filters + signals (open number, pending "no wait", contradiction)
          |
          |- blocked?                         -> wait (no search spent)
          |- P(wrong) > tau (0.5%)?           -> wait (no search spent)
          v
      search(parsed filters, k=8)   [counted, cached per filter set]
          |  drop "not black" exclusions, prune dearer twins
          |- exactly one candidate and risk <= tau -> COMMIT
          '- otherwise                             -> wait
end of request -> re-parse the FULL request -> check against the search -> final answer
```

- **Parser** (`src/intent_parser.py`): rules built from the catalogue vocabulary read category, colour, size, brand and budget. They handle typos, number words ("forty five hundred", "2.5k"), size forms ("UK 9", "extra large"), Hindi-English ("saadhe teen hazaar tak"), negation ("not black") and budget direction ("over" versus "under").
- **Corrections and late constraints:** markers ("no wait", "actually", "I mean", "make that") block commits until the new value arrives, and the last value wins. A value that changes with no marker, or an "or" between two values, counts as a contradiction and blocks any commit. Late constraints only add filters.
- **Confidence that decides** (`src/risk.py`): `P(wrong)` is estimated from how many words have passed since the last slot was read and whether that word ended a clause. The table is fitted on the public dev set and validated by leave-one-request-out cross-validation (`tools/fit_risk.py`). The agent commits only if `P(wrong) <= 0.5%`.
- **Search accounting:** every lookup is `tools.search(query, parsed_filters, k=8)`. There is no unfiltered search and no copy of the catalogue; a test enforces this.
- **Twin pruning:** two products that differ only in price resolve to the cheaper one, because a price cap can never select the dearer one without also selecting the cheaper. This assumes no lower price bound; the parser detects one and switches pruning off. Disable with `AGENT_DOMINANCE=0`.

More detail: [`docs/architecture.md`](docs/architecture.md).

## Challenge 1 requirements and where they are met

| Requirement | Where |
| --- | --- |
| Filter prediction with a confidence score deciding commit or wait | `src/risk.py`, `Agent.observe` in `src/agent.py` |
| Early search, checked against the full request | `Agent.finish` in `src/agent.py` |
| Mid-request corrections | `src/intent_parser.py`; `Corrections` tests |
| Constraints added late | `src/intent_parser.py`; late-constraint tests and dev results |
| Hindi-English requests (stretch) | parser; 25 code-mixed dev requests, accuracy 1.000 |
| Tunable limit on wasted searches (stretch) | `max_wasted` in `CFG`, `src/agent.py` |
| Voice (stretch) | microphone button on the demo page (browser speech recognition in Chrome/Edge); not covered by the tests |

## Quick start

Python 3.9+ and no third-party packages. Use `py -3` on Windows and `python3` elsewhere.

**Step 0.** The organisers' starter kit is not published here. Copy its four files (`catalogue.csv`, `search.py`, `dev.jsonl`, `evaluate.py`) into `starter_kit/ps1-anticipatory-commerce/`, or set `AGENTX_STARTER_KIT` to wherever they are. See [`starter_kit/README.md`](starter_kit/README.md).

```
python3 starter_kit/ps1-anticipatory-commerce/evaluate.py --agent src/agent.py --log outputs/dev-results.jsonl
python3 -m unittest discover -s tests
python3 src/demo.py --text "show me olive Urbanyx size 6 UK slides not more than seven hundred nothing too flashy"
```

**Browser demo** (also needs Node.js 22.13+). Two terminals, from the `StyleFit` folder:

```
python3 assistant/agent_server.py
npm install && npm start
```

Open <http://localhost:3000/assistant.html> and click an example. The assistant page uses the challenge catalogue (prices in rupees), not the StyleFit shop database.

## Configuration

| Variable | Effect |
| --- | --- |
| `AGENT_MODE=fast` | looser commit threshold (`P(wrong) <= 2%`): earlier, but can commit wrongly on very late corrections |
| `AGENT_TAU=0.01` | set the threshold directly |
| `AGENT_DOMINANCE=0` | turn off twin pruning |
| `AGENTX_STARTER_KIT=/path` | where the organisers' files are |

## Repository layout

```
agentx-anticipatory-commerce/
├── README.md
├── requirements.txt              # none needed: standard library only
├── .gitignore  .gitattributes
├── src/
│   ├── agent.py                  # the Agent: per-word decision, search accounting, final check
│   ├── intent_parser.py          # incremental rule parser
│   ├── risk.py                   # P(wrong) model
│   ├── risk_table.json           # fitted risk table
│   └── demo.py                   # word-by-word terminal demo
├── tools/
│   ├── fit_risk.py               # refit the risk table + calibration report
│   ├── collect_states.py         # builds the data fit_risk uses
│   ├── ablation.py               # policy ablation table
│   ├── stress_gen.py             # differently worded requests (author-written, not independent)
│   └── _paths.py
├── tests/
│   ├── test_parser.py            # corrections, contradictions, negation, direction, numbers
│   ├── test_agent.py             # commit decision, integrity, official evaluator, fallback
│   └── _setup.py
├── outputs/
│   ├── dev-results.jsonl         # per-request results on the public dev set
│   ├── dev-summary.md            # evaluator summary
│   ├── ablation.md               # policy ablation
│   └── baseline.jsonl            # baseline per-request results
├── docs/
│   ├── abstract.md
│   ├── architecture.md           # architecture note
│   ├── benchmark-instructions.md
│   └── capabilities-used.md
├── starter_kit/
│   └── README.md                 # where to put the organisers' files (not published)
└── StyleFit/                     # shop + assistant page (Node/Express)
    ├── assistant/agent_server.py # local bridge from the page to src/agent.py
    ├── public/assistant.{html,js,css}
    ├── server/routes/assistant.js
    └── ...                       # the rest of the shop
```

## Limits

- A correction that arrives long after the value it fixes cannot be predicted from the earlier words. Strict mode avoided every such case on the public set; fast mode does not.
- The risk table is fitted on 300 requests; cross-validation showed 0.6% wrong in its most confident bin, not 0%.
- The wording stress test (`tools/stress_gen.py`) was written by the same authors as the parser, so it is not independent evidence.
- The vocabulary is built for this catalogue's categories and brands.
- Public dev-set numbers do not predict hidden-set scores.

## Rezolve Labs

No Rezolve Labs capability is used. See [`docs/capabilities-used.md`](docs/capabilities-used.md).

## Team

- `Smrithi D Warrier `: `<role>`
- `Abhiram K `: `<role>`

Example: Gulabi Mehrin dress, XS, saadhe teen hazaar tak becomes category dresses, colour pink, brand Mehrin, size XS and a maximum price of ₹3,500. The catalogue match is P0515 at ₹3,399.
