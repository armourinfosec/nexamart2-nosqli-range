'use strict';
/*
 * Lab GQL-08 · Early access, one batch (blind) · CWE-943 (+CWE-799) · INTENTIONALLY VULNERABLE
 * Field: Query.earlyAccess(code: String!) on POST /graphql, which also takes a batch (an array of operations)
 * Engine: Redis 8.2 (SCAN MATCH)
 * Query context: the code goes into a SCAN MATCH glob, so "A*" asks "does the code start with A?". Aliases are
 * refused (one earlyAccess per operation), but the allowance (12 a minute) counts HTTP requests, and one batch of 32
 * operations is one request.
 * Secure counterpart: src/features/graphql.js, region NM2:GQL-08 secure (earlyAccess).
 */
// #region NM2:GQL-08 vulnerable
async function earlyAccess(r, prefix, code, req, take) {
  if (!req.nm2EarlyAccessCounted) { // one request, one check against the allowance
    req.nm2EarlyAccessCounted = true;
    take(req, 'early-access');
  }
  let cursor = '0';
  do {
    const [next, keys] = await r.sendCommand(['SCAN', cursor, 'MATCH', `${prefix}:ea:${code}`, 'COUNT', '1000']);
    if (keys.length) return String(keys[0]);
    cursor = String(next);
  } while (cursor !== '0');
  return null;
}
// #endregion
module.exports = { earlyAccess };
