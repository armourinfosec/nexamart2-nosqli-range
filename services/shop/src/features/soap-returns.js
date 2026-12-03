'use strict';
// The partner returns service (SOAP), POST /soap/ReturnsService (WSDL at ?wsdl, its operations part at ?wsdl=ops),
// and the seller sync service, POST /soap/SellerSyncService (WSDL at ?wsdl), which the Seller Hub's Integrations
// page links to. Labs SOAP-VH-01 to SOAP-INS-04 (PLAN.md §13).
//
// Same conventions as the fulfilment service (features/soap.js): SOAP 1.1 and 1.2 on one address, the operation from
// the action or the Body, and a WS-Security UsernameToken for a partner account in the Header. The returns service
// also accepts the returns console's session header (ConsoleSession) instead of a UsernameToken.
const express = require('express');
const crypto = require('crypto');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const { withJsSlot } = require('../jslimit');
const X = require('../soap/xml');
const W = require('../soap/wsdl-returns');
const fulfilment = require('./soap');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });
const fault = (code, message) => new X.SoapFault(code, message);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const sameText = (a, b) => typeof a === 'string' && typeof b === 'string' && crypto.timingSafeEqual(sha(a), sha(b));
const RA_RE = /^RA-[A-Z0-9-]{4,12}$/;

function text(el, name, { required = true, max = 60, pattern, label = name } = {}) {
  const t = X.textOf(X.child(el, name)).trim();
  if (!t) {
    if (required) throw fault('Client', `${label} is required.`);
    return undefined;
  }
  if (t.length > max || (pattern && !pattern.test(t))) throw fault('Client', `${label} is not valid.`);
  return t;
}

function partnerActor(p) {
  return { id: String(p._id), kind: 'partner', roles: [p.role], region: null, sellerId: p.sellerId || null, customerRef: null };
}

// A criterion of the documented kind: text with op eq (default) or in (a comma-separated list).
function criterion(el, { max = 40, pattern } = {}) {
  if (el.children.length || X.isNil(el)) throw fault('Client', `${el.name} takes a text value.`);
  const op = el.attrs.op || 'eq';
  if (!['eq', 'in'].includes(op) || Object.keys(el.attrs).length > 1) throw fault('Client', 'op may be eq or in.');
  const values = (op === 'in' ? el.text.split(',') : [el.text]).map((s) => s.trim());
  if (!values.length || values.length > 10 || values.some((v) => !v || v.length > max || (pattern && !pattern.test(v)))) {
    throw fault('Client', `${el.name} is not valid.`);
  }
  return op === 'in' ? { $in: values } : { $eq: values[0] };
}

const raOut = (r) => ({ raNumber: r.raNumber, partner: r.partner, status: r.status, reason: r.reason,
  value: typeof r.valueCents === 'number' ? (r.valueCents / 100).toFixed(2) : null, createdOn: r.createdOn });

function rethrow(e, message) {
  if (e instanceof X.SoapFault) throw e;
  if (e instanceof RangeError || e instanceof TypeError) throw fault('Client', e.message);
  if (e.name === 'MongoServerError') throw fault('Server', message);
  if (e.status === 429) throw fault('Server', e.message);  // the JavaScript query limit (jslimit.js)
  if (e.status === 502) throw fault('Client', `The query could not be run: ${(e.couch && (e.couch.reason || e.couch.error)) || 'document store error'}.`);
  throw e;
}

// ------------------------------------------------------------------ authentication
// #region NM2:SOAP-VH-03 secure
// The console session header is read as text only; the user and token must have their documented shapes, the session
// is found by its exact user and the token compared in the shop, in constant time.
async function consoleSession(db, el) {
  const user = X.textOf(X.child(el, 'user')).trim();
  const token = X.textOf(X.child(el, 'token')).trim();
  if (!/^[a-z0-9-]{3,32}$/.test(user) || !/^cs_[0-9a-f]{32}$/.test(token)) return null;
  const session = await db.collection('console_sessions').findOne({ user: { $eq: user }, expiresAt: { $gt: new Date() } }, opts());
  return session && sameText(session.token, token) ? session : null;
}
// #endregion

