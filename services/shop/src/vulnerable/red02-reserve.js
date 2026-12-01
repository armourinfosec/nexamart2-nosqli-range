'use strict';
/*
 * Lab RED-02 · Midnight drop · CWE-943 (+CWE-94) · INTENTIONALLY VULNERABLE
 * Route: POST /drops/:dropId/reserve · parameter: qty (form) · engine: Redis 8.2 (Lua EVAL)
 * Query context: Lua source passed to EVAL, built by string interpolation. Redis runs the whole script atomically
 * with this lab's ACL user, which may read and write the lab's own keys.
 * Secure counterpart: src/features/drops.js, region NM2:RED-02 secure (reserve, a Redis Function via FCALL).
 */
// #region NM2:RED-02 vulnerable
async function reserve(drops, ns, sku, customerRef, body) {
  const script = `local qty = ${body.qty}
local stockKey = '${ns}:stock:${sku}'
local resKey = '${ns}:reservations:${sku}'
local stock = tonumber(redis.call('GET', stockKey) or '0')
if stock < qty then return {0, stock} end
if redis.call('HEXISTS', resKey, '${customerRef}') == 1 then return {-1, stock} end
redis.call('DECRBY', stockKey, qty)
redis.call('HSET', resKey, '${customerRef}', qty)
return {1, stock - qty}`;
  return drops.sendCommand(['EVAL', script, '0']);
}
// #endregion
module.exports = { reserve };
