'use strict';
/*
 * Lab GQL-VH-04 · The nickname runs later · CWE-943 · INTENTIONALLY VULNERABLE (second order)
 * 1. setReviewerNickname on POST /graphql/hub stores the nickname as it is (200 characters).
 * 2. myReviewStats places the stored nickname inside a $where JavaScript expression; the answer is a count.
 * Engine: MongoDB 8.0 (server-side JavaScript). Secure counterpart: src/features/graphql-hub.js, region
 * NM2:GQL-VH-04 secure (setNickname, reviewStats).
 */
// #region NM2:GQL-VH-04 vulnerable
async function setNickname(db, me, nickname) {
  if (typeof nickname !== 'string' || !nickname.trim() || nickname.length > 200) throw new RangeError('nickname is 1 to 200 characters.');
  await db.collection('reviewers').updateOne({ userId: me._id }, { $set: { nickname } });
  return nickname;
}

async function reviewStats(db, me, { maxTimeMS }) {
  const mine = await db.collection('reviewers').findOne({ userId: me._id }, { maxTimeMS });
  if (!mine) return { nickname: null, reviews: 0, helpfulVotes: 0 };
  const rows = await db.collection('reviewers').find({ $where: `this.nickname == '${mine.nickname}'` }, { maxTimeMS }).toArray();
  return { nickname: mine.nickname, reviews: rows.reduce((n, r) => n + (r.reviews || 0), 0),
    helpfulVotes: rows.reduce((n, r) => n + (r.helpfulVotes || 0), 0) };
}
// #endregion
module.exports = { setNickname, reviewStats, usesServerSideJs: true };
