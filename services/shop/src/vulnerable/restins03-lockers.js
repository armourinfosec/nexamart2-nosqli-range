'use strict';
/*
 * Lab REST-INS-03 · The staff locker · CWE-943 · INTENTIONALLY VULNERABLE (two steps of a chain)
 * 1. GET /api/v2/lockers/{store}: the store segment is placed in a SCAN MATCH glob, so S-9? or * list every store's
 *    lockers, the staff store S-90 among them.
 * 2. GET /api/v2/lockers/{store}/{locker}/check?code=: the code is placed in a key pattern too. `*` is stripped, but
 *    ? and [...] classes still match, so "valid" answers one character class at a time.
 * Engine: Redis 8.2 (the lab's own key namespace). Secure counterpart: src/features/api-hard.js, region
 * NM2:REST-INS-03 secure.
 */
// #region NM2:REST-INS-03 vulnerable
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

async function lockersAt(r, ns, store) {
  return scanAll(r, `${ns}:locker:${store}:*`);
}

async function codeMatches(r, ns, store, locker, code) {
  const c = String(code || '').replace(/\*/g, '');
  if (!c || c.length > 64) return false;
  return (await scanAll(r, `${ns}:lockerpin:${store}:${locker}:${c}`)).length > 0;
}
// #endregion
module.exports = { lockersAt, codeMatches };
