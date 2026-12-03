'use strict';
/*
 * Lab SOAP-08 · Settlements over SOAP 1.2 · CWE-943 (+CWE-639) · INTENTIONALLY VULNERABLE
 * Operation: GetSettlements (SOAP 1.2 binding only) · parameter: criteria (SettlementCriteria) · CouchDB 3.5 Mango
 * Query context: the mapper builds the Mango selector; xsi:nil="true" is null and op="gt" is $gt, and the
 * criteria are set after the seller scope. A seller id sent as text must be the account's own, but a value the mapper
 * made into an operator is not text: in CouchDB collation null sorts first, so {"$gt": null} is every seller.
 * Secure counterpart: src/features/soap.js, region NM2:SOAP-08 secure (settlements: own partition).
 */
const { toValue, SoapFault } = require('../soap/xml');

// #region NM2:SOAP-08 vulnerable
const FIELDS = { sellerId: 'seller_id', period: 'period' };

async function settlements(couch, account, criteria, fields) {
  const selector = { type: 'statement', seller_id: account.sellerId };
  for (const el of criteria ? criteria.children : []) {
    const value = toValue(el);
    if (el.name === 'sellerId' && typeof value === 'string' && value !== account.sellerId) {
      throw new SoapFault('Client', 'You can only read your own settlements.', 400);
    }
    selector[FIELDS[el.name] || el.name] = value;
  }
  return couch.post(`/${couch.db}/_find`, { selector, fields, limit: 100 });
}
// #endregion
module.exports = { settlements };
