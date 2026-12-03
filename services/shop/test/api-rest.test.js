'use strict';
// The app API (REST labs REST-01 to REST-09): the secure implementations refuse operator objects, globs, unknown
// fields and edited cursors; the vulnerable ones pass them through (the deliberate flaws).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongodb');
const { fakeDb } = require('./helpers');
const V = require('../src/validation');
const U = require('../src/util');
const api = require('../src/features/api').secure;

const rejects = (p) => assert.rejects(p, V.BadInput);

test('REST-01: the pickup code must be a six-digit integer, compared with $eq', async () => {
  const db = fakeDb();
  await rejects(api.lookupPickup(db, { store: 'S-01', code: { $gt: 0 } }));
  await rejects(api.lookupPickup(db, { store: 'S-01', code: '482913' }));
  await api.lookupPickup(db, { store: 'S-01', code: 482913 });
  assert.deepEqual(db.calls[0].filter, { storeId: { $eq: 'S-01' }, code: { $eq: 482913 }, status: 'ready' });
});

test('REST-02: API v1 is retired in the secure build', () => {
  assert.throws(() => api.v1Products(), (e) => e.status === 410);
});

test('REST-03: form and JSON bodies are checked the same way', async () => {
  const db = fakeDb();
  await rejects(api.lookupCase(db, { caseNumber: { $ne: 'x' }, email: 'margaret.ellison-vance@example.org' }));
  await api.lookupCase(db, { caseNumber: 'RC-300106', email: 'Jordan.Blake@example.net' });
  assert.deepEqual(db.calls[0].filter, { caseNumber: { $eq: 'RC-300106' }, emailLower: { $eq: 'jordan.blake@example.net' } });
});

test('REST-04: fields is a list of documented names mapped to fixed expressions', async () => {
  const db = fakeDb();
  await rejects(api.productFields(db, 'HOM-001', { cost: '$supplier.unitCostCents' }));
  await rejects(api.productFields(db, 'HOM-001', 'name,supplier'));
  await api.productFields(db, 'HOM-001', 'name,price');
  assert.deepEqual(db.calls[0].pipeline[1], { $project: { _id: 0, name: '$name', price: { $divide: ['$priceCents', 100] } } });
});

test('REST-05: PATCH checks types and the invoices query compares the stored company as a string', async () => {
  const db = fakeDb();
  await rejects(api.patchProfile(db, new ObjectId(), { company: { $ne: 'x' } }));
  assert.deepEqual(await api.invoices(db, { company: { $ne: 'x' } }), []);
  await api.invoices(db, { company: 'Blake & Moss Studio' });
  assert.deepEqual(db.calls[0].filter, { company: { $eq: 'Blake & Moss Studio' } });
});

test('REST-06: a SKU with glob characters is refused; keys are read by exact name', async () => {
  const sent = [];
  const r = { sendCommand: async (cmd) => { sent.push(cmd); return []; } };
  await rejects(api.waitlist(r, 'nm2:rest06', 'UPC-LA*'));
  await rejects(api.waitlist(r, 'nm2:rest06', 'UPC-LA?'));
  assert.equal(await api.waitlist(r, 'nm2:rest06', 'UPC-LAP'), null);
  await api.waitlist(r, 'nm2:rest06', 'UPC-SKY');
  assert.deepEqual(sent, [['HGETALL', 'nm2:rest06:wl:UPC-SKY:001']]);
});

test('REST-07: the coupon code must be a string, compared with $eq', async () => {
  const db = fakeDb();
  await rejects(api.validateCoupon(db, { code: { $regex: '^NM2STAFF-' } }));
  await api.validateCoupon(db, { code: 'WELCOME10' });
  assert.deepEqual(db.calls[0].filter, { code: { $eq: 'WELCOME10' }, active: true });
});

test('REST-08: an edited or foreign cursor is refused; the query stays in the seller partition', async () => {
  const posts = [];
  const couch = { db: 'nm2_sellerhub_rest08', post: async (path, body) => { posts.push({ path, body }); return { docs: [], bookmark: 'b' }; } };
  const seller = { sellerId: 'S-1043' };
  const forged = Buffer.from(JSON.stringify({ selector: { seller_id: 'S-1187' } })).toString('base64url');
  await rejects(api.payoutsPage(couch, seller, forged));
  await rejects(api.payoutsPage(couch, seller, U.sign('S-1187|g1AAAA')));
  await api.payoutsPage(couch, seller, U.sign('S-1043|g1AAAA'));
  assert.equal(posts[0].path, '/nm2_sellerhub_rest08/_partition/S-1043/_find');
  assert.deepEqual(posts[0].body.selector, { type: 'payout' });
  assert.equal(posts[0].body.bookmark, 'g1AAAA');
});

test('REST-09: the licence key must be a whole key string', async () => {
  const db = fakeDb();
  await rejects(api.verifyLicence(db, { orderNumber: 'NM2-120117', key: { $regex: '^NXS-' } }));
  await rejects(api.verifyLicence(db, { orderNumber: 'NM2-120117', key: 'NXS-' }));
});

test('the vulnerable REST modules pass operator objects through (the deliberate flaws)', async () => {
  process.env.NEXAMART2_BUILD = 'vulnerable';
  const VULN = require('../src/vulnerable');
  const db = fakeDb();
  await VULN['REST-01'].lookupPickup(db, { store: 'S-01', code: { $gt: 0 } }, {});
  assert.deepEqual(db.calls[0].filter.code, { $gt: 0 });
  await VULN['REST-07'].validateCoupon(db, { code: { $regex: '^NM2STAFF-' } }, {});
  assert.deepEqual(db.calls[1].filter.code, { $regex: '^NM2STAFF-' });
});
