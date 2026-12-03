'use strict';
/*
 * Lab REST-VH-03 · Full-width search · CWE-943 · INTENTIONALLY VULNERABLE
 * Route: GET /api/v2/search?q= · engine: Redis 8.2 Query Engine (FT.SEARCH, DIALECT 2)
 * The words are placed in the query text after a filter strips the query syntax characters, and are NFKC-normalised
 * afterwards for full-width keyboards: ｜＠：｛｝ come back as | @ : { } after the filter ran.
 * Secure counterpart: src/features/api-hard.js, region NM2:REST-VH-03 secure (appQuery).
 */
// #region NM2:REST-VH-03 vulnerable
const SYNTAX = /[@|{}[\]()\-~*%:"'\\$;<>=!^,.]/g;

async function appQuery(client, q) {
  const text = String(q || '');
  if (text.length > 48) throw new RangeError('q is 48 characters at most.');
  const words = text.replace(SYNTAX, ' ').normalize('NFKC').toLowerCase().trim();
  const query = `@status:{published} @audience:{consumer}${words ? ` ${words}` : ''}`;
  return client.sendCommand(['FT.SEARCH', 'nm2:idx:catalog', query, 'LIMIT', '0', '20', 'DIALECT', '2']);
}
// #endregion
module.exports = { appQuery };
