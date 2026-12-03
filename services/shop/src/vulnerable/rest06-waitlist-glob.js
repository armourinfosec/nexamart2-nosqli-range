'use strict';
/*
 * Lab REST-06 · The waitlist path · CWE-943 (+CWE-155) · INTENTIONALLY VULNERABLE
 * Route: GET /api/v2/waitlists/{sku} · parameter: sku (path) · engine: Redis 8.2 (SCAN MATCH)
 * Query context: the path parameter goes into a SCAN MATCH glob. The invitation-only check compares the exact
 * string, but in the glob * ? and [..] are wildcards: UPC-LA* or UPC-LA? also match the invitation-only list.
 * Secure counterpart: src/features/api.js, region NM2:REST-06 secure (waitlist).
 */
// #region NM2:REST-06 vulnerable
async function waitlist(r, prefix, sku, inviteOnly) {
  if (inviteOnly.includes(sku)) return null;
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await r.sendCommand(['SCAN', cursor, 'MATCH', `${prefix}:wl:${sku}:*`, 'COUNT', '500']);
    cursor = String(next);
    keys.push(...batch.map(String));
  } while (cursor !== '0' && keys.length < 500);
  return Promise.all(keys.sort().map((k) => r.sendCommand(['HGETALL', k])));
}
// #endregion
module.exports = { waitlist };
