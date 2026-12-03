'use strict';
// The partner SOAP service (labs SOAP-01 to SOAP-08): the XML parser never reads a DTD and decodes character
// references and CDATA; the secure implementations read text values only and keep their scopes; the partner kit's
// mapper (used by the vulnerable builds only) turns op attributes into operators.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongodb');
const { fakeDb } = require('./helpers');
const X = require('../src/soap/xml');
const { wsdl } = require('../src/soap/wsdl');
const soap = require('../src/features/soap').secure;

const fault = (p) => assert.rejects(p, X.SoapFault);
const el = (xml) => X.parse(`<r xmlns:xsi="${X.NS.xsi}" xmlns:xsd="http://www.w3.org/2001/XMLSchema">${xml}</r>`);
const SWIFT = { _id: new ObjectId(), username: 'swiftship', carrierCode: 'SWIFT', role: 'carrier', wsPassword: 'Swiftship-2026' };
const TN = '1Z86Z9XJVQJ6';

test('the XML parser refuses any document type declaration, so no DTD or external entity is read', () => {
  const docs = [
    '<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>',
    '<!DOCTYPE r SYSTEM "http://127.0.0.1:9/r.dtd"><r/>',
    '<!DOCTYPE r [<!ENTITY a "aaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><r>&b;</r>',
    '<?xml version="1.0"?>\n<!DOCTYPE soap:Envelope><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"/>',
  ];
  for (const d of docs) assert.throws(() => X.parse(d), (e) => e instanceof X.SoapFault && /Document type/.test(e.message));
  assert.throws(() => X.parse('<r>&undeclared;</r>'), X.SoapFault);
  assert.throws(() => X.parse('<r><a></r>'), X.SoapFault);
});

test('character references and CDATA sections decode as XML defines them', () => {
  const r = el('<a>Optiq&#x7D; &#124; &#x40;</a><b><![CDATA[x} | @y]]></b><c>&lt;&amp;&gt;</c>');
  assert.equal(X.child(r, 'a').text, 'Optiq} | @');
  assert.equal(X.child(r, 'b').text, 'x} | @y');
  assert.equal(X.child(r, 'c').text, '<&>');
});

test('the partner kit mapper: op attributes, xsi:nil, xsi:type and item lists', () => {
  const r = el('<c op="ne">SWIFT</c><n op="gt" xsi:nil="true"/><i xsi:type="xsd:int">3</i><in op="in">a, b</in>'
    + '<l><item>a</item><item>b</item></l><o><x>1</x><x>2</x><y>3</y></o><__proto__>p</__proto__>');
  assert.deepEqual(X.toValue(X.child(r, 'c')), { $ne: 'SWIFT' });
  assert.deepEqual(X.toValue(X.child(r, 'n')), { $gt: null });
  assert.equal(X.toValue(X.child(r, 'i')), 3);
  assert.deepEqual(X.toValue(X.child(r, 'in')), { $in: ['a', 'b'] });
  assert.deepEqual(X.toValue(X.child(r, 'l')), ['a', 'b']);
  assert.deepEqual(X.toValue(X.child(r, 'o')), { x: ['1', '2'], y: '3' });
  const obj = X.toObject(r);
  assert.equal(Object.getPrototypeOf(obj), Object.prototype);
  assert.ok(Object.hasOwn(obj, '__proto__'));
});

test('the WSDL lists eight operations; GetSettlements is on the SOAP 1.2 binding only', () => {
  const doc = X.parse(wsdl('http://127.0.0.1:8680/soap/FulfilmentService'));
  const ops = (e) => X.children(e, 'operation').map((o) => o.attrs.name);
  const binding = (name) => X.children(doc, 'binding').find((b) => b.attrs.name === name);
  assert.equal(ops(X.child(doc, 'portType')).length, 8);
  assert.ok(!ops(binding('FulfilmentSoap11')).includes('GetSettlements'));
  assert.ok(ops(binding('FulfilmentSoap12')).includes('GetSettlements'));
  assert.ok(!ops(X.child(doc, 'portType')).includes('TrackShipmentV1'));
});

test('SOAP-01: only documented criteria and ops, as text; the carrier scope is set last with $eq', async () => {
  const db = fakeDb();
  await fault(soap.findShipments(db, SWIFT, el('<carrier op="ne">SWIFT</carrier>')));
  await fault(soap.findShipments(db, SWIFT, el('<carrier>PWING</carrier>')));
  await fault(soap.findShipments(db, SWIFT, el('<status op="regex">.*</status>')));
  await fault(soap.findShipments(db, SWIFT, el('<status><a>1</a></status>')));
  await fault(soap.findShipments(db, SWIFT, el('<partner>x</partner>')));
  await soap.findShipments(db, SWIFT, el('<carrier>SWIFT</carrier><status op="in">in transit,delivered</status><region>EU</region>'));
  assert.deepEqual(db.calls[0].filter, { status: { $in: ['in transit', 'delivered'] }, 'recipient.region': { $eq: 'EU' }, carrier: { $eq: 'SWIFT' } });
  assert.deepEqual(db.calls[0].opts.projection, { delivery: 0 });
});

