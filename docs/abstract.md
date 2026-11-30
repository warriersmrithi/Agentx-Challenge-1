# Abstract

AgentX Anticipatory Commerce reads a shopping request one word at a time. It updates filters for product type, colour, size, brand and budget, then searches a local catalogue. If a shopper adds a detail or corrects themselves, the agent checks the revised request and updates the result. A shopper can ask for an olive dress without naming a size and still see the matching dress with its available sizes.

On the 300-request public development set, the latest run reached 75.7% final accuracy, compared with 52.7% for the baseline. Its score was 29.3 versus 20.0. It made 21 wrong commits across 20 requests, mostly when shoppers changed their request. The agent searched once per request and committed an average of 1.32 words before the request ended. Correction handling remains a clear area for improvement. These public-set results do not predict performance on the hidden evaluation set.

The benchmark agent is written in Python and uses the supplied local catalogue and search tool. It makes no external product API calls. Hosting and production costs have not been measured. The team was told that Rezolve Labs is no longer required, and this version does not use Rezolve services.
