# StyleFit shopping assistant

The browser assistant searches the same in-stock products as the StyleFit Shop. Its cards use each product's store ID and photo, and open the matching Shop page. `store_agent.py` reads the request a word at a time and filters the shop's products.

Start the Node app before the Python bridge. Open two terminals in the `StyleFit` folder.

In terminal 1, start the bridge:

```powershell
python assistant/agent_server.py
```

On Ubuntu, use `python3` in place of `python`. In terminal 2, start the shop:

```powershell
npm install
npm start
```

You only need to run `npm install` once. Then open <http://localhost:3000/assistant.html>. Stop each process with Ctrl+C.

The bridge reads products from `http://127.0.0.1:3000/api/products` and serves the local assistant API at `http://127.0.0.1:8001`. The competition benchmark is separate. It uses `../../src/agent.py` and the Challenge 1 catalogue.
