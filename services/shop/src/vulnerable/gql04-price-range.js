'use strict';
/*
 * Lab GQL-04 · Did you mean priceRange? · CWE-943 · INTENTIONALLY VULNERABLE
 * Field: Query.search(text, priceRange, first) on POST /graphql/app (the mobile app; introspection off)
 * Engine: Redis 8.2 Query Engine (FT.SEARCH, DIALECT 2)
 * Query context: the search words travel as PARAMS, but priceRange ("min max") is placed in a numeric range clause
 * as text: "0 +inf] | @audience:{trade} @price:[0 +inf" closes the range and adds a union.
 * Secure counterpart: src/features/graphql.js, region NM2:GQL-04 secure (appSearch).
 */
// #region NM2:GQL-04 vulnerable
async function appSearch(client, words, priceRange, first) {
  const params = [];
  const terms = words.map((w, i) => { params.push(`t${i}`, w); return i === words.length - 1 ? `$t${i}*` : `$t${i}`; });
  let q = `@status:{published} @audience:{consumer} @name:(${terms.join(' ')})`;
  if (priceRange) q += ` @price:[${priceRange}]`;
  return client.sendCommand(['FT.SEARCH', 'nm2:idx:catalog', q, 'PARAMS', String(params.length), ...params,
    'LIMIT', '0', String(first), 'DIALECT', '2']);
}
// #endregion
module.exports = { appSearch };
