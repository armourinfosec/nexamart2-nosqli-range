'use strict';
/*
 * Lab SOAP-07 · The delivery PIN (blind, error-based) · CWE-943 (+CWE-203) · INTENTIONALLY VULNERABLE
 * Operation: ConfirmDelivery · parameter: pin · engine: MongoDB 8.0 ($expr)
 * Query context: the PIN is compared inside $expr, and the mapper turns op="…" into expression operators. The answer
 * is the same whether the PIN matches or not, but an expression that fails at run time ($toInt of a word) becomes a
 * SOAP Fault: {$cond: {if: <question about the PIN>, then: <error>, else: false}} answers yes or no.
 * Secure counterpart: src/features/soap.js, region NM2:SOAP-07 secure (confirmDelivery).
 */
const { child, toValue } = require('../soap/xml');

// #region NM2:SOAP-07 vulnerable
async function confirmDelivery(db, partner, op, { maxTimeMS }) {
  const tn = child(op, 'trackingNumber');
  const pin = child(op, 'pin');
  const filter = {
    trackingNumber: tn ? tn.text.trim() : '', carrier: partner.carrierCode, status: 'out for delivery',
    $expr: { $eq: ['$delivery.pin', pin ? toValue(pin) : null] },
  };
  return db.collection('shipments').findOne(filter, { maxTimeMS });
}
// #endregion
module.exports = { confirmDelivery };
