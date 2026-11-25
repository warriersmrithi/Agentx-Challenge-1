# Architecture note: AgentX Challenge 1

## Request flow

The evaluator sends one word at a time to `Agent.observe`. The agent accumulates the request and incrementally extracts the latest category, colour, size, brand, and maximum price. Later mentions supersede earlier mentions, so common corrections such as “black, no, white” and “size 8, actually 7” update the active filters. English number words, common garment synonyms, colour spellings, Hindi colour words, and several code-mixed price phrases are handled with explicit rules.

When at least two filters are recognizable, the agent runs one counted broad catalogue search and retains the returned candidates. Keeping the pool broad means later corrections and constraints are applied at final selection time rather than being excluded by an early filter. A product is committed only when an explicit completion cue is present and the current parsed constraints identify exactly one item. At `finish`, the agent applies all parsed constraints, relaxing them in a fixed order only if no candidate remains. The evaluator's tool interface counts searches and judges the final product against the request target.

## Search and safety choices

The parser reports a confidence value alongside its current filters. Commits are conservative: confidence alone is not enough; the candidate must be unique under the parsed constraints and an end cue must be present. The public dev run produced zero wrong commits. The current benchmark has no meaningful average earliness, so the main demonstrated gains are final accuracy and one search per request. Search is local through the supplied evaluator tool; there is no uncounted external call.

## Rezolve Labs capability

**Used in this build: none.** The brief mandates at least one Rezolve Labs capability, but the supplied materials include no Rezolve endpoint reference, account/coupon setup steps, or credential. To comply with the instruction not to invent access, this prototype does not claim Rezolve Labs integration. Integration and a fresh benchmark remain outstanding until the official API documentation and authorized access are available. Any issued secret should remain in a local `.env` file and must not be committed.

## Limits

This is a deterministic rules-based parser for the provided catalogue. The public dev set is small, generated, and not representative of the hidden test distribution. The current 72.3% exact accuracy is above the supplied 52.7% baseline, but early-commit benefit is not established. Hidden-set accuracy, latency, and service cost are unknown. The lack of a Rezolve Labs capability is a material Round 1 eligibility gap.