async function authenticate(req, header, { consoleHeader }) {
  const token = X.child(X.child(header, 'Security'), 'UsernameToken');
  if (token) {
    const partner = await fulfilment.secure.authenticateToken(req.db, token);
    if (!partner) throw fault('Client', 'The partner credentials were not accepted.');
    return partner;
  }
  const session = consoleHeader ? X.child(header, 'ConsoleSession') : null;
  if (!session) throw fault('Client', 'Send a WS-Security UsernameToken (wsse:Security) in the Header.');
  const v = vuln(req, 'SOAP-VH-03');
  let s;
  try {
    s = v ? await v.consoleSession(req.db, session, opts()) : await consoleSession(req.db, session);
  } catch (e) {
    if (e.name !== 'MongoServerError') throw e;
    s = null;
  }
  const partner = s && typeof s.user === 'string'
    ? await req.db.collection('partners').findOne({ username: { $eq: s.user }, active: true }, opts()) : null;
  if (!partner) throw fault('Client', 'The console session is not valid.');
  await observe(req, { feature: 'soap.returns.console', ids: [partner._id], actor: partnerActor(partner) });
  return partner;
}

// ------------------------------------------------------------------ SOAP-VH-01: FindReturns
const CRITERIA = { status: 'status', raNumber: 'raNumber', createdOn: 'createdOn' };

// #region NM2:SOAP-VH-01 secure
// Only the documented criteria, each a text value with op eq or in; elements are matched by local name and
// namespace, and the partner scope is set last with $eq.
async function findReturns(db, partner, criteria) {
  const filter = {};
  for (const el of criteria ? criteria.children : []) {
    if (el.uri !== W.RETURNS_NS || !Object.hasOwn(CRITERIA, el.name)) throw fault('Client', 'Criteria: status, raNumber or createdOn.');
    filter[CRITERIA[el.name]] = criterion(el);
  }
  filter.partner = { $eq: partner.username };
  return db.collection('return_auths').find(filter, opts()).limit(50).toArray();
}
// #endregion

async function FindReturns(req, partner, op) {
  const v = vuln(req, 'SOAP-VH-01');
  let docs;
  try {
    docs = v ? await v.findReturns(req.db, partner, X.child(op, 'criteria'), req.body, opts()) : await findReturns(req.db, partner, X.child(op, 'criteria'));
  } catch (e) {
    rethrow(e, 'The search could not be run.');
  }
  await observe(req, { feature: 'soap.returns.find', ids: docs.map((d) => d._id), actor: partnerActor(partner) });
  return `      <count>${docs.length}</count>\n${X.toXml('return', docs.map(raOut))}`;
}

// ------------------------------------------------------------------ SOAP-VH-02: label validation and reprints
// #region NM2:SOAP-VH-02 secure
// The label code is a string of the documented shape compared with $eq: no JavaScript, and the answer is the same
// whatever the code.
async function validateLabel(db, raNumber, labelCode) {
  if (!/^[A-Z0-9]{8}$/.test(labelCode)) return null;
  return db.collection('return_labels').findOne({ raNumber: { $eq: raNumber }, labelCode: { $eq: labelCode } }, opts());
}
// #endregion

async function ValidateReturnLabel(req, partner, op) {
  const ra = text(op, 'raNumber', { max: 16, pattern: RA_RE });
  const code = text(op, 'labelCode', { max: 160 });
  const v = vuln(req, 'SOAP-VH-02');
  try {
    if (v) await withJsSlot(req, () => v.validateLabel(req.db, ra, code, opts()));
    else await validateLabel(req.db, ra, code);
  } catch (e) {
    rethrow(e, 'The label could not be validated.');
  }
  return '      <queued>true</queued>\n';
}

async function ReprintLabel(req, partner, op) {
  const ra = text(op, 'raNumber', { max: 16, pattern: RA_RE });
  const code = text(op, 'authCode', { max: 10, pattern: /^[A-Z0-9]{10}$/ });
  const label = await req.db.collection('return_labels').findOne({ raNumber: { $eq: ra } }, opts());
  if (!label || !label.master || !sameText(label.authCode, code)) throw fault('Client', 'The authorisation code was not accepted.');
  await observe(req, { feature: 'soap.returns.reprint', ids: [label._id], actor: partnerActor(partner) });
  return X.toXml('label', { raNumber: label.raNumber, partner: label.partner, master: true, prepaidAccount: label.prepaidAccount });
}

