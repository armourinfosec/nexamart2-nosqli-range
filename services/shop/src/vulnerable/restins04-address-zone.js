'use strict';
/*
 * Lab REST-INS-04 · The depot's gate code · CWE-943 · INTENTIONALLY VULNERABLE (second order)
 * 1. PATCH /api/v2/me/addresses/{id} {"zone": {...}} stores a structured zone object as it is (keys, operators).
 * 2. The delivery options page (/account/delivery) reads it back and spreads its keys into the zone lookup after
 *    active and public, so a stored zone can choose the staff depot's zone and test its gateCode with $regex: the
 *    page says same-day courier or not.
 * Engine: MongoDB 8.0. Secure counterpart: src/features/api-hard.js, region NM2:REST-INS-04 secure.
 */
// #region NM2:REST-INS-04 vulnerable
async function saveZone(db, userId, addressId, zone) {
  if (!zone || typeof zone !== 'object' || Array.isArray(zone) || Object.keys(zone).length > 6) {
    throw new TypeError('zone is an object: {"postcodePrefix": "021", "district": "Easton central"}.');
  }
  await db.collection('address_zones').deleteOne({ _id: addressId });
  await db.collection('address_zones').insertOne({ _id: addressId, userId, zone, updatedAt: new Date() });
  return zone;
}

async function zoneFor(db, stored, { maxTimeMS }) {
  return db.collection('delivery_zones').findOne({ active: true, public: true, ...stored }, { maxTimeMS });
}
// #endregion
module.exports = { saveZone, zoneFor };
