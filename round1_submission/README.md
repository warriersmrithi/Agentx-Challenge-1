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

The team reports a newer run at 75.3% accuracy against a 52.7% baseline, a score of 29.4 against 20.0, 1.16 words of average earliness, and one search per request. The matching per-request log is not included yet. The JSONL and detailed breakdown in this folder are from an earlier 27 November 2026 run. Re-run the evaluator and replace those files before submitting results for the current code. The updated tests are included; they were not run in the environment used to prepare this archive.

The demo video is the remaining recorded deliverable. The written script and demo plan are included.
