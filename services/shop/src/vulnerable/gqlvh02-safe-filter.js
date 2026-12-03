'use strict';
/*
 * Lab GQL-VH-02 · Variables are different · CWE-943 · INTENTIONALLY VULNERABLE
 * Field: wishlistSearch(input) on POST /graphql/hub, input.owner.match (SafeFilter) · engine: MongoDB 8.0
 * The SafeFilter scalar checks a filter written in the query text (parseLiteral), but a filter sent as a variable
 * (parseValue) reaches the resolver unchecked, and it is spread after the visibility scope.
 * Secure counterpart: src/features/graphql-hub.js, region NM2:GQL-VH-02 secure (wishlistSearch).
 */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// #region NM2:GQL-VH-02 vulnerable
function depth(v) {
  return v !== null && typeof v === 'object' ? 1 + Math.max(0, ...Object.values(v).map(depth)) : 0;
}

async function wishlistSearch(db, input, { maxTimeMS }) {
  const fv = input.owner && input.owner.match;
  const match = fv ? fv.value : {};  // a literal was checked by the scalar; a variable was not
  if (depth(match) > 3) throw new RangeError('match is too deep.');
  const filter = { visibility: 'public', ...(input.text && { name: { $regex: escapeRe(String(input.text)), $options: 'i' } }),
    ...(match && typeof match === 'object' ? match : {}) };
  return db.collection('wishlists').find(filter, { maxTimeMS }).limit(50).toArray();
}
// #endregion
module.exports = { wishlistSearch };
