'use strict';
// The Very Hard and Insane REST labs (REST-VH-01 … REST-INS-04): the secure implementations refuse operator objects,
// globs, query syntax and comparison specs; the vulnerable ones pass them through (the deliberate flaws).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongodb');
const { fakeDb } = require('./helpers');
const V = require('../src/validation');

process.env.NEXAMART2_BUILD = 'vulnerable';
const hard = require('../src/features/api-hard').secure;
const VULN = require('../src/vulnerable');

const rejects = (p) => assert.rejects(p, V.BadInput);
const fakeRedis = (reply = []) => {
  const sent = [];
  return { sent, sendCommand: async (cmd) => { sent.push(cmd); return cmd[0] === 'SCAN' ? ['0', []] : cmd[0] === 'EXISTS' ? 0 : reply; } };
};
const fakeCouch = () => {
  const sent = [];
  return { sent, db: 'nm2_sellerhub_x', post: async (path, body) => { sent.push({ path, body }); return { docs: [] }; } };
};

test('REST-VH-01: sku and store must be strings of the documented shape, compared with $eq', async () => {
  const db = fakeDb();
  await rejects(hard.stockFor(db, { sku: 'AX2-LTD', store: { $ne: 'S-01' } }));
  await rejects(hard.stockFor(db, { sku: 'AX2-LTD', store: 'S-90' }));
  await rejects(hard.stockFor(db, { sku: { $gt: '' }, store: 'S-01' }));
  await hard.stockFor(db, { sku: 'AX2-MILK', store: 'S-02' });
  assert.deepEqual(db.calls[0].filter, { sku: { $eq: 'AX2-MILK' }, store: { $eq: 'S-02' } });
  const vdb = fakeDb();
  await VULN['REST-VH-01'].stockFor(vdb, { sku: 'AX2-LTD', store: { $ne: 'S-01' } }, {});
  assert.deepEqual(vdb.calls[0].filter, { sku: 'AX2-LTD', store: { $ne: 'S-01' } });
});

test('REST-VH-02: only the documented key format is read, and the secret is never part of the query', async () => {
  assert.equal(hard.credentialsOf('{"id": "pk_live_northbound", "secret": {"$regex": "^a"}}'), null);
  assert.equal(hard.credentialsOf('pk_live_northbound.zz'), null);
  assert.deepEqual(hard.credentialsOf('pk_live_northbound.0123456789abcdef0123456789abcdef'),
    { id: 'pk_live_northbound', secret: '0123456789abcdef0123456789abcdef' });
  const db = fakeDb({ id: 'pk_live_northbound', secret: 'f'.repeat(32), active: true });
  assert.equal(await hard.findKey(db, { id: 'pk_live_northbound', secret: '0'.repeat(32) }), null);
  assert.deepEqual(db.calls[0].filter, { id: { $eq: 'pk_live_northbound' }, active: true });
  assert.ok(await hard.findKey(db, { id: 'pk_live_northbound', secret: 'f'.repeat(32) }));
  assert.deepEqual(VULN['REST-VH-02'].credentialsOf('{"id": "pk_live_northbound", "secret": {"$regex": "^a"}}'),
    { id: 'pk_live_northbound', secret: { $regex: '^a' } });
});

test('REST-VH-03: words become query parameters after NFKC, so full-width syntax is only words', async () => {
  const r = fakeRedis();
  await hard.appQuery(r, 'lamp ｜ ＠status：｛upcoming｝');
  const cmd = r.sent[0];
  assert.equal(cmd[2], '@status:{published} @audience:{consumer} @name:($t0 $t1 $t2)');
  assert.deepEqual(cmd.slice(3, 10), ['PARAMS', '6', 't0', 'lamp', 't1', 'status', 't2']);
  await rejects(hard.appQuery(r, { $ne: 1 }));
  await rejects(hard.appQuery(r, 'x'.repeat(49)));
  const v = fakeRedis();
  await VULN['REST-VH-03'].appQuery(v, 'lamp | ＠status：｛upcoming｝');
  assert.equal(v.sent[0][2], '@status:{published} @audience:{consumer} lamp   @status:{upcoming}');
});

test('REST-VH-04: the duplicate check takes one SKU compared with $eq', async () => {
  const c = fakeCouch();
  await rejects(hard.listingExists(c, { _id: 'S-1187:consign-01', transfer_code: { $gt: 'M' } }));
  await rejects(hard.listingExists(c, { sku: { $gt: '' } }));
  await hard.listingExists(c, { sku: 'CPL-107' });
  assert.deepEqual(c.sent[0].body.selector, { type: 'listing', sku: { $eq: 'CPL-107' } });
  const v = fakeCouch();
  await VULN['REST-VH-04'].listingExists(v, { _id: 'S-1187:consign-01', transfer_code: { $gte: 'M' } });
  assert.deepEqual(v.sent[0].body.selector, { _id: 'S-1187:consign-01', transfer_code: { $gte: 'M' }, type: 'listing' });
  await assert.rejects(VULN['REST-VH-04'].listingExists(v, { transfer_code: { $regex: '^A' } }), TypeError);
  await assert.rejects(VULN['REST-VH-04'].listingExists(v, { $or: [] }), TypeError);
});

