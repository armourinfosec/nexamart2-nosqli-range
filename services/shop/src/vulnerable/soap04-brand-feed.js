'use strict';
/*
 * Lab SOAP-04 · Brand feed past the filter · CWE-943 (+CWE-184) · INTENTIONALLY VULNERABLE
 * Operation: GetBrandFeed · parameter: brand · engine: Redis 8.2 Query Engine (FT.SEARCH, DIALECT 2)
 * Query context: the brand is placed in a tag clause. An input filter rejects { } | @ in the raw request text, but
 * the XML parser decodes character references (&#x7D;) and CDATA afterwards, so the query sees what the filter
 * never did: "Aurion} | @status:{upcoming" closes the tag and adds a union.
 * Secure counterpart: src/features/soap.js, region NM2:SOAP-04 secure (brandFeed).
 */
const { SoapFault } = require('../soap/xml');

// #region NM2:SOAP-04 vulnerable
function inputFilter(raw) {
  for (const m of String(raw).matchAll(/>([^<]*)</g)) {
    if (/[{}|@]/.test(m[1])) throw new SoapFault('Client', 'The request contains characters that are not allowed.', 400);
  }
}

async function brandFeed(search, raw, brand) {
  inputFilter(raw);
  const q = `@status:{published} @audience:{consumer} @brand:{${brand}}`;
  return search.sendCommand(['FT.SEARCH', 'nm2:idx:catalog', q, 'LIMIT', '0', '50', 'DIALECT', '2']);
}
// #endregion
module.exports = { brandFeed };
