'use strict';
// The Very Hard and Insane SOAP labs (SOAP-VH-01 … SOAP-INS-04): the secure implementations read text values only,
// check element names and namespaces, compare secrets in the shop and keep their scopes; the vulnerable ones map the
// XML with the partner kit's mapper or put the input into JavaScript, globs and selectors (the deliberate flaws).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongodb');
const { fakeDb } = require('./helpers');
const X = require('../src/soap/xml');
const W = require('../src/soap/wsdl-returns');

process.env.NEXAMART2_BUILD = 'vulnerable';
const returns = require('../src/features/soap-returns').secure;
const VULN = require('../src/vulnerable');

const fault = (p) => assert.rejects(p, X.SoapFault);
const el = (xml) => X.parse(`<r xmlns="${W.RETURNS_NS}" xmlns:x="urn:x">${xml}</r>`);
const SWIFT = { _id: new ObjectId(), username: 'swiftship', carrierCode: 'SWIFT', role: 'carrier' };
const ERP = { _id: new ObjectId(), username: 'copperleaf-erp', role: 'seller', sellerId: 'S-1043' };
const fakeRedis = () => {
  const sent = [];
  return { sent, sendCommand: async (cmd) => { sent.push(cmd); return cmd[0] === 'SCAN' ? ['0', []] : 0; } };
};
const fakeCouch = () => {
  const sent = [];
  return { sent, db: 'nm2_sellerhub_x', post: async (path, body) => { sent.push({ path, body }); return { docs: [] }; } };
};

test('the returns WSDL documents its operations, imports the operations part and describes the console header', () => {
  const doc = W.returnsWsdl('http://shop/soap/ReturnsService');
  for (const op of Object.keys(W.RETURNS_OPS)) assert.match(doc, new RegExp(`<wsdl:operation name="${op}">`));
  assert.match(doc, /location="http:\/\/shop\/soap\/ReturnsService\?wsdl=ops"/);
  assert.match(doc, /name="ConsoleSession"/);
  assert.doesNotMatch(doc.split('ReturnsServiceSoap11')[1].split('</wsdl:binding>')[0], /SetNotificationRule/);
  assert.match(W.opsWsdl('x'), /IssueOpsTicket/);
  assert.match(W.syncWsdl('x'), /PullListings/);
});

test('SOAP-VH-01: criteria are documented names in the service namespace, text with eq or in, scoped last', async () => {
  const db = fakeDb();
  await fault(returns.findReturns(db, SWIFT, X.child(el('<c><x:partner x:op="ne">swiftship</x:partner></c>'), 'c')));
  await fault(returns.findReturns(db, SWIFT, X.child(el('<c><partner>keydesk</partner></c>'), 'c')));
  await fault(returns.findReturns(db, SWIFT, X.child(el('<c><status op="ne">open</status></c>'), 'c')));
  await returns.findReturns(db, SWIFT, X.child(el('<c><status op="in">open, received</status></c>'), 'c'));
  assert.deepEqual(db.calls[0].filter, { status: { $in: ['open', 'received'] }, partner: { $eq: 'swiftship' } });
  const raw = '<c xmlns:x="urn:x"><x:partner x:op="ne">swiftship</x:partner></c>';
  const v = fakeDb();
  await VULN['SOAP-VH-01'].findReturns(v, SWIFT, X.child(el('<c><x:partner x:op="ne">swiftship</x:partner></c>'), 'c'), raw, {});
  assert.deepEqual(v.calls[0].filter, { partner: { $ne: 'swiftship' } });
  await assert.rejects(VULN['SOAP-VH-01'].findReturns(v, SWIFT, null, '<partner op="ne">x</partner>', {}), RangeError);
});

test('SOAP-VH-02: the label code is a string compared with $eq, never JavaScript', async () => {
  const db = fakeDb();
  assert.equal(await returns.validateLabel(db, 'RA-KAD-0001', "' || true || '"), null);
  assert.equal(db.calls.length, 0);
  await returns.validateLabel(db, 'RA-KAD-0001', 'AB12CD34');
  assert.deepEqual(db.calls[0].filter, { raNumber: { $eq: 'RA-KAD-0001' }, labelCode: { $eq: 'AB12CD34' } });
  const v = fakeDb();
  await VULN['SOAP-VH-02'].validateLabel(v, 'RA-KAD-0001', "' || 1 || '", {});
  assert.equal(v.calls[0].filter.$where, "this.labelCode == '' || 1 || ''");
});

