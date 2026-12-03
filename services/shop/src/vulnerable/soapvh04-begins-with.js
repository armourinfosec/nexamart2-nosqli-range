'use strict';
/*
 * Lab SOAP-VH-04 · Begins with · CWE-943 · INTENTIONALLY VULNERABLE
 * Operation: CheckListingSku on POST /soap/ReturnsService · engine: CouchDB 3.5 (Mango _find)
 * The listing element is mapped to a Mango selector. A denylist refuses the operators it knows and values over 32
 * characters, but CouchDB 3.4 added $beginsWith, which it does not know. The answer is one bit: available or not.
 * Secure counterpart: src/features/soap-returns.js, region NM2:SOAP-VH-04 secure (listingTaken).
 */
const X = require('../soap/xml');

// #region NM2:SOAP-VH-04 vulnerable
const DENY = ['regex', 'where', 'ne', 'gt', 'gte', 'lt', 'lte', 'or', 'and', 'nor', 'not', 'in', 'nin', 'exists', 'elemMatch', 'all', 'size', 'mod'];

function screen(el) {
  if (el.attrs.op && DENY.includes(el.attrs.op)) throw new RangeError(`The operator ${el.attrs.op} is not allowed.`);
  if (el.text.trim().length > 32) throw new RangeError('Values are 32 characters at most.');
  el.children.forEach(screen);
}

async function listingTaken(couch, listing) {
  if (!listing || !listing.children.length) throw new RangeError('listing holds the fields to match, for example <sku>.');
  screen(listing);
  const out = await couch.post(`/${couch.db}/_find`, { selector: { ...X.toObject(listing), type: 'listing' }, fields: ['_id'], limit: 1 });
  return (out.docs || []).length > 0;
}
// #endregion
module.exports = { listingTaken };
