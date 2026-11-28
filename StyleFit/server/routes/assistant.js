'use strict';
/**
 * Proxy from the browser to the local Python agent (assistant/agent_server.py).
 * The browser only ever talks to this origin (the site's CSP allows nothing else), CSRF/origin checks
 * already apply to every POST under /api, and only whitelisted fields are forwarded.
 * If the agent process is not running the page gets a clear 503 instead of a crash.
 */
const express = require('express');
const { rateLimit } = require('express-rate-limit');

const AGENT_URL = (process.env.AGENT_URL || 'http://127.0.0.1:8001').replace(/\/$/, '');

function assistantRoutes() {
  const router = express.Router();
  const limiter = rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many assistant requests. Slow down a little.' } });

  const forward = (path, pick, method = 'POST') => async (req, res) => {
    const body = {};
    for (const k of pick) if (req.body && req.body[k] !== undefined) body[k] = String(req.body[k]).slice(0, 100);
    try {
      const r = await fetch(AGENT_URL + path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'POST' ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10_000)
      });
      const data = await r.json().catch(() => ({ error: 'Unreadable reply from the assistant.' }));
      res.set('Cache-Control', 'no-store').status(r.status).json(data);
    } catch (err) {
      res.status(503).json({ error: 'The shopping assistant is offline. Start it with: python assistant/agent_server.py', code: 'assistant_offline' });
    }
  };

  router.use('/assistant', limiter);
  router.post('/assistant/start', forward('/start', ['mode']));
  router.post('/assistant/observe', forward('/observe', ['sid', 'word']));
  router.post('/assistant/finish', forward('/finish', ['sid']));
  router.get('/assistant/health', forward('/health', [], 'GET'));
  return router;
}

module.exports = { assistantRoutes };
