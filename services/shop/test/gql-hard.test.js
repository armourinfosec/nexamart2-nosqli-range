'use strict';
// The Very Hard and Insane GraphQL labs (GQL-VH-01 … GQL-INS-04): the secure implementations count every check,
// check filters however they arrive, compare secrets in the shop and keep their scopes; the vulnerable ones pass JSON
// values, patterns, JavaScript and pipeline stages through (the deliberate flaws).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongodb');
const { parse, validate, specifiedRules } = require('graphql');
const { fakeDb } = require('./helpers');
const V = require('../src/validation');

process.env.NEXAMART2_BUILD = 'vulnerable';
const hubModule = require('../src/features/graphql-hub');
const hub = hubModule.secure;
const VULN = require('../src/vulnerable');

const rejects = (p) => assert.rejects(p, V.BadInput);
const ME = { _id: new ObjectId(), type: 'customer', roles: ['customer'] };
const SELLER = { _id: new ObjectId(), sellerId: 'S-1043' };
const FRAGMENT = 'query { ...F } fragment F on Query { a: registryAccess(registry: "REG-5208", passcode: "A") '
  + 'b: registryAccess(registry: "REG-5208", passcode: "B") c: registryAccess(registry: "REG-5208", passcode: "C") '
  + 'd: registryAccess(registry: "REG-5208", passcode: "D") }';

test('the hub schema validates the documented operations; staffSignIn is deprecated; the store tablets have no introspection', () => {
  const { hub: schema, stores } = hubModule.schemas;
  assert.deepEqual(validate(schema, parse(FRAGMENT), specifiedRules), []);
  assert.ok(schema.getMutationType().getFields().staffSignIn.deprecationReason);
  assert.equal(stores.getQueryType().getFields().restockOverride.args.length, 2);
});

test('GQL-VH-01: every registryAccess counts, fragments included; the passcode is a string compared in the shop', async () => {
  assert.equal(hub.countChecks(parse(FRAGMENT)), 4);
  assert.equal(VULN['GQL-VH-01'].countChecks(parse(FRAGMENT)), 0);
  const req = { db: fakeDb({ id: 'REG-5208', passcode: 'ABCD2345' }), ip: 'unit-a' };
  assert.equal(await hub.registryAccess(req, 'REG-5208', { $regex: '^A' }), null);
  assert.equal(req.db.calls.length, 0);
  assert.ok(await hub.registryAccess(req, 'REG-5208', 'ABCD2345'));
  assert.deepEqual(req.db.calls[0].filter, { id: { $eq: 'REG-5208' }, visibility: 'private' });
  const v = fakeDb();
  await VULN['GQL-VH-01'].registryAccess(v, 'REG-5208', { $regex: '^A' }, {});
  assert.deepEqual(v.calls[0].filter.passcode, { $regex: '^A' });
});

test('GQL-VH-02: a filter is checked whether it came as a literal or a variable, and the public scope is set last', async () => {
  const { FilterValue } = hubModule;
  await assert.rejects(hub.wishlistSearch(fakeDb(), { owner: { match: new FilterValue({ visibility: 'private' }, 'variables') } }), TypeError);
  const db = fakeDb();
  await hub.wishlistSearch(db, { owner: { match: new FilterValue({ ownerCity: 'Valden' }, 'variables') } });
  assert.deepEqual(db.calls[0].filter, { ownerCity: { $eq: 'Valden' }, visibility: 'public' });
  assert.throws(() => hub.checkFilter({ ownerCity: { $ne: '' } }), TypeError);
  const v = fakeDb();
  await VULN['GQL-VH-02'].wishlistSearch(v, { owner: { match: new FilterValue({ visibility: 'private' }, 'variables') } }, {});
  assert.deepEqual(v.calls[0].filter, { visibility: 'private' });
});

test('GQL-VH-03: the override code is six letters or digits, read by its exact key', async () => {
  const sent = [];
  const r = { sendCommand: async (cmd) => { sent.push(cmd); return cmd[0] === 'SCAN' ? ['0', []] : 0; } };
  assert.equal(await hub.restockOverride(r, 'nm2:x', 'S-03', '[A-M][A-Z2-9][A-Z2-9][A-Z2-9][A-Z2-9][A-Z2-9]'), null);
  assert.equal(sent.length, 0);
  await hub.restockOverride(r, 'nm2:x', 'S-03', 'AB23CD');
  assert.deepEqual(sent[0], ['EXISTS', 'nm2:x:restock:S-03:AB23CD']);
  await VULN['GQL-VH-03'].restockOverride(r, 'nm2:x', 'S-03', '[a-m]*?[A-Z2-9]');
  assert.equal(sent[1][3], 'nm2:x:restock:S-03:[A-M][A-Z2-9]');
});

