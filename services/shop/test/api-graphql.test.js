'use strict';
// The marketplace GraphQL API (labs GQL-01 to GQL-08): the app endpoint refuses introspection but its validation
// still suggests names; the secure implementations refuse operator objects, unknown options and stored operators,
// and count every check against the allowances. The vulnerable ones pass them through (the deliberate flaws).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongodb');
const { parse, validate, specifiedRules, NoSchemaIntrospectionCustomRule } = require('graphql');
const { fakeDb } = require('./helpers');
const V = require('../src/validation');
const gql = require('../src/features/graphql');

const api = gql.secure;
const rejects = (p) => assert.rejects(p, V.BadInput);
const couch = (db = 'nm2_sellerhub_gql06') => {
  const posts = [];
  return { posts, db, post: async (path, body) => { posts.push({ path, body }); return { docs: [] }; } };
};

test('the app endpoint refuses introspection and still suggests argument names', () => {
  const rules = [...specifiedRules, NoSchemaIntrospectionCustomRule];
  const intro = validate(gql.schemas.app, parse('{ __schema { queryType { name } } }'), rules);
  assert.match(intro[0].message, /introspection/i);
  const hint = validate(gql.schemas.app, parse('{ search(text: "lamp", price_range: "1 2") { sku } }'), rules);
  assert.match(hint[0].message, /Did you mean "priceRange"\?/);
  assert.equal(validate(gql.schemas.web, parse('{ __type(name: "Query") { name } }'), specifiedRules).length, 0);
});

test('GQL-01: where takes brand and maxPrice; status and audience are set last', async () => {
  const db = fakeDb();
  await rejects(api.products(db, { first: 5, where: { status: 'upcoming' } }));
  await rejects(api.products(db, { first: 5, where: { brand: { $ne: 'x' } } }));
  await api.products(db, { category: 'kitchen', first: 5, where: { brand: 'Aurion', maxPrice: 200 } });
  assert.deepEqual(db.calls[0].filter, { categoryId: { $eq: 'kitchen' }, brand: { $eq: 'Aurion' }, priceCents: { $lte: 20000 },
    status: 'published', audience: 'consumer' });
});

test('GQL-02: the listings filter is typed and status "live" is set last', async () => {
  const c = couch('nm2_sellerhub_gql02');
  await rejects(api.listings(c, { status: { $ne: 'live' } }, 20));
  await rejects(api.listings(c, { category: { $gt: null } }, 20));
  await api.listings(c, { category: 'home', seller: 'S-1043' }, 20);
  assert.deepEqual(c.posts[0].body.selector, { type: 'listing', category: { $eq: 'home' }, seller_id: { $eq: 'S-1043' }, status: 'live' });
});

test('GQL-03: the code must be a code string, and every check counts (10 a minute)', async () => {
  const db = fakeDb();
  const req = { db, ip: '203.0.113.9', binding: { lab: 'GQL-03' } };
  assert.equal(await api.priceListAccess(req, { $regex: '^TPL-' }), null);
  assert.equal(db.calls.length, 0);
  await api.priceListAccess(req, 'TPL-AB23CD');
  assert.deepEqual(db.calls[0].filter, { code: { $eq: 'TPL-AB23CD' }, active: true });
  for (let i = 0; i < 8; i += 1) await api.priceListAccess(req, 'TPL-AAAAAA');
  await assert.rejects(api.priceListAccess(req, 'TPL-AAAAAA'), /Too many checks/);
});

test('GQL-04: priceRange is two whole numbers sent as PARAMS', async () => {
  const sent = [];
  const client = { sendCommand: async (cmd) => { sent.push(cmd); return [0]; } };
  await rejects(api.appSearch(client, ['lamp'], '0 +inf] | @audience:{trade} @price:[0 +inf', 20));
  await api.appSearch(client, ['lamp'], '10 300', 20);
  assert.deepEqual(sent[0].slice(2, 10), ['@status:{published} @audience:{consumer} @name:($t0*) @price:[$pmin $pmax]',
    'PARAMS', '6', 't0', 'lamp', 'pmin', '10', 'pmax']);
});

test('GQL-05: the device token must be a token string, compared in the shop', async () => {
  const user = { _id: new ObjectId(), emailLower: 'admin@nexamart2.example' };
  const db = fakeDb(user);
  await rejects(api.deviceSignIn(db, { email: 'admin@nexamart2.example', deviceToken: { $ne: '' } }));
  assert.equal(db.calls.length, 0);
  assert.equal(await api.deviceSignIn(db, { email: 'Admin@NexaMart2.example', deviceToken: `dt_${'a'.repeat(40)}` }), null);
  assert.deepEqual(db.calls[0].filter, { emailLower: { $eq: 'admin@nexamart2.example' } });
  assert.deepEqual(db.calls[1].filter, { userId: user._id, revoked: false });
});

test('GQL-06: a view stores YYYY-MM strings only and runs in the seller partition', async () => {
  const db = fakeDb();
  const seller = { _id: new ObjectId(), sellerId: 'S-1043' };
  await rejects(api.saveView(db, seller, 'All', { seller_id: { $gt: null } }));
  await rejects(api.saveView(db, seller, 'All', { period: { $gt: '' } }));
  await api.saveView(db, seller, 'June', { period: '2026-06' });
  assert.deepEqual(db.calls.at(-1).doc.filter, { period: '2026-06' });
  const c = couch();
  await api.viewStatements(c, seller, { filter: { seller_id: { $gt: null }, period: '2026-06' } });
  assert.equal(c.posts[0].path, '/nm2_sellerhub_gql06/_partition/S-1043/_find');
  assert.deepEqual(c.posts[0].body.selector, { type: 'statement', period: { $eq: '2026-06' } });
});

test('GQL-07: related takes sameBrand only and queries products', async () => {
  const db = fakeDb();
  const product = { _id: new ObjectId(), categoryId: 'home', brand: 'Hearthline' };
  await rejects(api.related(db, product, 4, { from: 'users', pipeline: [] }));
  await rejects(api.related(db, product, 4, { sameBrand: 'yes' }));
  await api.related(db, product, 4, { sameBrand: true });
  assert.equal(db.calls[0].name, 'products');
  assert.deepEqual(db.calls[0].filter, { brand: { $eq: 'Hearthline' }, _id: { $ne: product._id }, status: 'published', audience: 'consumer' });
});

test('GQL-08: the code is read by its exact key, and every operation counts (12 a minute)', async () => {
  const sent = [];
  const r = { sendCommand: async (cmd) => { sent.push(cmd); return 0; } };
  const req = { ip: '203.0.113.10', binding: { lab: 'GQL-08' } };
  assert.equal(await api.earlyAccess(r, 'nm2:gql08', 'A*', req), null);
  assert.equal(sent.length, 0);
  await api.earlyAccess(r, 'nm2:gql08', 'AB23CD', req);
  assert.deepEqual(sent[0], ['EXISTS', 'nm2:gql08:ea:AB23CD']);
  for (let i = 0; i < 10; i += 1) await api.earlyAccess(r, 'nm2:gql08', 'AAAAAA', req);
  await assert.rejects(api.earlyAccess(r, 'nm2:gql08', 'AAAAAA', req), /Too many checks/);
});