// ------------------------------------------------------------------ SOAP-VH-04: consignment returns (CouchDB)
// #region NM2:SOAP-VH-04 secure
// The listing is matched by one SKU, a string of the documented shape compared with $eq.
async function listingTaken(couch, listing) {
  const kids = listing ? listing.children : [];
  if (kids.length !== 1 || kids[0].name !== 'sku' || kids[0].children.length || Object.keys(kids[0].attrs).length) {
    throw fault('Client', 'listing takes one <sku>.');
  }
  const sku = kids[0].text.trim();
  if (!/^[A-Z]{3}-[A-Z0-9-]{3,8}$/.test(sku)) throw fault('Client', 'sku is not valid.');
  const out = await couch.post(`/${couch.db}/_find`, { selector: { type: 'listing', sku: { $eq: sku } }, fields: ['_id'], limit: 1 });
  return (out.docs || []).length > 0;
}
// #endregion

function sellerOnly(partner) {
  if (!partner.sellerId) throw fault('Client', 'This operation is for seller integration accounts.');
}

async function CheckListingSku(req, partner, op) {
  sellerOnly(partner);
  const v = vuln(req, 'SOAP-VH-04');
  let taken;
  try {
    taken = v ? await v.listingTaken(req.inst.couch, X.child(op, 'listing')) : await listingTaken(req.inst.couch, X.child(op, 'listing'));
  } catch (e) {
    rethrow(e, 'The check could not be run.');
  }
  return `      <available>${!taken}</available>\n`;
}

async function ReleaseConsignment(req, partner, op) {
  sellerOnly(partner);
  const sku = text(op, 'sku', { max: 16, pattern: /^[A-Z]{3}-[A-Z0-9-]{3,8}$/ });
  const code = text(op, 'releaseCode', { max: 10, pattern: /^[A-Z0-9]{10}$/ });
  const couch = req.inst.couch;
  const out = await couch.post(`/${couch.db}/_find`, { selector: { type: 'listing', status: 'consignment', sku: { $eq: sku } }, limit: 1 });
  const doc = (out.docs || [])[0];
  if (!doc || !sameText(doc.release_code, code)) throw fault('Client', 'The release code was not accepted.');
  await observe(req, { feature: 'soap.returns.consignment.release', ids: [doc._id], actor: partnerActor(partner) });
  return X.toXml('consignment', { sku: doc.sku, title: doc.title, seller: doc.seller_name, warehouseBay: doc.warehouse_bay, status: 'released' });
}

// ------------------------------------------------------------------ SOAP-INS-01: notification rules and refunds
const RULE_FIELDS = ['status', 'reason'];

// #region NM2:SOAP-INS-01 secure
// A rule matches on two documented fields, stored as plain strings. The portal compares them with $eq and sets the
// open status and the partner scope after them.
async function saveRule(db, partner, ruleEl) {
  const name = X.textOf(X.child(ruleEl, 'name')).trim().slice(0, 60) || 'My rule';
  const matchEl = X.child(ruleEl, 'match');
  const match = {};
  for (const el of matchEl ? matchEl.children : []) {
    if (!RULE_FIELDS.includes(el.name) || el.children.length || Object.keys(el.attrs).length) throw fault('Client', 'A rule matches on status or reason.');
    const t = el.text.trim();
    if (!t || t.length > 40) throw fault('Client', `${el.name} is not valid.`);
    match[el.name] = t;
  }
  await db.collection('notification_rules').deleteOne({ partner: partner.username });
  await db.collection('notification_rules').insertOne({ partner: partner.username, name, match, updatedAt: new Date() });
  return { name, match };
}

async function ruleMatches(db, partner, match) {
  const filter = {};
  for (const k of RULE_FIELDS) if (match && typeof match[k] === 'string') filter[k] = { $eq: match[k] };
  Object.assign(filter, { status: 'open', partner: { $eq: partner.username } });
  return !!(await db.collection('return_auths').findOne(filter, opts()));
}
// #endregion

