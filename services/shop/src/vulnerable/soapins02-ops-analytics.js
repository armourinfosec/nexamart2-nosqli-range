'use strict';
/*
 * Lab SOAP-INS-02 · The ops ticket · CWE-943 · INTENTIONALLY VULNERABLE (two steps of a chain)
 * 1. IssueOpsTicket (in the WSDL's ?wsdl=ops part): username and pin are read with the partner kit's mapper, so
 *    op="ne" on <pin> issues a returns console ticket without the PIN.
 * 2. RunReturnsAnalytics: a lookup stage's from is checked only when it is an attribute; a <from> child element
 *    replaces it after the check, so any collection can be joined.
 * Engine: MongoDB 8.0. Secure counterpart: src/features/soap-returns.js, region NM2:SOAP-INS-02 secure.
 */
const X = require('../soap/xml');

// #region NM2:SOAP-INS-02 vulnerable
async function opsAccount(db, op, { maxTimeMS }) {
  const userEl = X.child(op, 'username');
  const pinEl = X.child(op, 'pin');
  if (!userEl || !pinEl) return null;
  return db.collection('ops_pins').findOne({ username: X.toValue(userEl), pin: X.toValue(pinEl) }, { maxTimeMS });
}

const LOOKUP_FROM = ['carriers'];
const GROUP_BY = ['partner', 'status', 'reason'];

function pipelineOf(stagesEl) {
  const stages = stagesEl ? X.children(stagesEl, 'stage') : [];
  if (!stages.length || stages.length > 6) throw new RangeError('stages holds one to six <stage> elements.');
  return stages.map((el) => {
    const type = el.attrs.type;
    if (type === 'match') return { $match: { status: X.textOf(el).trim() } };
    if (type === 'group') {
      if (!GROUP_BY.includes(el.attrs.by)) throw new RangeError('group by partner, status or reason.');
      return { $group: { _id: `$${el.attrs.by}`, returns: { $sum: 1 }, valueCents: { $sum: '$valueCents' } } };
    }
    if (type === 'limit') return { $limit: Math.min(Number.parseInt(el.attrs.n, 10) || 10, 50) };
    if (type === 'lookup') {
      if (el.attrs.from !== undefined && !LOOKUP_FROM.includes(el.attrs.from)) throw new RangeError('lookup reads carriers only.');
      const spec = { ...el.attrs, ...X.toObject(el) };
      return { $lookup: { from: spec.from, localField: spec.localField, foreignField: spec.foreignField, as: spec.as || 'joined' } };
    }
    throw new RangeError('Stage types: match, group, limit and lookup.');
  });
}
// #endregion
module.exports = { opsAccount, pipelineOf };