test('SOAP-VH-03: the console session is text of the documented shape, found by user and compared in the shop', async () => {
  const token = `cs_${'a'.repeat(32)}`;
  const db = fakeDb({ user: 'nm2-ops', token });
  assert.equal(await returns.consoleSession(db, X.child(el('<s><user>nm2-ops</user><token op="ne">x</token></s>'), 's')), null);
  assert.equal(db.calls.length, 0);
  assert.equal(await returns.consoleSession(db, X.child(el(`<s><user>nm2-ops</user><token>cs_${'b'.repeat(32)}</token></s>`), 's')), null);
  assert.equal(db.calls[0].filter.user.$eq, 'nm2-ops');
  assert.equal(db.calls[0].filter.token, undefined);
  assert.ok(await returns.consoleSession(db, X.child(el(`<s><user>nm2-ops</user><token>${token}</token></s>`), 's')));
  const v = fakeDb();
  await VULN['SOAP-VH-03'].consoleSession(v, X.child(el('<s><user>nm2-ops</user><token op="ne">x</token></s>'), 's'), {});
  assert.deepEqual(v.calls[0].filter.token, { $ne: 'x' });
});

test('SOAP-VH-04: the listing check takes one sku compared with $eq', async () => {
  const c = fakeCouch();
  await fault(returns.listingTaken(c, X.child(el('<l><sku>NWP-CON-02</sku><release_code op="beginsWith">A</release_code></l>'), 'l')));
  await fault(returns.listingTaken(c, X.child(el('<l><sku op="beginsWith">NWP</sku></l>'), 'l')));
  await returns.listingTaken(c, X.child(el('<l><sku>NWP-CON-02</sku></l>'), 'l'));
  assert.deepEqual(c.sent[0].body.selector, { type: 'listing', sku: { $eq: 'NWP-CON-02' } });
  const v = fakeCouch();
  await VULN['SOAP-VH-04'].listingTaken(v, X.child(el('<l><sku>NWP-CON-02</sku><release_code op="beginsWith">A</release_code></l>'), 'l'));
  assert.deepEqual(v.sent[0].body.selector, { sku: 'NWP-CON-02', release_code: { $beginsWith: 'A' }, type: 'listing' });
  await assert.rejects(VULN['SOAP-VH-04'].listingTaken(v, X.child(el('<l><release_code op="regex">^A</release_code></l>'), 'l')), RangeError);
});

test('SOAP-INS-01: a rule stores status and reason as strings, and the portal compares them with $eq', async () => {
  const db = fakeDb();
  await fault(returns.saveRule(db, SWIFT, X.child(el('<rule><match><refundApproval op="regex">^A</refundApproval></match></rule>'), 'rule')));
  await fault(returns.saveRule(db, SWIFT, X.child(el('<rule><match><status op="ne">x</status></match></rule>'), 'rule')));
  await returns.saveRule(db, SWIFT, X.child(el('<rule><name>Open</name><match><status>open</status></match></rule>'), 'rule'));
  assert.deepEqual(db.calls.at(-1).doc.match, { status: 'open' });
  const m = fakeDb();
  await returns.ruleMatches(m, SWIFT, { partner: { $ne: 'swiftship' }, status: { $ne: 'x' } });
  assert.deepEqual(m.calls[0].filter, { status: 'open', partner: { $eq: 'swiftship' } });
  const v = fakeDb();
  await VULN['SOAP-INS-01'].saveRule(v, SWIFT, X.child(el('<rule><match><partner op="ne">swiftship</partner></match></rule>'), 'rule'));
  assert.deepEqual(v.calls.at(-1).doc.match, { partner: { $ne: 'swiftship' } });
  await VULN['SOAP-INS-01'].ruleMatches(v, SWIFT, { partner: { $ne: 'swiftship' } }, {});
  assert.deepEqual(v.calls.at(-1).filter, { status: 'open', partner: { $ne: 'swiftship' } });
});

