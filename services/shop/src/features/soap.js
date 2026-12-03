'use strict';
// The partner fulfilment service (SOAP), POST /soap/FulfilmentService, WSDL at /soap/FulfilmentService?wsdl.
// Carriers and fulfilled-by-NexaMart2 sellers integrate with it. Labs SOAP-01 to SOAP-08.
//
// One address takes SOAP 1.1 (text/xml, SOAPAction header) and SOAP 1.2 (application/soap+xml; action=…). The
// operation is the SOAPAction (or the 1.2 action parameter) when one is sent, otherwise the Body's element. Every
// request carries a WS-Security UsernameToken (PasswordText) for a partner account in the Header. The XML parser
// refuses any document type declaration (see src/soap/xml.js).
const express = require('express');
const crypto = require('crypto');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const { search } = require('../db');
const X = require('../soap/xml');
const { wsdl } = require('../soap/wsdl');

const router = express.Router();
const PATH = '/soap/FulfilmentService';
const ACTION = 'urn:nexamart2:fulfilment:2019#';
const opts = () => ({ maxTimeMS: config.maxQueryMs });
const SHIPMENT = { delivery: 0 };
const TRACKING_RE = /^1Z[A-Z0-9]{10}$/;
const fault = (code, message) => new X.SoapFault(code, message);

