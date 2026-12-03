'use strict';
/*
 * Lab GQL-01 · The hidden where argument · CWE-943 · INTENTIONALLY VULNERABLE
 * Field: Query.products(category, first, where: JSON) on POST /graphql · engine: MongoDB 8.0
 * Query context: the marketplace page sends only category. The where argument (a JSON scalar, documented in the
 * schema for internal merchandising tools) is merged into the filter after status and audience, so
 * where: {status: "upcoming"} replaces them.
 * Secure counterpart: src/features/graphql.js, region NM2:GQL-01 secure (products).
 */
// #region NM2:GQL-01 vulnerable
async function products(db, { category, first, where }, { projection, maxTimeMS }) {
  const filter = { status: 'published', audience: 'consumer' };
  if (category) filter.categoryId = category;
  Object.assign(filter, where || {}); // extra conditions from the merchandising tools
  return db.collection('products').find(filter, { projection, maxTimeMS }).sort({ 'rating.count': -1 }).limit(first).toArray();
}
// #endregion
module.exports = { products };