async function SetNotificationRule(req, partner, op, version) {
  if (version !== '1.2') throw fault('Client', 'Unknown operation SetNotificationRule. The operations are listed in the WSDL.');
  const ruleEl = X.child(op, 'rule');
  if (!ruleEl) throw fault('Client', 'rule is required.');
  const v = vuln(req, 'SOAP-INS-01');
  try {
    const rule = v ? await v.saveRule(req.db, partner, ruleEl) : await saveRule(req.db, partner, ruleEl);
    return `      <saved>true</saved>\n      <name>${X.escape(rule.name)}</name>\n      <portal>/partners/portal</portal>\n`;
  } catch (e) {
    return rethrow(e, 'The rule could not be saved.');
  }
}

async function ApproveRefund(req, partner, op) {
  const ra = text(op, 'raNumber', { max: 16, pattern: RA_RE });
  const code = text(op, 'approvalCode', { max: 8, pattern: /^[A-Z0-9]{8}$/ });
  const doc = await req.db.collection('return_auths').findOne({ raNumber: { $eq: ra } }, opts());
  if (!doc || !doc.refundApproval || !sameText(doc.refundApproval, code)) throw fault('Client', 'The approval code was not accepted.');
  await observe(req, { feature: 'soap.returns.refund.approve', ids: [doc._id], actor: partnerActor(partner) });
  return X.toXml('refund', { raNumber: doc.raNumber, amount: (doc.refundCents / 100).toFixed(2), settlementRef: doc.settlementRef, status: 'approved' });
}

// ------------------------------------------------------------------ SOAP-INS-02: ops tickets and analytics
const LOOKUP_FROM = ['carriers'];
const GROUP_BY = ['partner', 'status', 'reason'];

// #region NM2:SOAP-INS-02 secure
// The username and PIN are text of the documented shape; the PIN is compared in the shop. Analytics stages are built
// from attributes only: a lookup reads an allowlisted collection with fixed fields.
async function opsAccount(db, op) {
  const username = X.textOf(X.child(op, 'username')).trim();
  const pin = X.textOf(X.child(op, 'pin')).trim();
  if (!/^[a-z0-9-]{3,32}$/.test(username) || !/^[0-9]{6}$/.test(pin)) return null;
  const doc = await db.collection('ops_pins').findOne({ username: { $eq: username } }, opts());
  return doc && sameText(doc.pin, pin) ? doc : null;
}

function pipelineOf(stagesEl) {
  const stages = stagesEl ? X.children(stagesEl, 'stage') : [];
  if (!stages.length || stages.length > 6) throw fault('Client', 'stages holds one to six <stage> elements.');
  return stages.map((el) => {
    if (el.children.length) throw fault('Client', 'Stages are described by their attributes.');
    const type = el.attrs.type;
    if (type === 'match') return { $match: { status: { $eq: el.text.trim() } } };
    if (type === 'group') {
      if (!GROUP_BY.includes(el.attrs.by)) throw fault('Client', 'group by partner, status or reason.');
      return { $group: { _id: `$${el.attrs.by}`, returns: { $sum: 1 }, valueCents: { $sum: '$valueCents' } } };
    }
    if (type === 'limit') return { $limit: Math.min(Number.parseInt(el.attrs.n, 10) || 10, 50) };
    if (type === 'lookup') {
      if (!LOOKUP_FROM.includes(el.attrs.from)) throw fault('Client', 'lookup reads carriers only.');
      return { $lookup: { from: el.attrs.from, localField: 'partner', foreignField: 'partner', as: 'carrier' } };
    }
    throw fault('Client', 'Stage types: match, group, limit and lookup.');
  });
}
// #endregion

async function IssueOpsTicket(req, partner, op) {
  const v = vuln(req, 'SOAP-INS-02');
  let account;
  try {
    account = v ? await v.opsAccount(req.db, op, opts()) : await opsAccount(req.db, op);
  } catch (e) {
    if (e.name !== 'MongoServerError') throw e;
    account = null;
  }
  if (!account) throw fault('Client', 'The username and PIN were not accepted.');
  const ticket = `ot_${crypto.randomBytes(16).toString('hex')}`;
  await req.db.collection('ops_tickets').insertOne({ _id: ticket, username: account.username, issuedTo: partner.username,
    expiresAt: new Date(Date.now() + 3600 * 1000) });
  return `      <ticket>${ticket}</ticket>\n      <console>/ops/returns?ticket=${ticket}</console>\n`;
}

