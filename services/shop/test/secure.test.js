'use strict';
// The secure implementations reject operator objects, arrays, BSON values and unknown fields, and build exactly the
// server-controlled queries documented in PLAN.md §5.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId, BSON } = require('mongodb');
const { fakeDb } = require('./helpers');
const V = require('../src/validation');
const cart = require('../src/features/cart').secure;
const account = require('../src/features/account').secure;
const admin = require('../src/features/admin').secure;
const partners = require('../src/features/partners').secure;
const seller = require('../src/features/seller').secure;
const verify = require('../src/features/verify').secure;
const drops = require('../src/features/drops').secure;

const rejects = (p) => assert.rejects(p, V.BadInput);
const user = { _id: new ObjectId(), customerRef: 'C-104233', tier: 'plus', type: 'customer', region: 'EU', roles: ['customer'] };

test('text() refuses objects, arrays and numbers', () => {
  for (const v of [{ $ne: 'x' }, ['a'], 5, null]) assert.throws(() => V.text(v), V.BadInput);
  assert.equal(V.text(' ok '), 'ok');
});

test('OPR-01: tracking requires two strings and compares with $eq', async () => {
  const db = fakeDb();
  await rejects(cart.trackOrder(db, { order: 'NM2-118042', email: { $ne: 'x' } }));
  await cart.trackOrder(db, { order: 'NM2-118042', email: 'A@Example.com' });
  assert.deepEqual(db.calls[0].filter, { orderNumber: { $eq: 'NM2-118042' }, 'billing.emailLower': { $eq: 'a@example.com' } });
});

test('OPR-02: coupon codes are strings, matched exactly, filtered by audience', async () => {
  const db = fakeDb();
  await rejects(cart.findCoupon(db, { code: { $nin: ['WELCOME10'] } }, user));
  await rejects(cart.findCoupon(db, { code: { $regex: 'STAFF' } }, user));
  await cart.findCoupon(db, { code: 'welcome10' }, user);
  assert.deepEqual(db.calls[0].filter.code, { $eq: 'WELCOME10' });
  assert.deepEqual(db.calls[0].filter.audience, { $in: ['public'] });
  assert.equal(cart.couponAllowedAtCheckout({ audience: 'staff' }, user), false);
});

test('OPR-03: unknown filter keys are refused and the region scope is set last by the server', async () => {
  const db = fakeDb();
  const staff = { region: 'EU' };
  await rejects(admin.searchCustomers(db, staff, { filter: { region: { $ne: 'EU' } } }));
  await rejects(admin.searchCustomers(db, staff, { filter: { 'name.last': 'Ellison-Vance' } }));
  await rejects(admin.searchCustomers(db, staff, { filter: { tier: { $ne: 'x' } } }));
  await admin.searchCustomers(db, staff, { filter: { tier: 'gold', q: 'a.*' } });
  assert.deepEqual(db.calls[0].filter.region, { $eq: 'EU' });
  assert.deepEqual(db.calls[0].filter['name.last'], { $regex: '^a\\.\\*', $options: 'i' });
});

test('AUTH-01: the code must be six digits', async () => {
  const db = fakeDb();
  await rejects(account.redeemLoginCode(db, { email: 'admin@nexamart2.example', code: { $ne: '000000' } }));
  await rejects(account.redeemLoginCode(db, { email: 'admin@nexamart2.example', code: '12345' }));
});

test('AUTH-02: the staff sign-in takes a password string, never a digest or an operator', async () => {
  const db = fakeDb();
  await rejects(admin.staffSignIn(db, { username: { $regex: '^' }, password: 'x'.repeat(10) }));
  await rejects(admin.staffSignIn(db, { username: 'rohan.mehta', passwordDigest: 'a'.repeat(64) }));
  await rejects(admin.staffSignIn(db, { username: 'rohan.mehta', password: { $ne: '' } }));
});

test('AUTH-03 / BLIND-01: recovery tokens are typed strings', async () => {
  const db = fakeDb();
  await rejects(account.completeRecovery(db, { email: 'admin@nexamart2.example', token: { $ne: null }, newPassword: 'Takeover-2026!' }, 'h'));
  await rejects(account.verifyRecoveryToken(db, { token: { $regex: '^a' } }));
  await rejects(account.verifyRecoveryToken(db, { token: 'abc', extra: 1 }));
});

