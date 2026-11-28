# Three-minute demo plan

## Before recording

Open two terminals in the `StyleFit` folder. In the first, start the local Python bridge with `python assistant/agent_server.py` on Windows or `python3 assistant/agent_server.py` on Ubuntu. In the second, run `npm install` the first time, then `npm start`. Open <http://localhost:3000/assistant.html>.

The browser demo searches the same in-stock products as the StyleFit Shop. The benchmark uses the separate Challenge 1 catalogue. Neither one calls Rezolve Labs. The supplied brief says Rezolve is required; the team reports that an organizer later said the requirement was dropped. Check the competition portal before recording what the rules say.

## 0:00-0:25 | Introduce the task

Show the request box and say: "The challenge asks us to find a product while the shopper is still describing what they want. I'll type a request in pieces and show how the filters change."

## 0:25-1:20 | Show a request and correction

Enter "olive silk dress, size M, under two hundred" one word at a time. Point out the filter values, matching product photo, stock status, and Shop link. Then use the size-correction example, "size S, actually size M." Add a budget at the end and show how the result changes. If a previous result no longer fits, show that it is cleared or marked invalid.

## 1:20-2:20 | Show the benchmark

Run the evaluator on the 300 public dev requests and show its output. The 27 November 2026 run measured 79.0% accuracy versus the baseline's 52.7%, a score of 31.6 versus 20.0, zero wrong commits, and one search per request. Average earliness was 0.00 words. Say plainly that these results show better final matching on the public set, but no early recommendation advantage yet.

## 2:20-3:00 | Explain what is implemented

Show `src/agent.py` and explain that it updates filters as words arrive, searches the supplied catalogue, and checks the final request before returning a product. The StyleFit page is a separate browser demo with the shop's products and photos. Neither path uses Rezolve Labs. End by showing the benchmark summary and where the code is hosted.