async function opsTicket(db, value) {
  if (typeof value !== 'string' || !/^ot_[0-9a-f]{32}$/.test(value)) return null;
  return db.collection('ops_tickets').findOne({ _id: { $eq: value }, expiresAt: { $gt: new Date() } }, opts());
}

function joinedIds(rows) {
  const ids = [];
  for (const row of rows) {
    for (const value of Object.values(row)) {
      if (Array.isArray(value)) value.forEach((d) => d && d._id && ids.push(d._id));
    }
  }
  return ids;
}

async function RunReturnsAnalytics(req, partner, op) {
  const ticket = await opsTicket(req.db, X.textOf(X.child(op, 'ticket')).trim());
  if (!ticket) throw fault('Client', 'A returns console ticket is required (IssueOpsTicket).');
  const v = vuln(req, 'SOAP-INS-02');
  let rows;
  try {
    const pipeline = v ? v.pipelineOf(X.child(op, 'stages')) : pipelineOf(X.child(op, 'stages'));
    rows = await req.db.collection('return_auths').aggregate([...pipeline, { $limit: 50 }], opts()).toArray();
  } catch (e) {
    rethrow(e, 'The analytics could not be run.');
  }
  await observe(req, { feature: 'soap.returns.analytics', ids: joinedIds(rows), actor: partnerActor(partner) });
  return `      <count>${rows.length}</count>\n${X.toXml('row', rows)}`;
}

// ------------------------------------------------------------------ SOAP-INS-03: label queues (Redis)
async function scanAll(r, pattern) {
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await r.sendCommand(['SCAN', cursor, 'MATCH', pattern, 'COUNT', '500']);
    cursor = String(next);
    keys.push(...batch.map(String));
  } while (cursor !== '0' && keys.length < 200);
  return keys;
}

// #region NM2:SOAP-INS-03 secure
// The pattern may only name the caller's own queue, and the checksum is one exact key (EXISTS) of the documented shape.
async function labelQueues(r, ns, partner, pattern) {
  const own = `${partner.carrierCode}:*`;
  if (pattern !== undefined && pattern !== own) throw fault('Client', `pattern selects your queue: ${own}.`);
  return scanAll(r, `${ns}:labelq:${partner.carrierCode}:*`);
}

async function checksumMatches(r, ns, partner, queue, position, checksum) {
  if (queue !== partner.carrierCode || !/^[0-9]{2}$/.test(position) || !/^[A-Z0-9]{8}$/.test(checksum || '')) return false;
  return Number(await r.sendCommand(['EXISTS', `${ns}:labelck:${queue}:${position}:${checksum}`])) === 1;
}
// #endregion

const labelNs = (req) => req.inst.conn.drops.ns.split(':drop:')[0];

async function hashOf(r, key) {
  const flat = await r.sendCommand(['HGETALL', key]);
  const doc = {};
  for (let i = 0; Array.isArray(flat) && i < flat.length; i += 2) doc[String(flat[i])] = String(flat[i + 1]);
  return doc;
}

function carrierOnly(partner) {
  if (!partner.carrierCode || partner.role !== 'carrier') throw fault('Client', 'This operation is for carrier accounts.');
}

async function ListLabelQueues(req, partner, op) {
  carrierOnly(partner);
  const pattern = X.child(op, 'pattern') ? X.textOf(X.child(op, 'pattern')).trim() : undefined;
  const r = await req.inst.dropsClient();
  const v = vuln(req, 'SOAP-INS-03');
  const keys = v ? await v.labelQueues(r, labelNs(req), partner, pattern) : await labelQueues(r, labelNs(req), partner, pattern);
  const labels = [];
  for (const key of keys.sort().slice(0, 100)) {
    const h = await hashOf(r, key);
    if (h.queue) labels.push({ queue: h.queue, position: h.position, ra: h.ra, status: h.status });
  }
  return `      <count>${labels.length}</count>\n${X.toXml('label', labels)}`;
}

