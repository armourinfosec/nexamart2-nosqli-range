'use strict';
/*
 * Lab REST-INS-01 · From a device token to payroll · CWE-943 · INTENTIONALLY VULNERABLE (two steps of a chain)
 * 1. POST /api/v2/devices/verify {"email", "token"}: the token goes into the device lookup as it is, so a $regex
 *    makes "trusted" a one-bit oracle on another account's device token.
 * 2. POST /api/v2/staff/payroll/report: compareWith is checked against the allowlist only when it is a string; an
 *    object is the $unionWith stage itself, so any collection of the database can be joined to the report.
 * Engine: MongoDB 8.0. Secure counterpart: src/features/api-hard.js, region NM2:REST-INS-01 secure.
 */
// #region NM2:REST-INS-01 vulnerable
async function trustedDevice(db, user, token, { maxTimeMS }) {
  return db.collection('devices').findOne({ userId: user._id, token, revoked: false }, { maxTimeMS });
}

const COMPARE = ['payroll_runs_2025', 'payroll_budget'];
const ROW = { _id: 0, department: 1, headcount: 1, grossCents: 1 };

async function payrollReport(db, period, compareWith, { maxTimeMS }) {
  if (typeof compareWith === 'string' && !COMPARE.includes(compareWith)) throw new TypeError('compareWith: payroll_runs_2025 or payroll_budget.');
  const union = typeof compareWith === 'string'
    ? { coll: compareWith, pipeline: [{ $match: { period: compareWith === 'payroll_budget' ? period : period.replace('2026', '2025') } },
      { $project: { ...ROW, source: { $literal: compareWith } } }] }
    : compareWith; // the BI tool sends its own comparison spec
  const pipeline = [{ $match: { period } }, { $project: { ...ROW, source: { $literal: 'payroll_runs' } } }];
  if (union) pipeline.push({ $unionWith: union });
  pipeline.push({ $sort: { department: 1, source: 1 } }, { $limit: 100 });
  return db.collection('payroll_runs').aggregate(pipeline, { maxTimeMS }).toArray();
}
// #endregion
module.exports = { trustedDevice, payrollReport };
