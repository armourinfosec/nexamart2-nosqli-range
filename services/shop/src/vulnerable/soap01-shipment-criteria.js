'use strict';
/*
 * Lab SOAP-01 · Every partner's shipments · CWE-943 (+CWE-639) · INTENTIONALLY VULNERABLE
 * Operation: FindShipments on POST /soap/FulfilmentService · parameter: criteria (ShipmentCriteria) · MongoDB 8.0
 * Query context: the partner kit's mapper turns each criteria element into a filter key, and op="…" into an
 * operator ({"$<op>": value}). The criteria are spread after the scope key (carrier), so
 * <carrier op="ne">SWIFT</carrier> replaces it.
 * Secure counterpart: src/features/soap.js, region NM2:SOAP-01 secure (findShipments).
 */
const { toValue } = require('../soap/xml');

// #region NM2:SOAP-01 vulnerable
const FIELDS = { carrier: 'carrier', status: 'status', shippedOn: 'shippedOn', region: 'recipient.region' };

async function findShipments(db, partner, criteria, { projection, maxTimeMS }) {
  const filter = { carrier: partner.carrierCode };
  for (const el of criteria ? criteria.children : []) filter[FIELDS[el.name] || el.name] = toValue(el);
  return db.collection('shipments').find(filter, { projection, maxTimeMS }).sort({ shippedOn: -1 }).limit(50).toArray();
}
// #endregion
module.exports = { findShipments };
