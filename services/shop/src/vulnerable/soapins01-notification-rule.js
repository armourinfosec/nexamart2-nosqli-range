'use strict';
/*
 * Lab SOAP-INS-01 · A notification rule that answers · CWE-943 · INTENTIONALLY VULNERABLE (second order)
 * 1. SetNotificationRule (SOAP 1.2 binding only) stores the rule's match as the partner kit's mapper reads it,
 *    operators included.
 * 2. The partner portal (/partners/portal) applies the stored match after the partner scope to say whether the rule
 *    matches an open return: yes or no.
 * Engine: MongoDB 8.0. Secure counterpart: src/features/soap-returns.js, region NM2:SOAP-INS-01 secure.
 */
const X = require('../soap/xml');

// #region NM2:SOAP-INS-01 vulnerable
async function saveRule(db, partner, ruleEl) {
  const name = X.textOf(X.child(ruleEl, 'name')).trim().slice(0, 60) || 'My rule';
  const matchEl = X.child(ruleEl, 'match');
  const match = matchEl && matchEl.children.length ? X.toObject(matchEl) : {};
  await db.collection('notification_rules').deleteOne({ partner: partner.username });
  await db.collection('notification_rules').insertOne({ partner: partner.username, name, match, updatedAt: new Date() });
  return { name, match };
}

async function ruleMatches(db, partner, match, { maxTimeMS }) {
  return !!(await db.collection('return_auths').findOne({ status: 'open', partner: partner.username, ...match }, { maxTimeMS }));
}
// #endregion
module.exports = { saveRule, ruleMatches };
