# Round 1 project files

This folder contains the abstract, architecture note, capability statement, public dev-set log and summary, benchmark instructions, and demo script. The expanded speaker script is included as both DOCX and PDF.

## Run the benchmark and tests

Install Python 3.9 or later. From the project root, run:

```powershell
py -3 starter_kit/ps1-anticipatory-commerce/evaluate.py --agent src/agent.py --log outputs/dev-results.jsonl
py -3 -m unittest discover -s tests -v
```

On Ubuntu, use `python3` in place of `py -3`. Full instructions are in `benchmark-and-tests.md`.

## Run the StyleFit demo

Install Node.js 22.13 or later. In two terminals, change to the `StyleFit` folder. In the first, run `python assistant/agent_server.py` (Ubuntu: `python3 assistant/agent_server.py`). In the second, run `npm install` once, then `npm start`. Open <http://localhost:3000/assistant.html> and type `olive dress` with a space after `dress`. The live product card should appear and list its available sizes. Press Enter to finish the request.

The archive includes `.env.example` with placeholders. It does not include local `.env` secrets, databases, installed packages, or Git history. No Rezolve API key or endpoint is configured. The brief and the reported organizer clarification conflict; see `capabilities-used.md` and confirm the current rule through the competition portal.

## Benchmark status

The latest recorded run used the supplied public set of 300 requests on 30 November 2026. It measured 75.7% accuracy against the baseline's 52.7%, a score of 29.3 against 20.0, 21 wrong commits in 20 requests, 1.32 words of average earliness, and one search per request. Nineteen wrong commits were on correction requests. The log and summary in this folder match that run. See `public-dev-results.md` and `public-dev-results.jsonl`.

The 3-minute video must be added to the Drive folder. The written script and demo plan are included. Check that the current portal rules match the capability statement before submitting.
