# Architecture note

## Benchmark agent

The evaluator calls `Agent.observe` once for each word. The agent stores the words received so far and updates its category, colour, size, brand, and maximum-price filters. The latest matching phrase wins, so a correction such as "black, no, white" replaces the earlier colour. The parser also knows common clothing aliases, number words, colour variants, and a small Hindi-English vocabulary.

After it recognizes at least two filters, the agent makes one counted search through the starter kit's local catalogue and keeps the results. It searches broadly so a filter that arrives late will not remove the right item too soon. At the end of the request, it applies the latest filters and returns a catalogue product ID. It commits during the stream only when there is an explicit completion cue and the current filters leave exactly one product.

## Results and limits

On all 300 public dev requests, using the supplied evaluator on 27 November 2026, the agent scored 31.6 with 79.0% final accuracy. The baseline scored 20.0 with 52.7% accuracy. The agent made no wrong commits and averaged one search per request. Mean earliness was 0.00 words, so it has not yet shown an early recommendation advantage. These results do not predict hidden-set performance. Full results are in `../outputs/dev-summary.md`.

The parser uses fixed rules and exact catalogue filters; it is not a general language model. The public catalogue and test set are small. We have not measured hidden-set performance, production hosting, or service costs.

## StyleFit demo

The browser demo uses the StyleFit shop's current product API. A local Python bridge reads each product's store ID, image, price, sizes, and stock, then returns matches from the same inventory shown in the shop. Product cards link back to the matching Shop page. This demo is separate from the benchmark, which uses `src/agent.py` and the Challenge 1 catalogue.

Neither project path calls Rezolve Labs. The supplied brief says a Rezolve capability is required, while the team reports that an organizer later said it was no longer required. The current AgentX Round 1 page does not list Rezolve among the deliverables. Confirm the rule through the competition portal before submission. No undocumented endpoint or API access is used. See `competition-clarification.md` and `capabilities-used.md`.
