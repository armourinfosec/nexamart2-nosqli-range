'use strict';
/*
 * Lab GQL-05 · Signed in by device · CWE-943 (+CWE-287) · INTENTIONALLY VULNERABLE
 * Field: Mutation.signInWithDevice(input: DeviceSignInInput!) on POST /graphql · engine: MongoDB 8.0
 * Query context: DeviceToken is a custom scalar declared without parsing rules, so it accepts any JSON value (the
 * 2023 app sent {"t": …}). The token is the filter value: {"$ne": ""} matches the account's first active device.
 * Secure counterpart: src/features/graphql.js, region NM2:GQL-05 secure (deviceSignIn).
 */
// #region NM2:GQL-05 vulnerable
async function deviceSignIn(db, input, { maxTimeMS }) {
  const user = await db.collection('users').findOne({ emailLower: String(input.email).trim().toLowerCase() }, { maxTimeMS });
  if (!user) return null;
  const device = await db.collection('devices').findOne({ userId: user._id, token: input.deviceToken, revoked: false }, { maxTimeMS });
  return device ? user : null;
}
// #endregion
module.exports = { deviceSignIn };
