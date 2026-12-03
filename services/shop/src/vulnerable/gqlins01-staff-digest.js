'use strict';
/*
 * Lab GQL-INS-01 · The deprecated staff sign-in · CWE-943 · INTENTIONALLY VULNERABLE (two steps of a chain)
 * 1. staffSignIn(input) on POST /graphql/hub (deprecated, hidden from introspection unless includeDeprecated):
 *    legacyDigest is a JSON value placed in the digest lookup, so an operator signs in without the digest.
 * 2. campaignReport(campaign, stages) (catalogue managers): the stages are appended to the report's pipeline as they
 *    are, so a $lookup joins any collection.
 * Engine: MongoDB 8.0. Secure counterpart: src/features/graphql-hub.js, region NM2:GQL-INS-01 secure.
 */
// #region NM2:GQL-INS-01 vulnerable
async function staffSignIn(db, input, { maxTimeMS }) {
  const rec = await db.collection('staff_digests').findOne({ username: input.username, digest: input.legacyDigest }, { maxTimeMS });
  return rec ? db.collection('users').findOne({ type: 'staff', username: rec.username }, { maxTimeMS }) : null;
}

function reportPipeline(campaign, stages) {
  if (stages !== undefined && stages !== null && !Array.isArray(stages)) throw new RangeError('stages is a list of pipeline stages.');
  const list = stages || [];
  if (list.some((s) => s && typeof s === 'object' && ('$out' in s || '$merge' in s))) throw new RangeError('The report cannot write.');
  return [{ $match: { campaign } }, ...list, { $limit: 100 }];
}
// #endregion
module.exports = { staffSignIn, reportPipeline };
