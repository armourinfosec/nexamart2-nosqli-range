'use strict';
/*
 * Lab AGG-03 · One more stage · CWE-943 (+CWE-200) · INTENTIONALLY VULNERABLE
 * Route: POST /api/analytics/query · parameter: stages (JSON array) · engine: MongoDB 8.0
 * Query context: whole pipeline stages appended. After a review the handler checks the *shape* of each stage
 * (an object with one "$"-prefixed key) but not which stage it is, so $unionWith / $lookup get through.
 * Secure counterpart: src/features/admin.js, region NM2:AGG-03 secure (analyticsQuery).
 */
// #region NM2:AGG-03 vulnerable
async function analyticsQuery(db, base, collection, body, { maxTimeMS }) {
  const ok = Array.isArray(body.stages) && body.stages.every(
    (s) => s && typeof s === 'object' && Object.keys(s).length === 1 && Object.keys(s)[0].startsWith('$'));
  const pipeline = [...base, ...(ok ? body.stages : [])];
  return db.collection(collection).aggregate(pipeline, { maxTimeMS }).toArray();
}
// #endregion
module.exports = { analyticsQuery };