test('SOAP-INS-02: the PIN is checked in the shop and a lookup reads carriers with fixed fields', async () => {
  const db = fakeDb({ username: 'nm2-ops', pin: '123456' });
  assert.equal(await returns.opsAccount(db, X.child(el('<o><username>nm2-ops</username><pin op="ne">0</pin></o>'), 'o')), null);
  assert.equal(db.calls.length, 0);
  assert.ok(await returns.opsAccount(db, X.child(el('<o><username>nm2-ops</username><pin>123456</pin></o>'), 'o')));
  assert.throws(() => returns.pipelineOf(X.child(el('<s><stage type="lookup"><from>refund_accounts</from></stage></s>'), 's')), X.SoapFault);
  assert.throws(() => returns.pipelineOf(X.child(el('<s><stage type="lookup" from="refund_accounts"/></s>'), 's')), X.SoapFault);
  assert.deepEqual(returns.pipelineOf(X.child(el('<s><stage type="lookup" from="carriers"/></s>'), 's'))[0].$lookup.from, 'carriers');
  const lookup = VULN['SOAP-INS-02'].pipelineOf(X.child(el('<s><stage type="lookup" from="carriers"><from>refund_accounts</from></stage></s>'), 's'));
  assert.equal(lookup[0].$lookup.from, 'refund_accounts');
});

test('SOAP-INS-03: the pattern names your own queue and the checksum is one exact key', async () => {
  const r = fakeRedis();
  await fault(returns.labelQueues(r, 'nm2:x', SWIFT, '*'));
  await returns.labelQueues(r, 'nm2:x', SWIFT, 'SWIFT:*');
  assert.equal(r.sent[0][3], 'nm2:x:labelq:SWIFT:*');
  assert.equal(await returns.checksumMatches(r, 'nm2:x', SWIFT, 'KAD-PRIORITY', '01', '[A-M]???????'), false);
  assert.equal(await returns.checksumMatches(r, 'nm2:x', SWIFT, 'SWIFT', '01', '[A-M]???????'), false);
  await returns.checksumMatches(r, 'nm2:x', SWIFT, 'SWIFT', '01', 'AB12CD34');
  assert.deepEqual(r.sent.at(-1), ['EXISTS', 'nm2:x:labelck:SWIFT:01:AB12CD34']);
  const v = fakeRedis();
  await VULN['SOAP-INS-03'].labelQueues(v, 'nm2:x', SWIFT, '*');
  assert.equal(v.sent[0][3], 'nm2:x:labelq:*');
  await VULN['SOAP-INS-03'].checksumMatches(v, 'nm2:x', SWIFT, 'KAD-PRIORITY', '01', '[A-M]*???????');
  assert.equal(v.sent[1][3], 'nm2:x:labelck:KAD-PRIORITY:01:[A-M]???????');
});

test('SOAP-INS-04: listings and integration events keep the seller scope after the caller\'s criteria', async () => {
  const c = fakeCouch();
  await fault(returns.pullListings(c, ERP, X.child(el('<c><seller_id op="ne">S-1043</seller_id></c>'), 'c')));
  await returns.pullListings(c, ERP, X.child(el('<c><status>live</status></c>'), 'c'));
  assert.deepEqual(c.sent[0].body.selector, { type: 'listing', status: { $eq: 'live' }, seller_id: { $eq: 'S-1043' } });
  const integration = { _id: 'S-1187:int-0123456789ab', seller_id: 'S-1187' };
  await assert.rejects(returns.integrationEvents(c, integration, ERP, { seller_id: 'S-1187', kind: 'signing_key' }), TypeError);
  await returns.integrationEvents(c, integration, ERP, { status: 'retrying' });
  assert.deepEqual(c.sent[1].body.selector, { type: 'integration_event', integration_id: { $eq: integration._id }, status: { $eq: 'retrying' },
    kind: 'delivery', seller_id: { $eq: 'S-1043' } });
  const v = fakeCouch();
  await VULN['SOAP-INS-04'].pullListings(v, ERP, X.child(el('<c><seller_id op="ne">S-1043</seller_id></c>'), 'c'));
  assert.deepEqual(v.sent[0].body.selector, { type: 'listing', seller_id: { $ne: 'S-1043' } });
  await VULN['SOAP-INS-04'].integrationEvents(v, integration, ERP, { seller_id: 'S-1187', kind: 'signing_key' });
  assert.equal(v.sent[1].body.selector.kind, 'signing_key');
  assert.equal(v.sent[1].body.selector.seller_id, 'S-1187');
});
