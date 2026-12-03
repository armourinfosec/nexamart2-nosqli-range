'use strict';
/*
 * Lab GQL-INS-04 · The trade price sheet · CWE-943 · INTENTIONALLY VULNERABLE (two steps of a chain)
 * 1. tradeQuote(input) on POST /graphql/hub: input.account.match (JSON) is spread after the caller's scope, so it can
 *    select another company's trade account and its price sheet id.
 * 2. priceSheetCodeCheck(id, code: JSON): the code is placed in the query as it is; $regex asks true/false
 *    questions, and a batch asks many at once. GET /api/v2/price-sheets/{id}?code= then needs the exact code.
 * Engine: MongoDB 8.0. Secure counterpart: src/features/graphql-hub.js, region NM2:GQL-INS-04 secure.
 */
// #region NM2:GQL-INS-04 vulnerable
async function tradeAccount(db, me, match, { maxTimeMS }) {
  return db.collection('trade_accounts').findOne({ userId: me._id, ...(match && typeof match === 'object' && !Array.isArray(match) ? match : {}) },
    { maxTimeMS });
}

async function sheetCodeMatches(db, id, code, { maxTimeMS }) {
  return !!(await db.collection('price_sheets').findOne({ _id: id, accessCode: code }, { maxTimeMS }));
}
// #endregion
module.exports = { tradeAccount, sheetCodeMatches };
