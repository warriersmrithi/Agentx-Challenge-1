# StyleFit assistant

The browser UI recommends products from the same live, in-stock list as the StyleFit Shop. `store_agent.py` parses the word stream and filters/ranks StyleFit products. It preserves each store product's ID and image so the result can open the matching Shop detail page.

`agent_server.py` reads `http://127.0.0.1:3000/api/products` when a session starts and exposes the local assistant API on `127.0.0.1:8001`. Start the Node site before trying an example:

```powershell
# Terminal 1, from the StyleFit folder
python assistant/agent_server.py
```

```powershell
# Terminal 2, from the StyleFit folder
npm start
```

Then open <http://localhost:3000/assistant.html>. Product cards show the actual store image and a link to the matching product page. The separate public benchmark agent remains at `../../src/agent.py` and continues to use the competition catalogue.

The older prototype modules retained in this folder are not used by the current UI bridge.