// ------------------------------------------------------------------ helpers
function text(el, name, { required = true, max = 60, pattern, label = name } = {}) {
  const c = X.child(el, name);
  const t = X.textOf(c).trim();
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

function carrierOnly(partner) {
  if (!partner.carrierCode) throw fault('Client', 'This operation is for carrier accounts.');
}

const shipmentOut = (s) => ({
  trackingNumber: s.trackingNumber, orderNumber: s.orderNumber, carrier: s.carrier, status: s.status,
  recipient: s.recipient ? { name: s.recipient.name, region: s.recipient.region, city: s.recipient.city } : null,
  shippedOn: s.shippedOn, value: typeof s.valueCents === 'number' ? (s.valueCents / 100).toFixed(2) : null,
});

// A criterion of the documented kind: text with op eq (default), gte, lte, or in (a comma-separated list).
function criterion(el, { max = 40, pattern } = {}) {
  if (el.children.length || X.isNil(el)) throw fault('Client', `${el.name} takes a text value.`);
  const op = el.attrs.op || 'eq';
  if (!['eq', 'gte', 'lte', 'in'].includes(op)) throw fault('Client', 'op may be eq, gte, lte or in.');
  const values = (op === 'in' ? el.text.split(',') : [el.text]).map((s) => s.trim());
  if (!values.length || values.length > 10 || values.some((v) => !v || v.length > max || (pattern && !pattern.test(v)))) {
    throw fault('Client', `${el.name} is not valid.`);
  }
  return op === 'in' ? { $in: values } : { [`$${op}`]: values[0] };
}

// ------------------------------------------------------------------ WS-Security (SOAP-02)
// #region NM2:SOAP-02 secure
// Username and Password are read as text only (attributes and child elements are not values), the account is found
// by its exact username, and the password is compared in constant time.
async function authenticateToken(db, token) {
  const username = X.textOf(X.child(token, 'Username')).trim();
  const password = X.textOf(X.child(token, 'Password'));
  if (!username || !password || username.length > 64 || password.length > 128) return null;
  const p = await db.collection('partners').findOne({ username: { $eq: username }, active: true }, opts());
  if (!p || typeof p.wsPassword !== 'string') return null;
  const a = crypto.createHash('sha256').update(password).digest();
  const b = crypto.createHash('sha256').update(p.wsPassword).digest();
  return crypto.timingSafeEqual(a, b) ? p : null;
}
// #endregion

async function authenticate(req, header) {
  const token = X.child(X.child(header, 'Security'), 'UsernameToken');
  if (!token) throw fault('Client', 'Send a WS-Security UsernameToken (wsse:Security) in the Header.');
  const type = (X.child(token, 'Password') || { attrs: {} }).attrs.Type;
  if (type && !type.endsWith('#PasswordText')) throw fault('Client', 'Only PasswordText tokens are accepted.');
  const v = vuln(req, 'SOAP-02');
  let partner;
  try {
    partner = v ? await v.authenticate(req.db, token) : await authenticateToken(req.db, token);
  } catch (e) {
    if (e.name !== 'MongoServerError') throw e;
    partner = null;
  }
  if (!partner) throw fault('Client', 'The partner credentials were not accepted.');
  await observe(req, { feature: 'soap.auth', ids: [partner._id], actor: partnerActor(partner) });
  return partner;
}

// ------------------------------------------------------------------ SOAP-01: FindShipments
const CRITERIA = { status: 'status', shippedOn: 'shippedOn', region: 'recipient.region' };

// #region NM2:SOAP-01 secure
// Only the documented criteria, each a text value with a documented op; carrier may only name the caller's own
// carrier, and the carrier scope is set last with $eq, so no criterion can replace it.
async function findShipments(db, partner, criteria) {
  const filter = {};
  for (const el of criteria ? criteria.children : []) {
    if (el.name === 'carrier') {
      if (el.children.length || (el.attrs.op && el.attrs.op !== 'eq') || el.text.trim() !== partner.carrierCode) {
        throw fault('Client', 'You can only search your own shipments.');
      }
      continue;
    }
    if (!Object.hasOwn(CRITERIA, el.name)) throw fault('Client', `Unknown criterion ${el.name}: use carrier, status, shippedOn or region.`);
    filter[CRITERIA[el.name]] = criterion(el);
  }
  filter.carrier = { $eq: partner.carrierCode };
  return db.collection('shipments').find(filter, { projection: SHIPMENT, ...opts() }).sort({ shippedOn: -1 }).limit(50).toArray();
}
// #endregion

async function FindShipments(req, partner, op) {
  carrierOnly(partner);
  const criteria = X.child(op, 'criteria');
  const v = vuln(req, 'SOAP-01');
  const docs = v ? await v.findShipments(req.db, partner, criteria, { projection: SHIPMENT, ...opts() })
    : await findShipments(req.db, partner, criteria);
  await observe(req, { feature: 'soap.shipments.find', ids: docs.map((d) => d._id), actor: partnerActor(partner) });
  return `      <count>${docs.length}</count>\n${X.toXml('shipment', docs.map(shipmentOut))}`;
}

// ------------------------------------------------------------------ SOAP-03: TrackShipment (and the 2019 action)
// #region NM2:SOAP-03 secure
// TrackShipment takes a tracking number of the documented shape and finds it among the caller's own carrier's
// shipments. The 2019 kit's TrackShipmentV1 action is withdrawn: it is refused, not routed.
async function trackShipment(db, partner, op) {
  const tn = text(op, 'trackingNumber', { max: 12, pattern: TRACKING_RE });
  return db.collection('shipments').findOne({ trackingNumber: { $eq: tn }, carrier: { $eq: partner.carrierCode } }, { projection: SHIPMENT, ...opts() });
}

function trackV1() {
  throw fault('Client', 'TrackShipmentV1 was withdrawn with the 2019 partner kit. Use TrackShipment.');
}
// #endregion

async function TrackShipment(req, partner, op) {
  carrierOnly(partner);
  const doc = await trackShipment(req.db, partner, op);
  await observe(req, { feature: 'soap.shipments.track', ids: doc ? [doc._id] : [], actor: partnerActor(partner) });
  if (!doc) throw fault('Client', 'None of your shipments has that tracking number.');
  return X.toXml('shipment', shipmentOut(doc));
}

async function TrackShipmentV1(req, partner, op) {
  const v = vuln(req, 'SOAP-03');
  if (!v) trackV1();
  if (!X.child(op, 'trackingNumber') || !X.child(op, 'recipient')) {
    throw fault('Client', 'TrackShipmentV1 takes trackingNumber and recipient (the name on the parcel).');
  }
  const doc = await v.trackV1(req.db, op, { projection: SHIPMENT, ...opts() });
  await observe(req, { feature: 'soap.shipments.track', ids: doc ? [doc._id] : [], actor: partnerActor(partner) });
  if (!doc) throw fault('Client', 'No shipment matches that tracking number and recipient.');
  return X.toXml('shipment', shipmentOut(doc));
}

// ------------------------------------------------------------------ SOAP-04: GetBrandFeed (Redis Query Engine)
// #region NM2:SOAP-04 secure
// The brand is a query parameter (PARAMS), so none of its characters is query syntax, whatever the XML decoded.
async function brandFeed(client, brand) {
  return client.sendCommand(['FT.SEARCH', 'nm2:idx:catalog', '@status:{published} @audience:{consumer} @brand:{$brand}',
    'PARAMS', '2', 'brand', brand, 'LIMIT', '0', '50', 'DIALECT', '2']);
}
// #endregion

function parseSearch(reply) {
  const out = [];
  for (let i = 1; Array.isArray(reply) && i < reply.length; i += 2) {
    const flat = reply[i + 1] || [];
    const doc = { key: String(reply[i]) };
    for (let j = 0; j < flat.length; j += 2) doc[String(flat[j])] = String(flat[j + 1]);
    out.push(doc);
  }
  return out;
}

async function GetBrandFeed(req, partner, op) {
  const brand = text(op, 'brand', { max: 60 });
  const client = await search();
  const v = vuln(req, 'SOAP-04');
  let reply;
  try {
    reply = v ? await v.brandFeed(client, req.body, brand) : await brandFeed(client, brand);
  } catch (e) {
    if (e instanceof X.SoapFault) throw e;
    throw fault('Server', 'The brand feed could not be built.');
  }
  const rows = parseSearch(reply);
  await observe(req, { feature: 'soap.brandfeed', ids: rows.map((r) => r.id), actor: partnerActor(partner) });
  return `      <count>${rows.length}</count>\n${X.toXml('product', rows.map((r) => ({
    sku: r.key.replace(/^nm2:prod:/, ''), name: r.name, brand: r.brand, category: r.category, status: r.status,
    price: r.price, url: r.status === 'published' && r.slug ? `/products/${r.slug}` : null,
  })))}`;
}

// ------------------------------------------------------------------ SOAP-05: SetRoutingRule, GetPickList
const REGION_RE = /^[A-Za-z-]{2,10}$/;

// #region NM2:SOAP-05 secure
// The rule's match is read as the documented text values (region, dock) and stored as a string and an integer. The
// pick list only uses stored values of those types, and the key-account guard is its own clause, so a stored rule
// can narrow the list but never widen it.
async function saveRule(db, partner, ruleEl) {
  const name = text(ruleEl, 'name', { max: 60, label: 'rule name' });
  const matchEl = X.child(ruleEl, 'match');
  const region = matchEl ? text(matchEl, 'region', { required: false, max: 10, pattern: REGION_RE }) : undefined;
  if (region === 'KEY') throw fault('Client', 'Key-account orders are routed by the Key Accounts Desk.');
  const matchDock = matchEl ? text(matchEl, 'dock', { required: false, max: 1, pattern: /^[1-6]$/ }) : undefined;
  const dock = text(ruleEl, 'dock', { max: 1, pattern: /^[1-6]$/ });
  const match = {};
  if (region) match.region = region;
  if (matchDock) match.dock = Number(matchDock);
  await db.collection('routing_rules').insertOne({ partnerId: partner._id, name, match, dock: Number(dock), createdAt: new Date() });
}

async function pickList(db, partner, rule) {
  const filter = { carrier: { $eq: partner.carrierCode } };
  const m = rule && rule.match && typeof rule.match === 'object' ? rule.match : {};
  if (typeof m.region === 'string') filter.region = { $eq: m.region };
  if (Number.isInteger(m.dock)) filter.dock = { $eq: m.dock };
  filter.$and = [{ region: { $ne: 'KEY' } }];
  return db.collection('fulfilment_queue').find(filter, opts()).limit(100).toArray();
}
// #endregion

async function SetRoutingRule(req, partner, op) {
  carrierOnly(partner);
  const ruleEl = X.child(op, 'rule');
  if (!ruleEl) throw fault('Client', 'rule is required.');
  const v = vuln(req, 'SOAP-05');
  if (v) await v.saveRule(req.db, partner, ruleEl);
  else await saveRule(req.db, partner, ruleEl);
  return '      <saved>true</saved>\n      <note>GetPickList uses your most recent rule.</note>\n';
}

async function GetPickList(req, partner) {
  carrierOnly(partner);
  const rule = await req.db.collection('routing_rules').find({ partnerId: partner._id }).sort({ createdAt: -1, _id: -1 }).limit(1).next();
  const v = vuln(req, 'SOAP-05');
  const rows = v ? await v.pickList(req.db, partner, rule, opts()) : await pickList(req.db, partner, rule);
  await observe(req, { feature: 'soap.picklist', ids: rows.map((r) => r._id), actor: partnerActor(partner) });
  return `      <rule>${X.escape(rule ? rule.name : 'none')}</rule>\n      <count>${rows.length}</count>\n${X.toXml('order', rows.map((r) => ({
    orderNumber: r.orderNumber, region: r.region, dock: r.dock, customerName: r.customerName, company: r.company || null,
    items: { item: r.items || [] }, value: typeof r.valueCents === 'number' ? (r.valueCents / 100).toFixed(2) : null, priority: r.priority,
  })))}`;
}

// ------------------------------------------------------------------ SOAP-06: RunCarrierReport
const REPORT_FIELDS = { status: 'status', region: 'recipient.region', shippedOn: 'shippedOn' };
const REPORT_SORT = { status: '_id', region: '_id', shippedOn: '_id', shipments: 'shipments', valueCents: 'valueCents' };

// #region NM2:SOAP-06 secure
// Only the documented stage types are built, from fixed field names and an integer limit; any other type is
// refused, so no request text names a stage, a collection or a field path.
async function carrierReport(db, partner, stagesEl) {
  const pipeline = [{ $match: { carrier: { $eq: partner.carrierCode } } }, { $unset: 'delivery' }];
  for (const st of X.children(stagesEl, 'stage')) {
    const type = text(st, 'type', { max: 10, label: 'stage type' });
    if (type === 'group') {
      const field = text(st, 'field', { max: 12 });
      if (!Object.hasOwn(REPORT_FIELDS, field)) throw fault('Client', 'group field may be status, region or shippedOn.');
      pipeline.push({ $group: { _id: `$${REPORT_FIELDS[field]}`, shipments: { $sum: 1 }, valueCents: { $sum: '$valueCents' } } });
    } else if (type === 'sort') {
      const field = text(st, 'field', { max: 12 });
      if (!Object.hasOwn(REPORT_SORT, field)) throw fault('Client', 'sort field may be status, region, shippedOn, shipments or valueCents.');
      pipeline.push({ $sort: { [REPORT_SORT[field]]: text(st, 'order', { required: false, max: 4 }) === 'desc' ? -1 : 1 } });
    } else if (type === 'limit') {
      pipeline.push({ $limit: Number(text(st, 'value', { max: 3, pattern: /^[1-9][0-9]?$|^100$/, label: 'limit value' })) });
    } else {
      throw fault('Client', 'stage type may be group, sort or limit.');
    }
  }
  pipeline.push({ $limit: 200 });
  return db.collection('shipments').aggregate(pipeline, opts()).toArray();
}
// #endregion

async function RunCarrierReport(req, partner, op) {
  carrierOnly(partner);
  const stagesEl = X.child(op, 'stages');
  const n = X.children(stagesEl, 'stage').length;
  if (n < 1 || n > 10) throw fault('Client', 'stages holds one to ten stage elements.');
  const v = vuln(req, 'SOAP-06');
  const rows = v ? await v.carrierReport(req.db, partner, stagesEl, opts()) : await carrierReport(req.db, partner, stagesEl);
  await observe(req, { feature: 'soap.report', ids: rows.map((r) => r._id).filter((id) => id !== null && id !== undefined), actor: partnerActor(partner) });
  return `      <count>${rows.length}</count>\n${X.toXml('row', rows.slice(0, 200))}`;
}

// ------------------------------------------------------------------ SOAP-07: ConfirmDelivery
// #region NM2:SOAP-07 secure
// The PIN must be six digits and is compared with $eq on the stored value; nothing from the request becomes an
// expression, so the query cannot fail on the request's account.
async function confirmDelivery(db, partner, op) {
  const tn = text(op, 'trackingNumber', { max: 12, pattern: TRACKING_RE });
  const pin = text(op, 'pin', { max: 6, pattern: /^[0-9]{6}$/ });
  return db.collection('shipments').findOne({ trackingNumber: { $eq: tn }, carrier: { $eq: partner.carrierCode },
    status: 'out for delivery', 'delivery.pin': { $eq: pin } }, opts());
}
// #endregion

async function ConfirmDelivery(req, partner, op) {
  carrierOnly(partner);
  const pin = X.textOf(X.child(op, 'pin')).trim();
  const v = vuln(req, 'SOAP-07');
  const doc = v ? await v.confirmDelivery(req.db, partner, op, opts()) : await confirmDelivery(req.db, partner, op);
  // A delivery is confirmed only by its PIN itself: a question about the PIN finds the shipment but confirms nothing.
  if (doc && doc.delivery && pin === doc.delivery.pin) {
    await req.db.collection('shipments').updateOne({ _id: doc._id, status: 'out for delivery' },
      { $set: { status: 'delivered', deliveredAt: new Date() } });
    await observe(req, { feature: 'soap.delivery.confirm', ids: [`delivery:${doc._id}`], actor: partnerActor(partner) });
  }
  return '      <received>true</received>\n';
}

// ------------------------------------------------------------------ SOAP-08: GetSettlements (CouchDB)
const STATEMENT_FIELDS = ['_id', 'seller_id', 'seller_name', 'period', 'gross', 'fees', 'net', 'orders'];
const PERIOD_RE = /^[0-9]{4}-[0-9]{2}$/;

// #region NM2:SOAP-08 secure
// The query runs inside the account's own partition with a selector built here: sellerId may only be the account's
// own id (or nil for it), and period is a YYYY-MM text value with a documented op.
async function settlements(couch, account, criteria) {
  const selector = { type: 'statement' };
  for (const el of criteria ? criteria.children : []) {
    if (el.name === 'sellerId') {
      const own = !el.children.length && (!el.attrs.op || el.attrs.op === 'eq') && (X.isNil(el) || el.text.trim() === account.sellerId);
      if (!own) throw fault('Client', 'You can only read your own settlements.');
    } else if (el.name === 'period') {
      if (el.attrs.op === 'in') throw fault('Client', 'period takes op eq, gte or lte.');
      selector.period = criterion(el, { max: 7, pattern: PERIOD_RE });
    } else {
      throw fault('Client', `Unknown criterion ${el.name}: use sellerId or period.`);
    }
  }
  return couch.post(`/${couch.db}/_partition/${encodeURIComponent(account.sellerId)}/_find`, { selector, fields: STATEMENT_FIELDS, limit: 100 });
}
// #endregion

async function GetSettlements(req, partner, op) {
  if (partner.role !== 'seller' || !partner.sellerId) throw fault('Client', 'Settlements are for seller accounts.');
  const criteria = X.child(op, 'criteria');
  const v = vuln(req, 'SOAP-08');
  let out;
  try {
    out = v ? await v.settlements(req.inst.couch, partner, criteria, STATEMENT_FIELDS) : await settlements(req.inst.couch, partner, criteria);
  } catch (e) {
    if (e instanceof X.SoapFault) throw e;
    if (e.status === 502) throw fault('Server', 'The settlements could not be read.');
    throw e;
  }
  const docs = (out && out.docs) || [];
  await observe(req, { feature: 'soap.settlements', ids: docs.map((d) => d._id).filter(Boolean), actor: partnerActor(partner) });
  return `      <count>${docs.length}</count>\n${X.toXml('statement', docs.map((d) => ({
    id: d._id, sellerId: d.seller_id, seller: d.seller_name, period: d.period, gross: d.gross, fees: d.fees, net: d.net, orders: d.orders,
  })))}`;
}

// ------------------------------------------------------------------ the endpoint
const OPERATIONS = { FindShipments, TrackShipment, TrackShipmentV1, GetBrandFeed, SetRoutingRule, GetPickList, RunCarrierReport, ConfirmDelivery, GetSettlements };

function operationOf(req, env) {
  let action;
  if (env.version === '1.1') {
    const h = req.get('SOAPAction');
    if (h !== undefined) action = h.trim().replace(/^"(.*)"$/, '$1');
  } else {
    const m = /;\s*action\s*=\s*"?([^";]*)"?/i.exec(req.get('Content-Type') || '');
    if (m) action = m[1].trim();
  }
  if (env.op.uri !== X.NS.svc) throw fault('Client', `The operation element must be in the namespace ${X.NS.svc}.`);
  const body = env.op.name;
  if (!action) return body;
  if (!action.startsWith(ACTION)) throw fault('Client', `Unknown action: send ${ACTION}<Operation>.`);
  const name = action.slice(ACTION.length);
  if (name !== body && !(name === 'TrackShipmentV1' && body === 'TrackShipment')) throw fault('Client', 'The action does not match the operation in the Body.');
  return name;
}