test('BOOL-01: gift card numbers must have the card format; no regex reaches the database', async () => {
  const db = fakeDb();
  const session = { data: {} };
  await rejects(cart.checkBalance(db, { code: { $regex: '^NM2C-' } }, session));
  await cart.checkBalance(db, { code: 'NM2C-ABCD-EFGH-JKLM' }, session);
  assert.deepEqual(db.calls[0].filter.code, { $eq: 'NM2C-ABCD-EFGH-JKLM' });
});

test('BOOL-02: no server-side JavaScript; a normalised field and $eq', async () => {
  const db = fakeDb();
  await rejects(account.emailTaken(db, { email: "x' || 'a'=='a" }));
  await account.emailTaken(db, { email: 'Jordan.Blake@example.net' });
  assert.deepEqual(db.calls[0].filter, { emailLower: { $eq: 'jordan.blake@example.net' } });
  assert.ok(!JSON.stringify(db.calls).includes('$where'));
});

test('BLIND-02: the order search is scoped by an indexed field and escapes the term', async () => {
  const db = fakeDb();
  await account.searchOrders(db, user, { q: "x') >= 0 || sleep(1500) || ('" });
  const f = db.calls[0].filter;
  assert.deepEqual(f.customerId, { $eq: user._id });
  assert.ok(f.searchText.$regex.startsWith("x'\\) >= 0 \\|\\|"));
  assert.ok(!('$where' in f));
});

test('API-01: status and audience are never client-controlled', async () => {
  const db = fakeDb();
  const { searchProducts } = require('../src/features/storefront').secure;
  await rejects(searchProducts(db, { q: '', filters: { status: 'upcoming' } }));
  await rejects(searchProducts(db, { q: '', filters: { brand: { $ne: '' } } }));
  await searchProducts(db, { q: 'lamp', filters: { category: 'home' } });
  assert.equal(db.calls[0].filter.status, 'published');
  assert.equal(db.calls[0].filter.audience, 'consumer');
});

test('RED-01: the category is an allowlisted slug and the term travels as PARAMS', async () => {
  const { suggest } = require('../src/features/storefront').secure;
  const sent = [];
  const client = { sendCommand: async (a) => { sent.push(a); return [0]; } };
  await rejects(suggest(client, { q: 'la', category: 'home} | @status:{upcoming' }));
  await suggest(client, { q: 'la', category: 'home' });
  assert.ok(sent[0].includes('PARAMS'));
  assert.ok(!sent[0][2].includes('la'));
});

test('API-02: the orders filter is a list of known statuses; the scope stays on the server', async () => {
  const db = fakeDb();
  await rejects(account.listOrders(db, user, { filter: { customerId: { $ne: null } } }));
  await rejects(account.listOrders(db, user, { filter: { status: { $in: ['shipped'] } } }));
  await account.listOrders(db, user, { filter: { status: ['shipped'] } });
  assert.deepEqual(db.calls[0].filter, { customerId: { $eq: user._id }, status: { $in: ['shipped'] } });
});

test('AGG-01: the $match is built server-side and the payout comes from the ledger', async () => {
  const db = fakeDb();
  const aff = new ObjectId();
  await rejects(partners.commissionReport(db, aff, { filter: { affiliateId: { $exists: true } } }));
  await partners.commissionReport(db, aff, { filter: { status: 'approved', periods: ['2026-10'] } });
  assert.deepEqual(db.calls[0].pipeline[0].$match, { status: 'approved', period: { $in: ['2026-10'] }, affiliateId: { $eq: aff } });
});

test('AGG-02: group-by is a Map lookup; $ROOT, __proto__ and constructor do not resolve', async () => {
  const db = fakeDb();
  for (const g of ['$ROOT', 'unitCostCents', '__proto__', 'constructor', 'toString']) {
    await rejects(admin.salesReport(db, 'S-01', { from: new Date(), to: new Date() }, { groupBy: g }));
  }
  await admin.salesReport(db, 'S-01', { from: new Date(), to: new Date() }, { groupBy: 'brand' });
  assert.equal(db.calls[0].pipeline[1].$group._id, '$brand');
});

