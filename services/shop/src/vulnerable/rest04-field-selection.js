'use strict';
/*
 * Lab REST-04 · Choose your fields · CWE-943 (+CWE-200) · INTENTIONALLY VULNERABLE
 * Route: GET /api/v2/products/{sku} · parameter: fields (query string) · engine: MongoDB 8.0 aggregation
 * Query context: the field selection becomes the $project stage. The check looks at the output names only; with
 * the extended query parser fields[x]=… is an object whose values go into $project as expressions, so
 * fields[cost]=$supplier.unitCostCents projects the supplier's unit cost under a harmless name.
 * Secure counterpart: src/features/api.js, region NM2:REST-04 secure (productFields).
 */
// #region NM2:REST-04 vulnerable
const HIDDEN = /^supplier(\.|$)/;

async function productFields(db, sku, fields, map, { maxTimeMS }) {
  const project = {};
  const entries = typeof fields === 'string'
    ? fields.split(',').map((f) => [f.trim(), '1']).filter(([f]) => f)
    : Object.entries(fields);
  for (const [name, value] of entries) {
    if (HIDDEN.test(name)) {
      const err = new Error('Supplier fields are not available.');
      err.status = 400;
      err.expose = true;
      throw err;
    }
    project[name] = value === '1' ? (map[name] ?? 1) : value === '0' ? 0 : value; // fields[name]=1 from the old app
  }
  return db.collection('products').aggregate([
    { $match: { sku, status: 'published', audience: 'consumer' } },
    { $project: project },
    { $limit: 1 },
  ], { maxTimeMS }).toArray();
}
// #endregion
module.exports = { productFields };