const address = (req) => `${req.protocol}://${req.get('host')}${PATH}`;

router.get(PATH, (req, res) => {
  if (Object.hasOwn(req.query, 'wsdl')) return res.type('text/xml; charset=utf-8').send(wsdl(address(req)));
  return res.status(405).set('Allow', 'POST').type('text/plain')
    .send('Send SOAP requests with POST. The service description is at ?wsdl.\n');
});

router.post(PATH, express.text({ type: () => true, limit: '64kb' }), async (req, res) => {
  const type = (req.get('Content-Type') || '').toLowerCase();
  let version = type.startsWith('application/soap+xml') ? '1.2' : '1.1';
  let name = null;
  try {
    if (!/^(text\/xml|application\/soap\+xml)\b/.test(type) || typeof req.body !== 'string') {
      throw fault('Client', 'Send text/xml (SOAP 1.1) or application/soap+xml (SOAP 1.2).');
    }
    const env = X.envelope(req);
    version = env.version;
    name = operationOf(req, env);
    if (!Object.hasOwn(OPERATIONS, name)) throw fault('Client', `Unknown operation ${name}. The operations are listed in the WSDL.`);
    if (name === 'GetSettlements' && version !== '1.2') throw fault('Client', 'GetSettlements is on the SOAP 1.2 binding only (application/soap+xml).');
    const partner = await authenticate(req, env.header);
    const inner = await OPERATIONS[name](req, partner, env.op);
    return X.respond(res, version, name, inner);
  } catch (e) {
    const status = (code) => (version === '1.2' && code === 'Client' ? 400 : 500);
    if (e instanceof X.SoapFault) return X.fault(res, version, e.code, e.message, status(e.code));
    if (e.name === 'MongoServerError') return X.fault(res, version, 'Server', 'The request could not be processed.', 500);
    console.error(`soap ${name || '?'}: ${e.name}`);
    return X.fault(res, version, 'Server', 'Internal error.', 500);
  }
});

module.exports = router;
module.exports.secure = { authenticateToken, findShipments, trackShipment, trackV1, brandFeed, saveRule, pickList, carrierReport, confirmDelivery, settlements };