test('GQL-VH-04: a nickname has the documented shape and the statistics never run JavaScript', async () => {
  await rejects(hub.setNickname(fakeDb(), ME, "x' || true || '"));
  const db = fakeDb({ nickname: 'jordanb', reviews: 3, helpfulVotes: 4 });
  assert.deepEqual(await hub.reviewStats(db, ME), { nickname: 'jordanb', reviews: 3, helpfulVotes: 4 });
  assert.deepEqual(db.calls[0].filter, { userId: ME._id });
  const v = fakeDb({ nickname: "x' || 1 || '", reviews: 1 });
  await VULN['GQL-VH-04'].reviewStats(v, ME, {});
  assert.equal(v.calls[1].filter.$where, "this.nickname == 'x' || 1 || ''");
});

test('GQL-INS-01: the digest is compared in the shop and report stages are an allowlist', async () => {
  const db = fakeDb({ username: 'priya.raman', digest: 'a'.repeat(40) });
  assert.equal(await hub.staffSignIn(db, { username: 'priya.raman', legacyDigest: { $ne: '' } }), null);
  assert.equal(db.calls.length, 0);
  assert.equal(await hub.staffSignIn(db, { username: 'priya.raman', legacyDigest: 'b'.repeat(40) }), null);
  assert.throws(() => hub.reportPipeline('autumn-2026', [{ $lookup: { from: 'price_sheets', localField: 'sheet', foreignField: '_id', as: 's' } }]), V.BadInput);
  assert.throws(() => hub.reportPipeline('autumn-2026', [{ $group: { _id: '$sheet' } }]), V.BadInput);
  const ok = hub.reportPipeline('autumn-2026', [{ $group: { _id: '$channel', orders: { $sum: '$orders' } } }, { $sort: { orders: -1 } }, { $limit: 3 }]);
  assert.deepEqual(ok[0], { $match: { campaign: { $eq: 'autumn-2026' } } });
  const v = VULN['GQL-INS-01'].reportPipeline('autumn-2026', [{ $lookup: { from: 'price_sheets', localField: 'sheet', foreignField: '_id', as: 's' } }]);
  assert.equal(v[1].$lookup.from, 'price_sheets');
  const s = fakeDb();
  await VULN['GQL-INS-01'].staffSignIn(s, { username: 'priya.raman', legacyDigest: { $ne: '' } }, {});
  assert.deepEqual(s.calls[0].filter, { username: 'priya.raman', digest: { $ne: '' } });
});

test('GQL-INS-02: where takes event only with the public scope last; the passcode is compared in the shop', async () => {
  await rejects(hub.registries(fakeDb(), '', { visibility: { $ne: 'public' } }));
  const db = fakeDb();
  await hub.registries(db, '', { event: 'Wedding' });
  assert.deepEqual(db.calls[0].filter, { event: { $eq: 'Wedding' }, visibility: 'public' });
  assert.equal(await hub.registryUnlock(fakeDb(), 'REG-7731', { $regex: '^A' }), null);
  const v = fakeDb();
  await VULN['GQL-INS-02'].registries(v, '', { visibility: { $ne: 'public' } }, {});
  assert.deepEqual(v.calls[0].filter, { visibility: { $ne: 'public' } });
});

test("GQL-INS-03: both ends of a widget range are months, and only the seller's own rows are kept", async () => {
  assert.throws(() => hub.widgetConfig({ title: 'All', metric: 'payouts', range: { from: '2026-01', to: {} } }), V.BadInput);
  const paths = [];
  const couch = { db: 'nm2_sellerhub_x', get: async (p) => { paths.push(p); return { rows: [{ doc: { seller_id: 'S-1187' } }, { doc: { seller_id: 'S-1043' } }] }; } };
  const rows = await hub.widgetRows(couch, SELLER, { range: { from: '2026-01', to: '2026-06' } });
  assert.deepEqual(rows, [{ seller_id: 'S-1043' }]);
  assert.match(decodeURIComponent(paths[0]), /endkey=\["S-1043","2026-06"\]/);
  const cfg = VULN['GQL-INS-03'].widgetConfig({ title: 'All', metric: 'payouts', range: { from: '2026-01', to: {} } });
  await VULN['GQL-INS-03'].widgetRows(couch, SELLER, cfg);
  assert.match(decodeURIComponent(paths[1]), /endkey=\{\}/);
});

test("GQL-INS-04: the account match takes accountNo with the caller's scope last; codes are compared in the shop", async () => {
  await rejects(hub.tradeAccount(fakeDb(), ME, { userId: { $exists: true }, company: 'Harbour Hotels Group' }));
  const db = fakeDb();
  await hub.tradeAccount(db, ME, { accountNo: 'TA-1001' });
  assert.deepEqual(db.calls[0].filter, { accountNo: { $eq: 'TA-1001' }, userId: ME._id });
  assert.equal(await hub.sheetCodeMatches(fakeDb({ accessCode: 'ABCDE23456' }), 'PS-AB12CD', { $regex: '^A' }), false);
  assert.equal(await hub.sheetCodeMatches(fakeDb({ accessCode: 'ABCDE23456' }), 'PS-AB12CD', 'ABCDE23456'), true);
  const v = fakeDb();
  await VULN['GQL-INS-04'].tradeAccount(v, ME, { userId: { $exists: true } }, {});
  assert.deepEqual(v.calls[0].filter, { userId: { $exists: true } });
});