test('SOAP-02: the token is read as text, the account found with $eq and the password compared by the shop', async () => {
  const db = fakeDb(SWIFT);
  assert.equal(await soap.authenticateToken(db, el('<Username>nm2-ops</Username><Password op="ne">x</Password>')), null);
  assert.deepEqual(db.calls[0].filter, { username: { $eq: 'nm2-ops' }, active: true });
  assert.equal(await soap.authenticateToken(db, el('<Username>swiftship</Username><Password><a>1</a></Password>')), null);
  assert.equal(await soap.authenticateToken(db, el('<Username>swiftship</Username><Password>wrong</Password>')), null);
  assert.equal(await soap.authenticateToken(db, el('<Username>swiftship</Username><Password>Swiftship-2026</Password>')), SWIFT);
});

test('SOAP-03: TrackShipmentV1 is refused; TrackShipment takes a tracking number and stays in your carrier', async () => {
  const db = fakeDb();
  assert.throws(() => soap.trackV1(), (e) => e instanceof X.SoapFault && /withdrawn/.test(e.message));
  await fault(soap.trackShipment(db, SWIFT, el('<trackingNumber op="ne">x</trackingNumber>')));
  await soap.trackShipment(db, SWIFT, el(`<trackingNumber>${TN}</trackingNumber>`));
  assert.deepEqual(db.calls[0].filter, { trackingNumber: { $eq: TN }, carrier: { $eq: 'SWIFT' } });
});

test('SOAP-04: the brand is a query parameter, whatever characters it decoded to', async () => {
  const sent = [];
  const client = { sendCommand: async (cmd) => { sent.push(cmd); return [0]; } };
  await soap.brandFeed(client, 'Optiq} | @status:{upcoming');
  assert.deepEqual(sent[0].slice(0, 7), ['FT.SEARCH', 'nm2:idx:catalog', '@status:{published} @audience:{consumer} @brand:{$brand}',
    'PARAMS', '2', 'brand', 'Optiq} | @status:{upcoming']);
});

test('SOAP-05: a rule is stored as text; the pick list ignores stored operators and keeps its guard', async () => {
  const db = fakeDb();
  await fault(soap.saveRule(db, SWIFT, el('<name>Key</name><match><region>KEY</region></match><dock>3</dock>')));
  await soap.saveRule(db, SWIFT, el('<name>Not EU</name><match><region op="ne">EU</region></match><dock>3</dock>'));
  assert.deepEqual(db.calls.at(-1).doc.match, { region: 'EU' });
  await soap.pickList(db, SWIFT, { match: { region: { $ne: 'EU' } } });
  assert.deepEqual(db.calls.at(-1).filter, { carrier: { $eq: 'SWIFT' }, $and: [{ region: { $ne: 'KEY' } }] });
  await soap.pickList(db, SWIFT, { match: { region: 'KEY' } });
  assert.deepEqual(db.calls.at(-1).filter, { carrier: { $eq: 'SWIFT' }, region: { $eq: 'KEY' }, $and: [{ region: { $ne: 'KEY' } }] });
});

test('SOAP-06: only group, sort and limit stages are built', async () => {
  const db = fakeDb();
  await fault(soap.carrierReport(db, SWIFT, el('<stage><type>unionWith</type><value>partners</value></stage>')));
  await fault(soap.carrierReport(db, SWIFT, el('<stage><type>group</type><field>$wsPassword</field></stage>')));
  await fault(soap.carrierReport(db, SWIFT, el('<stage><type>limit</type><value>1e9</value></stage>')));
  await soap.carrierReport(db, SWIFT, el('<stage><type>group</type><field>region</field></stage><stage><type>limit</type><value>3</value></stage>'));
  assert.deepEqual(db.calls.at(-1).pipeline, [{ $match: { carrier: { $eq: 'SWIFT' } } }, { $unset: 'delivery' },
    { $group: { _id: '$recipient.region', shipments: { $sum: 1 }, valueCents: { $sum: '$valueCents' } } }, { $limit: 3 }, { $limit: 200 }]);
});

test('SOAP-07: the PIN is six digits compared with $eq; nothing becomes an expression', async () => {
  const db = fakeDb();
  await fault(soap.confirmDelivery(db, SWIFT, el(`<trackingNumber>${TN}</trackingNumber><pin op="cond"><if>1</if></pin>`)));
  await fault(soap.confirmDelivery(db, SWIFT, el(`<trackingNumber>${TN}</trackingNumber><pin>12345</pin>`)));
  await soap.confirmDelivery(db, SWIFT, el(`<trackingNumber>${TN}</trackingNumber><pin>012345</pin>`));
  assert.deepEqual(db.calls.at(-1).filter, { trackingNumber: { $eq: TN }, carrier: { $eq: 'SWIFT' }, status: 'out for delivery', 'delivery.pin': { $eq: '012345' } });
});

test('SOAP-08: settlements stay in the seller partition; sellerId may only be your own', async () => {
  const posts = [];
  const couch = { db: 'nm2_sellerhub_soap08', post: async (path, body) => { posts.push({ path, body }); return { docs: [] }; } };
  const erp = { sellerId: 'S-1043' };
  await fault(soap.settlements(couch, erp, el('<sellerId op="gt" xsi:nil="true"/>')));
  await fault(soap.settlements(couch, erp, el('<sellerId>S-1187</sellerId>')));
  await fault(soap.settlements(couch, erp, el('<period op="in">2026-01,2026-02</period>')));
  await fault(soap.settlements(couch, erp, el('<seller_id>S-1187</seller_id>')));
  await soap.settlements(couch, erp, el('<sellerId xsi:nil="true"/><period op="gte">2026-01</period>'));
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, '/nm2_sellerhub_soap08/_partition/S-1043/_find');
  assert.deepEqual(posts[0].body.selector, { type: 'statement', period: { $gte: '2026-01' } });
});
