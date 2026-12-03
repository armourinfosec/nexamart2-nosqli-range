'use strict';
/*
 * Lab REST-03 · Same endpoint, form body · CWE-943 (+CWE-20) · INTENTIONALLY VULNERABLE
 * Route: POST /api/v2/repairs/lookup · parameters: caseNumber, email (JSON or form fields) · engine: MongoDB 8.0
 * Query context: only a JSON body is checked against the schema. A form body goes through the extended
 * (qs) parser, where caseNumber[$ne]=x becomes {"$ne": "x"}, and reaches the filter unchecked.
 * Secure counterpart: src/features/api.js, region NM2:REST-03 secure (lookupCase).
 */
// #region NM2:REST-03 vulnerable
async function lookupCase(db, body, isJson, checkJson, { maxTimeMS }) {
  if (isJson) checkJson(body); // the app sends JSON; the old web form posts form fields
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : body.email;
  return db.collection('repair_cases').findOne({ caseNumber: body.caseNumber, emailLower: email }, { maxTimeMS });
}
// #endregion
module.exports = { lookupCase };
