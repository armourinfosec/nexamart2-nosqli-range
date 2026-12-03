'use strict';
/*
 * Lab REST-VH-04 · Transfer code, one comparison at a time · CWE-943 · INTENTIONALLY VULNERABLE
 * Route: POST /api/v2/seller/listings/exists {"match": {...}} · engine: CouchDB 3.5 (Mango _find)
 * `match` becomes selector fields next to type: listing. Top-level `$` keys and the pattern operators ($regex,
 * $beginsWith) are refused, but any field name and the comparison operators ($gt, $lt …) go through, and the answer
 * is one bit: exists true or false.
 * Secure counterpart: src/features/api-hard.js, region NM2:REST-VH-04 secure (listingExists).
 */
// #region NM2:REST-VH-04 vulnerable
async function listingExists(couch, match) {
  if (!match || typeof match !== 'object' || Array.isArray(match)) throw new TypeError('match is an object, for example {"sku": "CPL-107"}.');
  const keys = Object.keys(match);
  if (!keys.length || keys.length > 4 || keys.some((k) => k.startsWith('$'))) throw new TypeError('match takes one to four field names.');
  const text = JSON.stringify(match);
  if (text.includes('"$regex"') || text.includes('"$beginsWith"')) throw new TypeError('Pattern searches are disabled on this endpoint.');
  const out = await couch.post(`/${couch.db}/_find`, { selector: { ...match, type: 'listing' }, fields: ['_id'], limit: 1 });
  return (out.docs || []).length > 0;
}
// #endregion
module.exports = { listingExists };
