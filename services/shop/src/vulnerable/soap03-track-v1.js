'use strict';
/*
 * Lab SOAP-03 · The old tracking action · CWE-943 · INTENTIONALLY VULNERABLE
 * Operation: TrackShipmentV1, still routed when the SOAPAction header names it (…#TrackShipmentV1)
 * Parameters: trackingNumber, recipient (the 2019 kit's name check) · engine: MongoDB 8.0
 * Query context: the 2019 handler maps the body with the partner kit's mapper (op="…" becomes an operator) and does
 * not limit the search to the caller's carrier.
 * Secure counterpart: src/features/soap.js, region NM2:SOAP-03 secure (trackShipment; V1 withdrawn).
 */
const { toObject } = require('../soap/xml');

// #region NM2:SOAP-03 vulnerable
async function trackV1(db, op, { projection, maxTimeMS }) {
  const q = toObject(op);
  const filter = { trackingNumber: q.trackingNumber };
  if (q.recipient !== undefined) filter['recipient.name'] = q.recipient;
  return db.collection('shipments').findOne(filter, { projection, maxTimeMS });
}
// #endregion
module.exports = { trackV1 };
