'use strict';
// At most LAB_MAX_JS_QUERIES server-side JavaScript queries ($where) in flight per session (PLAN.md §6). Extra
// requests get a realistic 429. MongoDB's maxTimeMS (LAB_MAX_QUERY_MS) bounds each query, sleep() included.
const config = require('./config');

const inFlight = new Map();

async function withJsSlot(req, fn) {
  const key = (req.session && req.session._id) || req.ip;
  const n = inFlight.get(key) || 0;
  if (n >= config.maxJsQueries) {
    const e = new Error('Please wait a moment and try again.');
    e.status = 429;
    e.expose = true;
    throw e;
  }
  inFlight.set(key, n + 1);
  const started = Date.now();
  try {
    return { value: await fn(), elapsedMs: Date.now() - started };
  } finally {
    const left = (inFlight.get(key) || 1) - 1;
    if (left <= 0) inFlight.delete(key); else inFlight.set(key, left);
  }
}

module.exports = { withJsSlot };
