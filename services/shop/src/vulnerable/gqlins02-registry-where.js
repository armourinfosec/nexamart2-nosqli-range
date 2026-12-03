'use strict';
/*
 * Lab GQL-INS-02 · The private registry · CWE-943 · INTENTIONALLY VULNERABLE (two steps of a chain)
 * 1. registries(search, where) on POST /graphql/hub: where (not used by the registry page) is spread after the
 *    visibility scope, so {"visibility": {"$ne": "public"}} lists private registries.
 * 2. registryUnlock(id, passcode: JSON): the passcode is placed in the query as it is; $regex asks true/false
 *    questions, and aliases ask many in one request.
 * Engine: MongoDB 8.0. Secure counterpart: src/features/graphql-hub.js, region NM2:GQL-INS-02 secure.
 */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// #region NM2:GQL-INS-02 vulnerable
async function registries(db, search, where, { maxTimeMS }) {
  const filter = { visibility: 'public', ...(search && { couple: { $regex: escapeRe(search), $options: 'i' } }),
    ...(where && typeof where === 'object' && !Array.isArray(where) ? where : {}) };
  return db.collection('registries').find(filter, { projection: { passcode: 0, fund: 0 }, maxTimeMS }).limit(20).toArray();
}

async function registryUnlock(db, id, passcode, { maxTimeMS }) {
  return db.collection('registries').findOne({ id, passcode }, { maxTimeMS });
}
// #endregion
module.exports = { registries, registryUnlock };
