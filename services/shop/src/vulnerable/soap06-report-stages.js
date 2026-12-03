'use strict';
/*
 * Lab SOAP-06 · Report stages · CWE-943 (+CWE-200) · INTENTIONALLY VULNERABLE
 * Operation: RunCarrierReport · parameter: stages (ArrayOfReportStage) · engine: MongoDB 8.0 aggregation
 * Query context: group, sort and limit become stages; any other type passes through as {"$<type>": value}, so
 * <type>unionWith</type><value>partners</value> appends another collection to the report.
 * Secure counterpart: src/features/soap.js, region NM2:SOAP-06 secure (carrierReport).
 */
const { children, toObject } = require('../soap/xml');

// #region NM2:SOAP-06 vulnerable
const FIELDS = { status: 'status', region: 'recipient.region', shippedOn: 'shippedOn' };

async function carrierReport(db, partner, stagesEl, { maxTimeMS }) {
  const pipeline = [{ $match: { carrier: partner.carrierCode } }, { $unset: 'delivery' }];
  for (const st of children(stagesEl, 'stage')) {
    const s = toObject(st);
    const field = FIELDS[s.field] || s.field;
    if (s.type === 'group') pipeline.push({ $group: { _id: `$${field}`, shipments: { $sum: 1 }, valueCents: { $sum: '$valueCents' } } });
    else if (s.type === 'sort') pipeline.push({ $sort: { [field === FIELDS[s.field] ? '_id' : field]: s.order === 'desc' ? -1 : 1 } });
    else if (s.type === 'limit') pipeline.push({ $limit: Number(s.value) });
    else pipeline.push({ [`$${s.type}`]: s.value }); // other stage types pass through for the BI team (2021)
  }
  return db.collection('shipments').aggregate(pipeline, { maxTimeMS }).toArray();
}
// #endregion
module.exports = { carrierReport };
