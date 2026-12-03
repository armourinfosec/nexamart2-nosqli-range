'use strict';
/*
 * Lab SOAP-05 · A routing rule for later (second-order) · CWE-943 · INTENTIONALLY VULNERABLE
 * Store: SetRoutingRule (rule/match is a RuleMatch complex type) · Later: GetPickList · engine: MongoDB 8.0
 * Query context: the match is stored as the mapper built it (op="ne" makes {"$ne": …}); the save check compares
 * region with "KEY" as a string. GetPickList spreads the stored match after its own region guard.
 * Secure counterpart: src/features/soap.js, region NM2:SOAP-05 secure (saveRule, pickList).
 */
const { toObject, SoapFault } = require('../soap/xml');

// #region NM2:SOAP-05 vulnerable
async function saveRule(db, partner, ruleEl) {
  const rule = toObject(ruleEl);
  const match = rule.match && typeof rule.match === 'object' ? rule.match : {};
  if (match.region === 'KEY') throw new SoapFault('Client', 'Key-account orders are routed by the Key Accounts Desk.', 400);
  await db.collection('routing_rules').insertOne({ partnerId: partner._id, name: String(rule.name || 'Rule'), match,
    dock: Number(rule.dock) || 1, createdAt: new Date() });
}

async function pickList(db, partner, rule, { maxTimeMS }) {
  const filter = { carrier: partner.carrierCode, region: { $ne: 'KEY' }, ...(rule ? rule.match : {}) };
  return db.collection('fulfilment_queue').find(filter, { maxTimeMS }).limit(100).toArray();
}
// #endregion
module.exports = { saveRule, pickList };
