'use strict';
/*
 * Lab SOAP-VH-01 · Encoded criteria · CWE-943 · INTENTIONALLY VULNERABLE
 * Operation: FindReturns on POST /soap/ReturnsService · engine: MongoDB 8.0
 * A filter on the raw XML refuses a $ character, an op="…" attribute other than eq or in, and a <partner> criterion,
 * and values are 40 characters at most. The partner kit's mapper then reads local names, so a namespace-prefixed
 * element (<x:partner>) or attribute (x:op="ne") passes the raw filter and still becomes a criterion and an operator.
 * The criteria are spread after the partner scope.
 * Secure counterpart: src/features/soap-returns.js, region NM2:SOAP-VH-01 secure (findReturns).
 */
const X = require('../soap/xml');

// #region NM2:SOAP-VH-01 vulnerable
const RAW_RULES = [
  [/\$/, 'a $ character'],
  [/\sop\s*=\s*["'](?!(?:eq|in)["'])/, 'an operator other than eq or in'],
  [/<partner[\s>/]/, 'a partner criterion'],
];

async function findReturns(db, partner, criteria, raw, { maxTimeMS }) {
  const hit = RAW_RULES.find(([re]) => re.test(raw));
  if (hit) throw new RangeError(`Rejected by the request filter: ${hit[1]}.`);
  const mapped = criteria ? X.toObject(criteria) : {};
  if (Object.values(mapped).some((v) => typeof v === 'string' && v.length > 40)) throw new RangeError('Criteria values are 40 characters at most.');
  return db.collection('return_auths').find({ partner: partner.username, ...mapped }, { maxTimeMS }).limit(50).toArray();
}
// #endregion
module.exports = { findReturns };
