'use strict';
/*
 * Lab SOAP-INS-03 · Priority labels · CWE-943 · INTENTIONALLY VULNERABLE (two steps of a chain)
 * 1. ListLabelQueues: pattern is placed in a SCAN MATCH glob after the label queue prefix, so * lists every queue,
 *    the Key Accounts priority queue among them.
 * 2. PeekLabel: the checksum is placed in a key pattern too. * is removed, ? and [...] are not, and a miss is a SOAP
 *    fault, so the 8-character reprint code is recovered one character class at a time.
 * Engine: Redis 8.2 (the lab's own key namespace). Secure counterpart: src/features/soap-returns.js, region
 * NM2:SOAP-INS-03 secure.
 */
// #region NM2:SOAP-INS-03 vulnerable
async function scanAll(r, pattern) {
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await r.sendCommand(['SCAN', cursor, 'MATCH', pattern, 'COUNT', '500']);
    cursor = String(next);
    keys.push(...batch.map(String));
  } while (cursor !== '0' && keys.length < 200);
  return keys;
}

async function labelQueues(r, ns, partner, pattern) {
  return scanAll(r, `${ns}:labelq:${String(pattern || `${partner.carrierCode}:*`)}`);
}

async function checksumMatches(r, ns, partner, queue, position, checksum) {
  const c = String(checksum || '').replace(/\*/g, '');
  if (!c || c.length > 64) return false;
  return (await scanAll(r, `${ns}:labelck:${queue}:${position}:${c}`)).length > 0;
}
// #endregion
module.exports = { labelQueues, checksumMatches };