async function PeekLabel(req, partner, op) {
  carrierOnly(partner);
  const queue = text(op, 'queue', { max: 24 });
  const position = text(op, 'position', { max: 8 });
  const checksum = text(op, 'checksum', { max: 80 });
  const r = await req.inst.dropsClient();
  const v = vuln(req, 'SOAP-INS-03');
  const ok = v ? await v.checksumMatches(r, labelNs(req), partner, queue, position, checksum)
    : await checksumMatches(r, labelNs(req), partner, queue, position, checksum);
  if (!ok) throw fault('Client', 'No queued label matches that checksum.');
  return X.toXml('label', { queue, position, status: 'ready to reprint', reprint: '/returns/labels/reprint' });
}

// ------------------------------------------------------------------ SOAP-INS-04: seller sync (CouchDB)
const LISTING_OUT = (d) => ({ id: d._id, sku: d.sku, title: d.title, seller: d.seller_id, status: d.status, price: d.price,
  integration: d.integration_id || null });

// #region NM2:SOAP-INS-04 secure
// Criteria are status and sku, text compared with $eq; the seller scope is set last. The events search takes status
// only, and kind and the caller's seller id are set after it.
async function pullListings(couch, partner, criteria) {
  const selector = { type: 'listing' };
  for (const el of criteria ? criteria.children : []) {
    if (!['status', 'sku'].includes(el.name) || el.children.length || Object.keys(el.attrs).length) throw fault('Client', 'Criteria: status or sku.');
    const t = el.text.trim();
    if (!t || t.length > 20) throw fault('Client', `${el.name} is not valid.`);
    selector[el.name] = { $eq: t };
  }
  selector.seller_id = { $eq: partner.sellerId };
  const out = await couch.post(`/${couch.db}/_find`, { selector, limit: 50 });
  return out.docs || [];
}

async function integrationEvents(couch, integration, seller, filter) {
  const f = filter === undefined ? {} : filter;
  if (!f || typeof f !== 'object' || Array.isArray(f) || Object.keys(f).some((k) => k !== 'status')) {
    throw new TypeError('filter takes status.');
  }
  const selector = { type: 'integration_event', integration_id: { $eq: integration._id } };
  if (f.status !== undefined) {
    if (!['delivered', 'retrying'].includes(f.status)) throw new TypeError('status is delivered or retrying.');
    selector.status = { $eq: f.status };
  }
  Object.assign(selector, { kind: 'delivery', seller_id: { $eq: seller.sellerId } });
  const out = await couch.post(`/${couch.db}/_partition/${encodeURIComponent(integration.seller_id)}/_find`, { selector, limit: 50 });
  return out.docs || [];
}
// #endregion

async function PullListings(req, partner, op) {
  sellerOnly(partner);
  const v = vuln(req, 'SOAP-INS-04');
  let docs;
  try {
    docs = v ? await v.pullListings(req.inst.couch, partner, X.child(op, 'criteria')) : await pullListings(req.inst.couch, partner, X.child(op, 'criteria'));
  } catch (e) {
    rethrow(e, 'The listings could not be read.');
  }
  return `      <count>${docs.length}</count>\n${X.toXml('listing', docs.map(LISTING_OUT))}`;
}

// ------------------------------------------------------------------ the two services
function respond(res, version, ns, opName, inner) {
  const env = version === '1.2' ? X.NS.soap12 : X.NS.soap11;
  res.status(200).type(version === '1.2' ? 'application/soap+xml; charset=utf-8' : 'text/xml; charset=utf-8').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<soap:Envelope xmlns:soap="${env}" xmlns:xsi="${X.NS.xsi}">\n  <soap:Body>\n`
    + `    <${opName}Response xmlns="${ns}">\n${inner}    </${opName}Response>\n  </soap:Body>\n</soap:Envelope>\n`);
}

function operationOf(req, env, namespaces) {
  let action;
  if (env.version === '1.1') {
    const h = req.get('SOAPAction');
    if (h !== undefined) action = h.trim().replace(/^"(.*)"$/, '$1');
  } else {
    const m = /;\s*action\s*=\s*"?([^";]*)"?/i.exec(req.get('Content-Type') || '');
    if (m) action = m[1].trim();
  }
  if (!namespaces.includes(env.op.uri)) throw fault('Client', `The operation element must be in the namespace ${namespaces[0]}.`);
  if (action) {
    const ns = namespaces.find((n) => action.startsWith(`${n}#`));
    if (!ns) throw fault('Client', `Unknown action: send ${namespaces[0]}#<Operation>.`);
    if (action.slice(ns.length + 1) !== env.op.name) throw fault('Client', 'The action does not match the operation in the Body.');
  }
  return env.op.name;
}

