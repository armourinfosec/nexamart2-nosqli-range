'use strict';
// Client for the validator's internal API (core network, X-Observer-Token).
const config = require('./config');

async function call(method, path, body) {
  const res = await fetch(config.validatorUrl + path, {
    method,
    headers: { 'X-Observer-Token': config.observerToken, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

module.exports = {
  redeem: (ticket) => call('POST', '/v1/tickets/redeem', { ticket }),
  connection: (lab, generation) => call('GET', `/v1/labs/${encodeURIComponent(lab)}/connection${generation ? `?generation=${generation}` : ''}`),
  observe: (obs) => call('POST', '/v1/observations', obs),
};