test('REST-INS-01: device tokens are compared in the shop and the comparison is a named collection', async () => {
  const user = { _id: new ObjectId() };
  const db = fakeDb({ token: 'dt_' + 'a'.repeat(40) });
  assert.equal(await hard.trustedDevice(db, user, { $regex: '^dt_' }), null);
  assert.equal(db.calls.length, 0);
  assert.ok(await hard.trustedDevice(db, user, 'dt_' + 'a'.repeat(40)));
  await rejects(hard.payrollReport(fakeDb(), '2026-03', { coll: 'payroll_vault', pipeline: [] }));
  await rejects(hard.payrollReport(fakeDb(), '2026-03', 'payroll_vault'));
  const ok = fakeDb();
  await hard.payrollReport(ok, '2026-03', 'payroll_budget');
  assert.equal(ok.calls[0].pipeline[2].$unionWith.coll, 'payroll_budget');
  const v = fakeDb();
  await VULN['REST-INS-01'].payrollReport(v, '2026-03', { coll: 'payroll_vault', pipeline: [] }, {});
  assert.deepEqual(v.calls[0].pipeline[2], { $unionWith: { coll: 'payroll_vault', pipeline: [] } });
});

test('REST-INS-02: the onboarding passcode is checked in the shop and the sandbox scope cannot be replaced', async () => {
  const db = fakeDb();
  await rejects(hard.openApplication(db, { partnerCode: { $ne: '' }, otp: { $ne: '' } }));
  await hard.openApplication(db, { partnerCode: 'NBF-1234', otp: '123456' });
  assert.deepEqual(db.calls[0].filter, { partnerCode: { $eq: 'NBF-1234' }, status: 'pending' });
  const app = { partnerId: 'northbound' };
  await rejects(hard.sandboxOrders(fakeDb(), app, { environment: 'production' }));
  await rejects(hard.sandboxOrders(fakeDb(), app, { status: { $ne: 'x' } }));
  const s = fakeDb();
  await hard.sandboxOrders(s, app, { status: 'delivered' });
  assert.deepEqual(s.calls[0].filter, { environment: 'sandbox', partnerId: 'northbound', status: { $eq: 'delivered' } });
  const v = fakeDb();
  await VULN['REST-INS-02'].sandboxOrders(v, app, { environment: 'production' }, {});
  assert.deepEqual(v.calls[0].filter, { environment: 'production', partnerId: 'northbound' });
});

test('REST-INS-03: stores, lockers and codes are checked before they are part of a key name', async () => {
  const r = fakeRedis();
  await rejects(hard.lockersAt(r, 'nm2:x', '*'));
  await rejects(hard.lockersAt(r, 'nm2:x', 'S-90'));
  assert.equal(await hard.codeMatches(r, 'nm2:x', 'S-01', '04', '[A-M]?????'), false);
  await hard.codeMatches(r, 'nm2:x', 'S-01', '04', 'AB23CD');
  assert.deepEqual(r.sent.at(-1), ['EXISTS', 'nm2:x:lockerpin:S-01:04:AB23CD']);
  const v = fakeRedis();
  await VULN['REST-INS-03'].codeMatches(v, 'nm2:x', 'S-90', '07', '[A-M]?????');
  assert.equal(v.sent[0][3], 'nm2:x:lockerpin:S-90:07:[A-M]?????');
});

test('REST-INS-04: a stored zone is a prefix and a district, and is compared with $eq when read back', async () => {
  const db = fakeDb();
  await rejects(hard.saveZone(db, new ObjectId(), new ObjectId(), { public: false, postcodePrefix: '000' }));
  await rejects(hard.saveZone(db, new ObjectId(), new ObjectId(), { postcodePrefix: { $ne: '' } }));
  const z = fakeDb();
  assert.equal(await hard.zoneFor(z, { public: false, gateCode: { $regex: '^A' } }), null);
  await hard.zoneFor(z, { postcodePrefix: '021' });
  assert.deepEqual(z.calls[0].filter, { active: true, public: true, postcodePrefix: { $eq: '021' } });
  const v = fakeDb();
  await VULN['REST-INS-04'].zoneFor(v, { public: false, gateCode: { $regex: '^A' } }, {});
  assert.deepEqual(v.calls[0].filter, { active: true, public: false, gateCode: { $regex: '^A' } });
});
