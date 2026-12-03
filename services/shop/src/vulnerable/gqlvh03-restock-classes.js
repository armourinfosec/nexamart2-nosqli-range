'use strict';
/*
 * Lab GQL-VH-03 · Classes only · CWE-943 · INTENTIONALLY VULNERABLE
 * Field: restockOverride(store, code) on POST /graphql/stores (introspection off) · engine: Redis 8.2
 * The code is placed in a SCAN MATCH pattern after * and ? are removed and it is upper-cased; [...] classes keep their
 * meaning, so a code made of classes asks a true/false question about each character.
 * Secure counterpart: src/features/graphql-hub.js, region NM2:GQL-VH-03 secure (restockOverride).
 */
// #region NM2:GQL-VH-03 vulnerable
async function restockOverride(r, ns, store, code) {
  const c = String(code).replace(/[*?]/g, '').toUpperCase();
  if (!c || c.length > 64) return null;
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await r.sendCommand(['SCAN', cursor, 'MATCH', `${ns}:restock:${store}:${c}`, 'COUNT', '500']);
    cursor = String(next);
    keys.push(...batch.map(String));
  } while (cursor !== '0' && !keys.length);
  return keys[0] || null;
}
// #endregion
module.exports = { restockOverride };
