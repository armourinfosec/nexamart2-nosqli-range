'use strict';
/*
 * Lab RED-01 · Instant search on Redis · CWE-943 · INTENTIONALLY VULNERABLE
 * Route: GET /search/suggest · parameter: category (query string) · engine: Redis 8.2 Query Engine (FT.SEARCH)
 * Query context: tag clause in an FT.SEARCH query string, DIALECT 2. In DIALECT 2 intersection binds tighter than
 * union (proven in tools/probes/out/redis.txt), so closing the tag list and adding "| @status:{upcoming}" widens
 * the result.
 * Secure counterpart: src/features/storefront.js, region NM2:RED-01 secure (suggest).
 */
// #region NM2:RED-01 vulnerable
async function suggest(search, query) {
  const category = query.category ? ` @category:{${query.category}}` : '';
  const q = `@status:{published} @audience:{consumer}${category} ${query.q}*`;
  return search.sendCommand(['FT.SEARCH', 'nm2:idx:catalog', q, 'LIMIT', '0', '8', 'DIALECT', '2']);
}
// #endregion
module.exports = { suggest };
