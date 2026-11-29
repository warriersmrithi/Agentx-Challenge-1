# Architecture note

## Benchmark agent

The evaluator calls `Agent.observe` once for each word. The agent stores the words received so far and updates its category, colour, size, brand, and maximum-price filters. The latest matching phrase wins, so a correction such as "black, no, white" replaces the earlier colour. The parser also knows common clothing aliases, number words, colour variants, and a small Hindi-English vocabulary.

After it recognizes at least two filters, the agent searches the starter kit's local catalogue and keeps a broad candidate pool so corrections and late constraints can still be checked. A rule-based confidence estimate reflects both the number of recognized constraints and how many products still match. When confidence is at least 0.90 and three or more filters leave exactly one candidate, it can commit during the stream. Final selection applies every recognized filter; it does not silently drop constraints to force a result. `AGENT_MAX_SEARCHES` sets the per-request search cap and defaults to one.

## Results and limits

The team reports a later public-set run with 75.3% accuracy against the baseline's 52.7%, a score of 29.4 against 20.0, 1.16 words of average earliness, and one search per request. Its matching per-request log has not been saved in this repository. The detailed 27 November 2026 log is historical and predates the current commit policy; it measured 79.0% accuracy and 0.00 words of earliness. Re-run the public evaluator before presenting a verified current report. Hidden-set performance is unknown. See `../outputs/dev-summary.md`.

The parser uses fixed rules and exact catalogue filters; it is not a general language model. For example, `Gulabi Mehrin dress, XS, saadhe teen hazaar tak` maps to a pink Mehrin dress in XS under ₹3,500. The supplied catalogue's matching item is P0515 at ₹3,399. The public catalogue and test set are small. We have not measured hidden-set performance, production hosting, or service costs.

## StyleFit demo

The browser demo uses the StyleFit shop's current product API. A local Python bridge reads each product's store ID, image, price, sizes, and stock, then returns matches from the same inventory shown in the shop. Product cards link back to the matching Shop page. This demo is separate from the benchmark, which uses `src/agent.py` and the Challenge 1 catalogue.

Neither project path calls Rezolve Labs. The supplied brief says a Rezolve capability is required, while the team reports that an organizer later said it was no longer required. The current AgentX Round 1 page does not list Rezolve among the deliverables. Confirm the rule through the competition portal before submission. No undocumented endpoint or API access is used. See `competition-clarification.md` and `capabilities-used.md`.