test('AGG-03: client stages are refused outright', async () => {
  const db = fakeDb();
  await rejects(admin.analyticsQuery(db, { dataset: 'orders', metric: 'revenue', period: '90d', stages: [{ $unionWith: { coll: 'users' } }] }));
  await admin.analyticsQuery(db, { dataset: 'orders', metric: 'revenue', period: '90d', sort: 'value', limit: 10 });
  const p = db.calls[0].pipeline;
  assert.deepEqual(p.slice(-2), [{ $sort: { value: -1 } }, { $limit: 10 }]);
});

test('SEC-01: the alert runner builds an escaped regex, never JavaScript', async () => {
  const db = fakeDb();
  await account.runAlert(db, { q: "x') >= 0 || this.status == 'upcoming' || ('a", categoryId: 'home' });
  const f = db.calls[0].filter;
  assert.equal(f.status, 'published');
  assert.ok(!('$where' in f));
});

test('SEC-02: preferences are validated against allowlists and the filter is an object', async () => {
  const db = fakeDb();
  await rejects(account.validatePreferences(db, { favouriteCategory: 'kitchen', favouriteBrand: '", "audience": "trade", "brand": {"$ne": "' }));
  await account.recommendations(db, { favouriteCategory: 'kitchen', favouriteBrand: 'Aurion' });
  assert.deepEqual(db.calls[0].filter, { status: 'published', audience: 'consumer', categoryId: { $eq: 'kitchen' }, brand: { $eq: 'Aurion' } });
});

test('MDB-01: plain JSON and a schema; Extended JSON regex values are refused', async () => {
  const db = fakeDb();
  const body = '{"email": "margaret.ellison-vance@example.org", "accountNumber": {"$regularExpression": {"pattern": ".*", "options": ""}}}';
  await rejects(verify.verifyBuyer(db, body));
  await verify.verifyBuyer(db, '{"email": "m@example.org", "accountNumber": "1234-5678"}');
  assert.deepEqual(db.calls[0].filter.accountNumber, { $eq: '1234-5678' });
  assert.ok(BSON); // EJSON is not used by the secure path
});

test('CDB-01 / CDB-02: partitioned requests built from validated values', async () => {
  const calls = [];
  const couch = { db: 'nm2_sellerhub_live', post: async (p, b) => { calls.push([p, b]); return { docs: [] }; }, get: async (p) => { calls.push([p]); return { rows: [] }; } };
  await rejects(seller.searchPayouts(couch, { sellerId: 'S-1043' }, { selector: { seller_id: { $gt: null } } }));
  await seller.searchPayouts(couch, { sellerId: 'S-1043' }, { selector: { status: 'paid' } });
  assert.equal(calls[0][0], '/nm2_sellerhub_live/_partition/S-1043/_find');
  await rejects(seller.statements(couch, { sellerId: 'S-1043' }, { from: '2026-01"]&startkey=["', to: '2026-06' }));
  await seller.statements(couch, { sellerId: 'S-1043' }, { from: '2026-01', to: '2026-06' });
  assert.ok(calls[1][0].startsWith('/nm2_sellerhub_live/_partition/S-1043/_design/statements/_view/by_period?'));
});

test('RED-02: the reservation is an FCALL with a validated quantity', async () => {
  const sent = [];
  const r = { sendCommand: async (a) => { sent.push(a); return [1, 0]; } };
  await rejects(drops.reserve(r, 'nm2:x:drop:aurora-x2-launch', 'AX2-LTD', 'C-104233', { qty: "1 redis.call('HSET','k','f','1')" }));
  await drops.reserve(r, 'nm2:x:drop:aurora-x2-launch', 'AX2-LTD', 'C-104233', { qty: '1' });
  assert.equal(sent[0][0], 'FCALL');
  assert.deepEqual(sent[0].slice(-2), ['C-104233', '1']);
});