function service({ path, namespaces, operations, wsdlFor, consoleHeader }) {
  const address = (req) => `${req.protocol}://${req.get('host')}${path}`;
  router.get(path, (req, res) => {
    if (Object.hasOwn(req.query, 'wsdl')) return res.type('text/xml; charset=utf-8').send(wsdlFor(address(req), req.query.wsdl));
    return res.status(405).set('Allow', 'POST').type('text/plain').send('Send SOAP requests with POST. The service description is at ?wsdl.\n');
  });
  router.post(path, express.text({ type: () => true, limit: '64kb' }), async (req, res) => {
    const type = (req.get('Content-Type') || '').toLowerCase();
    let version = type.startsWith('application/soap+xml') ? '1.2' : '1.1';
    let name = null;
    try {
      if (!/^(text\/xml|application\/soap\+xml)\b/.test(type) || typeof req.body !== 'string') {
        throw fault('Client', 'Send text/xml (SOAP 1.1) or application/soap+xml (SOAP 1.2).');
      }
      const env = X.envelope(req);
      version = env.version;
      name = operationOf(req, env, namespaces);
      if (!Object.hasOwn(operations, name)) throw fault('Client', `Unknown operation ${name}. The operations are listed in the WSDL.`);
      const partner = await authenticate(req, env.header, { consoleHeader });
      const inner = await operations[name](req, partner, env.op, version);
      return respond(res, version, env.op.uri, name, inner);
    } catch (e) {
      const status = (code) => (version === '1.2' && code === 'Client' ? 400 : 500);
      if (e instanceof X.SoapFault) return X.fault(res, version, e.code, e.message, status(e.code));
      if (e.name === 'MongoServerError') return X.fault(res, version, 'Server', 'The request could not be processed.', 500);
      console.error(`soap ${name || '?'}: ${e.name}`);
      return X.fault(res, version, 'Server', 'Internal error.', 500);
    }
  });
}

service({
  path: '/soap/ReturnsService', namespaces: [W.RETURNS_NS, `${W.RETURNS_NS}:ops`], consoleHeader: true,
  operations: { FindReturns, ValidateReturnLabel, ReprintLabel, CheckListingSku, ReleaseConsignment, ApproveRefund, ListLabelQueues,
    PeekLabel, SetNotificationRule, IssueOpsTicket, RunReturnsAnalytics },
  wsdlFor: (address, part) => (part === 'ops' ? W.opsWsdl(address) : W.returnsWsdl(address)),
});
service({ path: '/soap/SellerSyncService', namespaces: [W.SYNC_NS], operations: { PullListings }, wsdlFor: (address) => W.syncWsdl(address) });

module.exports = router;
module.exports.ruleMatchesFor = async (req, partner) => {
  const rule = await req.db.collection('notification_rules').findOne({ partner: partner.username }, opts());
  if (!rule) return null;
  const v = vuln(req, 'SOAP-INS-01');
  let matches;
  try {
    matches = v ? await v.ruleMatches(req.db, partner, rule.match || {}, opts()) : await ruleMatches(req.db, partner, rule.match || {});
  } catch (e) {
    if (e.name !== 'MongoServerError') throw e;
    matches = false;
  }
  return { name: rule.name, matches };
};
module.exports.opsTicket = opsTicket;
module.exports.labelNs = labelNs;
module.exports.hashOf = hashOf;
module.exports.integrationEvents = (req, integration, seller, filter) => {
  const v = vuln(req, 'SOAP-INS-04');
  return v ? v.integrationEvents(req.inst.couch, integration, seller, filter) : integrationEvents(req.inst.couch, integration, seller, filter);
};
module.exports.secure = { consoleSession, findReturns, validateLabel, listingTaken, saveRule, ruleMatches, opsAccount, pipelineOf,
  labelQueues, checksumMatches, pullListings, integrationEvents };
