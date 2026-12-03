'use strict';
/*
 * Lab GQL-07 · Related products, unrelated data · CWE-943 (+CWE-200) · INTENTIONALLY VULNERABLE
 * Field: Product.related(first, options: JSON) on POST /graphql (an argument on a nested field) · MongoDB 8.0
 * Query context: options is spread into the $lookup stage that finds related products, after from, the join fields
 * and the published-only pipeline, so {"from": "users", "pipeline": [], …} joins another collection.
 * Secure counterpart: src/features/graphql.js, region NM2:GQL-07 secure (related).
 */
// #region NM2:GQL-07 vulnerable
async function related(db, product, first, options, { maxTimeMS }) {
  const o = options && typeof options === 'object' ? { ...options } : {};
  const key = o.sameBrand ? 'brand' : 'categoryId';
  delete o.sameBrand;
  const lookup = { from: 'products', localField: key, foreignField: key, pipeline: [{ $match: { status: 'published', audience: 'consumer' } }],
    as: 'related', ...o };
  return db.collection('products').aggregate([
    { $match: { _id: product._id } }, { $lookup: lookup }, { $unwind: '$related' }, { $replaceRoot: { newRoot: '$related' } },
    { $match: { _id: { $ne: product._id } } }, { $limit: first },
  ], { maxTimeMS }).toArray();
}
// #endregion
module.exports = { related };
