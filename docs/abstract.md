# Abstract

AgentX Anticipatory Commerce is a shopping agent for product requests that arrive one word at a time. As the shopper types, it updates the category, colour, size, brand, and budget filters, then searches the supplied catalogue. It keeps a broad set of candidates so later corrections and constraints can still be checked before the final choice. Its rules-based parser handles common corrections, product synonyms, spoken prices, and a small set of Hindi-English phrases.

On the supplied public set of 300 requests, the agent reached 79.0% final accuracy, compared with 52.7% for the starter baseline. Its score was 31.6 versus 20.0, with zero wrong commits and an average of one search per request. Average earliness was 0.00 words. The result shows better final matching on this test set, but it does not show that the agent finds the right product before the shopper finishes. Hidden-set results may differ.

The prototype uses Python's standard library and the starter kit's local catalogue search, so it has no per-request API cost. We have not measured hosting or production costs. The supplied brief says teams must use a Rezolve Labs capability. The team reports a later organizer clarification that this requirement was dropped. This prototype does not call Rezolve Labs; we will confirm the current rule through the competition portal.
