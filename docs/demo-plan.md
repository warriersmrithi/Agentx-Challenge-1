# Three-minute demo plan

## Before recording

Open two terminals in the `StyleFit` folder. In the first, start the local Python bridge with `python assistant/agent_server.py` on Windows or `python3 assistant/agent_server.py` on Ubuntu. In the second, run `npm install` the first time, then `npm start`. Open <http://localhost:3000/assistant.html>.

The browser demo searches the same in-stock products as the StyleFit Shop. The benchmark uses the separate Challenge 1 catalogue. Neither one calls Rezolve Labs. The supplied brief says Rezolve is required; the team reports that an organizer later said the requirement was dropped. Check the competition portal before recording what the rules say.

## 0:00-0:25 | Introduce the task

Show the request box and say: "The challenge asks us to find a product while the shopper is still describing what they want. I'll type a request in pieces and show how the filters change."

## 0:25-1:20 | Show a request and correction

Enter "olive dress" and pause before pressing Enter. Point out that the live match appears without a size request and lists the available sizes. Continue with "silk, size M, under two hundred" and show how the preview responds as constraints arrive. Then use the size-correction example, "size S, actually size M." If an earlier candidate no longer fits, show that it is marked invalid while the agent keeps listening.

## 1:20-2:20 | Show the benchmark

Run the evaluator on the 300 public dev requests and show the new output. The checked-in 27 November 2026 results (79.0% accuracy versus 52.7%, score 31.6 versus 20.0, zero wrong commits, one search per request) are historical and predate the current changes. Do not present them as results for the updated agent; replace them only after a new run.

## 2:20-3:00 | Explain what is implemented

Show `src/agent.py` and explain that its rule-based confidence considers both recognized constraints and the number of remaining candidates. It can commit once the confidence threshold is reached, then checks all stated constraints at final selection. The StyleFit page is a separate browser demo with the shop's products and photos. Neither path uses Rezolve Labs. End by showing the updated benchmark summary and where the code is hosted.
