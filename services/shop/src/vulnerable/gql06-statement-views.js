'use strict';
/*
 * Lab GQL-06 · A saved view for later (second-order) · CWE-943 (+CWE-639) · INTENTIONALLY VULNERABLE
 * Store: Mutation.saveStatementView(name, filter: JSON!) · Later: Viewer.statementViews { statements } on /graphql
 * Engine: CouchDB 3.5 Mango
 * Query context: the save check only refuses a seller_id that is text and not yours, then stores the filter as sent.
 * The nested statements resolver spreads the stored filter after your seller id and queries every partition, so a
 * stored {"seller_id": {"$gt": null}} reads every seller's statements.
 * Secure counterpart: src/features/graphql.js, region NM2:GQL-06 secure (saveView, viewStatements).
 */
const { BadInput } = require('../validation');

// #region NM2:GQL-06 vulnerable
async function saveView(db, seller, name, filter) {
  const f = filter && typeof filter === 'object' && !Array.isArray(filter) ? filter : {};
  if (typeof f.seller_id === 'string' && f.seller_id !== seller.sellerId) throw new BadInput('A view can only show your own statements.');
  const doc = { userId: seller._id, name, filter: f, createdAt: new Date() };
  await db.collection('statement_views').insertOne(doc);
  return doc;
}

async function viewStatements(couch, seller, view, fields) {
  const selector = { type: 'statement', seller_id: seller.sellerId, ...view.filter };
  return couch.post(`/${couch.db}/_find`, { selector, fields, limit: 100 });
}
// #endregion
module.exports = { saveView, viewStatements };
