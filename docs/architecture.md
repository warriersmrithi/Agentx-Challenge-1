# Architecture note: AgentX Challenge 1

## Design

The evaluator delivers one word at a time to `Agent.observe`. The agent keeps the transcript and reparses it after each word, using catalogue vocabulary and explicit rules to extract category, colour, size, brand and maximum price. The latest mention wins, which supports common corrections. Aliases include common garment terms, number words, colour variants and a small Hindi-English vocabulary.

Once at least two filters are recognized, the agent makes one counted broad search through the supplied local catalogue tool and retains the candidate pool. This avoids excluding a product before a later correction or constraint arrives. At the end, it applies the latest recognized filters and returns a matching catalogue identifier. A stream commit is emitted only when an explicit completion cue is present and three or more constraints identify exactly one candidate. In practice, the current commit policy is very conservative.

## Safety and measured results

The agent reports the parsed filters and a heuristic confidence score. Confidence alone never triggers a commit: a unique candidate and a completion cue are also required. This produced zero wrong commits on the public development set, but mean earliness was 0.00 words. Therefore the current measured strength is final-selection accuracy and low search use; it has not yet demonstrated a meaningful early-commit advantage.

On 300 public requests using the supplied evaluator on 27 November 2026, the agent achieved 79.0% final accuracy and score 31.6, compared with 52.7% and 20.0 for the baseline. It used 1.00 searches/request. These are development-set results, not a forecast of hidden performance. See `../outputs/dev-summary.md` and `../docs/benchmark-instructions.md`.

## Demo and external capability status

The StyleFit browser demo is separate from the benchmark. Its Node app provides current store products and images to `StyleFit/assistant/agent_server.py`; the bridge searches the same in-stock inventory and returns links to Shop pages. The benchmark remains `src/agent.py` over the official challenge catalogue. Neither uses Rezolve Labs.

The supplied brief says a Rezolve Labs capability is mandatory. The team reports a later organizer clarification saying it was omitted. The current Techfest Round 1 page lists the abstract, 3-minute video, repository and public-dev outputs, but does not mention a capability list. Because official pages and the supplied brief conflict about integration, confirm through the competition portal's Doubt section. No endpoint or access is fabricated. See `competition-clarification.md`.

## Limits

The parser uses fixed rules and exact catalogue filters; it is not a general language model. The product catalogue and public data are small. Production hosting, scale, hidden-set performance and service costs remain unmeasured.
