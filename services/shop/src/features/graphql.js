'use strict';
// The marketplace GraphQL API (graphql-js). Labs GQL-01 to GQL-08.
//
//   POST /graphql      the website's marketplace page and partners: introspection on; also takes a batch, an array of
//                      up to 40 operations, as Apollo-style clients send.
//   POST /graphql/app  the new mobile app's endpoint: introspection off, no batches.
//
// Bodies are JSON ({"query", "variables", "operationName"}). Signed-in fields use the website's session cookie.
// JSON and DeviceToken are custom scalars declared in the schema without parsing rules, so they take any JSON value;
// the resolvers check what they receive.
const express = require('express');
const crypto = require('crypto');
const { buildSchema, parse, validate, execute, specifiedRules, visit, NoSchemaIntrospectionCustomRule, GraphQLError, Kind } = require('graphql');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const { search } = require('../db');
const { createSession } = require('../context');
const V = require('../validation');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });
const CATEGORY_IDS = ['home', 'kitchen', 'audio', 'computing', 'cameras', 'outdoors', 'fitness', 'garden', 'toys', 'office', 'software', 'gift-cards'];
const PRODUCT = { _id: 1, sku: 1, name: 1, brand: 1, categoryId: 1, priceCents: 1, rating: 1, slug: 1, status: 1, audience: 1 };
const LISTING_FIELDS = ['_id', 'seller_id', 'seller_name', 'title', 'category', 'price', 'status'];
const STATEMENT_FIELDS = ['_id', 'seller_id', 'seller_name', 'period', 'gross', 'fees', 'net'];
const LIMITS = { 'price-list': 10, 'early-access': 12 }; // checks a minute per client
const BATCH_MAX = 40;

const WEB_SDL = `
"Any JSON value."
scalar JSON
"The token the NexaMart2 app stored when the device was registered: dt_ followed by 40 hex characters."
scalar DeviceToken

type Query {
  "Published products, best rated first."
  products(category: String, first: Int = 12, "Extra conditions for internal merchandising tools." where: JSON): [Product!]!
  "One published product."
  product(sku: String!): Product
  "Listings from Seller Hub sellers. filter: category or seller, for example {\\"category\\": \\"home\\"}."
  listings(filter: JSON, first: Int = 20): [Listing!]!
  "Trade customers: check an access code for a trade price list. 10 checks a minute."
  priceListAccess(code: JSON!): PriceListAccess!
  "Launch early access: is this invitation code valid? Once per operation, 12 checks a minute."
  earlyAccess(code: String!): Boolean!
  "The signed-in account, or null."
  me: Viewer
}

type Mutation {
  "Sign in on a registered device with the token the app stored."
  signInWithDevice(input: DeviceSignInInput!): SignInResult!
  "Seller Hub: save a statements view. filter: period (YYYY-MM), or from and to."
  saveStatementView(name: String!, filter: JSON!): StatementView!
}

input DeviceSignInInput {
  email: String!
  deviceToken: DeviceToken!
}

type SignInResult {
  ok: Boolean!
  name: String
}

type Product {
  sku: String!
  name: String!
  brand: String
  category: String
  price: Float
  rating: Float
  url: String
  "Products like this one. options: {\\"sameBrand\\": true} for the same brand instead of the same category."
  related(first: Int = 4, options: JSON): [RelatedProduct!]!
}

type RelatedProduct {
  id: ID!
  sku: String
  name: String
  price: Float
}

type Listing {
  id: ID!
  seller: String
  title: String
  category: String
  price: Float
  status: String
}

type PriceListAccess {
  valid: Boolean!
  name: String
  discountPct: Int
}

type Viewer {
  name: String!
  email: String!
  sellerId: String
  statementViews: [StatementView!]!
}

type StatementView {
  id: ID!
  name: String!
  statements: [Statement!]!
}

type Statement {
  id: ID!
  seller: String
  period: String!
  gross: Float
  fees: Float
  net: Float
}
`;

const APP_SDL = `
type Query {
  "Catalogue search for the app."
  search(text: String!, "Price range in dollars: min and max separated by a space." priceRange: String, first: Int = 20): [SearchHit!]!
  "The API version the app talks to."
  apiVersion: String!
}

type SearchHit {
  id: ID!
  sku: String!
  name: String!
  brand: String
  category: String
  price: Float
  status: String
}
`;

const fail = (message) => new GraphQLError(message);

// Per-client allowances (checks a minute), kept in memory per shop process.
const windows = new Map();
function take(req, name) {
  const who = `${req.binding ? req.binding.lab : 'live'}:${name}:${req.session ? req.session._id : req.ip}`;
  const now = Date.now();
  let w = windows.get(who);
  if (!w || now - w.start > 60000) {
    w = { start: now, n: 0 };
    windows.set(who, w);
    if (windows.size > 5000) windows.clear();
  }
  w.n += 1;
  if (w.n > LIMITS[name]) throw fail(`Too many checks: ${LIMITS[name]} a minute.`);
}

function first(n, max, def) {
  if (n === undefined || n === null) return def;
  if (!Number.isInteger(n) || n < 1 || n > max) throw fail(`first is 1 to ${max}.`);
  return n;
}

function signedIn(req, role) {
  const u = req.user;
  if (!u || (role && !(u.roles || []).includes(role))) throw fail(role === 'seller' ? 'Sign in to Seller Hub.' : 'Please sign in.');
  return u;
}

const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ------------------------------------------------------------------ GQL-01: products(where)
// #region NM2:GQL-01 secure
// where takes only the documented conditions, brand (text) and maxPrice (whole dollars), compared with $eq/$lte;
// status and audience are set last by the server.
async function products(db, { category, first: n, where }) {
  const filter = {};
  if (category !== undefined && category !== null) filter.categoryId = { $eq: V.oneOf(category, CATEGORY_IDS, { field: 'category' }) };
  if (where !== undefined && where !== null) {
    if (!plain(where)) throw new V.BadInput('where takes brand and maxPrice.');
    for (const [k, value] of Object.entries(where)) {
      if (k === 'brand') filter.brand = { $eq: V.text(value, { max: 60, field: 'brand' }) };
      else if (k === 'maxPrice') filter.priceCents = { $lte: V.int(value, { min: 1, max: 100000, field: 'maxPrice' }) * 100 };
      else throw new V.BadInput('where takes brand and maxPrice.');
    }
  }
  filter.status = 'published';
  filter.audience = 'consumer';
  return db.collection('products').find(filter, { projection: PRODUCT, ...opts() }).sort({ 'rating.count': -1 }).limit(n).toArray();
}
// #endregion

// ------------------------------------------------------------------ GQL-02: listings(filter)
// #region NM2:GQL-02 secure
// filter takes category and seller as text compared with $eq; status is set last by the server, so only live
// listings are ever selected.
async function listings(couch, filter, n) {
  const selector = { type: 'listing' };
  if (filter !== undefined && filter !== null) {
    if (!plain(filter)) throw new V.BadInput('filter takes category and seller.');
    for (const [k, value] of Object.entries(filter)) {
      if (k === 'category') selector.category = { $eq: V.oneOf(value, CATEGORY_IDS, { field: 'category' }) };
      else if (k === 'seller') selector.seller_id = { $eq: V.text(value, { max: 6, pattern: /^S-[0-9]{4}$/, field: 'seller' }) };
      else throw new V.BadInput('filter takes category and seller.');
    }
  }
  selector.status = 'live';
  return couch.post(`/${couch.db}/_find`, { selector, fields: LISTING_FIELDS, limit: n });
}
// #endregion

// ------------------------------------------------------------------ GQL-03: priceListAccess(code)
// #region NM2:GQL-03 secure
// Every check counts against the allowance (aliases and batched operations included). The code must be a string of
// the documented shape, compared with $eq.
async function priceListAccess(req, code) {
  take(req, 'price-list');
  if (typeof code !== 'string' || !/^TPL-[A-Z0-9]{6}$/.test(code)) return null;
  return req.db.collection('price_lists').findOne({ code: { $eq: code }, active: true }, opts());
}
// #endregion

// ------------------------------------------------------------------ GQL-04: the app's search(priceRange)
// #region NM2:GQL-04 secure
// The words and both ends of the price range are query parameters (PARAMS); priceRange must be two whole numbers.
async function appSearch(client, words, priceRange, n) {
  const params = [];
  const terms = words.map((w, i) => { params.push(`t${i}`, w); return i === words.length - 1 ? `$t${i}*` : `$t${i}`; });
  let q = `@status:{published} @audience:{consumer} @name:(${terms.join(' ')})`;
  if (priceRange !== undefined && priceRange !== null) {
    const m = /^([0-9]{1,6}) ([0-9]{1,6})$/.exec(priceRange);
    if (!m) throw new V.BadInput('priceRange is two whole numbers of dollars, min and max: "20 150".');
    q += ' @price:[$pmin $pmax]';
    params.push('pmin', m[1], 'pmax', m[2]);
  }
  return client.sendCommand(['FT.SEARCH', 'nm2:idx:catalog', q, 'PARAMS', String(params.length), ...params,
    'LIMIT', '0', String(n), 'DIALECT', '2']);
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

// ------------------------------------------------------------------ GQL-05: signInWithDevice
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

// #region NM2:GQL-05 secure
// The device token must be a string of the documented shape. The account is found by its exact address, and the
// token is compared in the shop, in constant time, with the account's active devices.
async function deviceSignIn(db, input) {
  const email = V.email(input.email, { field: 'email' }).toLowerCase();
  const token = input.deviceToken;
  if (typeof token !== 'string' || !/^dt_[0-9a-f]{40}$/.test(token)) throw new V.BadInput('deviceToken is not valid.');
  const user = await db.collection('users').findOne({ emailLower: { $eq: email } }, opts());
  if (!user) return null;
  const devices = await db.collection('devices').find({ userId: user._id, revoked: false }, opts()).toArray();
  return devices.some((d) => typeof d.token === 'string' && crypto.timingSafeEqual(sha(d.token), sha(token))) ? user : null;
}
// #endregion

// ------------------------------------------------------------------ GQL-06: statement views (stored, run later)
const PERIOD_RE = /^[0-9]{4}-[0-9]{2}$/;

// #region NM2:GQL-06 secure
// A view stores only the documented filter, period or from/to, as YYYY-MM strings. Its statements are read inside
// the seller's own partition with a selector built here from those strings.
async function saveView(db, seller, name, filter) {
  if (!plain(filter)) throw new V.BadInput('filter takes period, or from and to (YYYY-MM).');
  const f = {};
  for (const [k, value] of Object.entries(filter)) {
    if (!['period', 'from', 'to'].includes(k)) throw new V.BadInput('filter takes period, or from and to (YYYY-MM).');
    f[k] = V.text(value, { max: 7, pattern: PERIOD_RE, field: k });
  }
  const doc = { userId: seller._id, name, filter: f, createdAt: new Date() };
  await db.collection('statement_views').insertOne(doc);
  return doc;
}

async function viewStatements(couch, seller, view) {
  const f = view.filter || {};
  const selector = { type: 'statement' };
  if (typeof f.period === 'string') selector.period = { $eq: f.period };
  else if (typeof f.from === 'string' || typeof f.to === 'string') {
    selector.period = { ...(typeof f.from === 'string' && { $gte: f.from }), ...(typeof f.to === 'string' && { $lte: f.to }) };
  }
  return couch.post(`/${couch.db}/_partition/${encodeURIComponent(seller.sellerId)}/_find`, { selector, fields: STATEMENT_FIELDS, limit: 100 });
}
// #endregion

// ------------------------------------------------------------------ GQL-07: Product.related(options)
// #region NM2:GQL-07 secure
// options takes only sameBrand (true or false); the query is built here on the products collection, so no option
// names a stage, a collection or a field.
async function related(db, product, n, options) {
  let sameBrand = false;
  if (options !== undefined && options !== null) {
    if (!plain(options)) throw new V.BadInput('options takes sameBrand (true or false).');
    for (const [k, value] of Object.entries(options)) {
      if (k !== 'sameBrand' || typeof value !== 'boolean') throw new V.BadInput('options takes sameBrand (true or false).');
      sameBrand = value;
    }
  }
  const key = sameBrand ? 'brand' : 'categoryId';
  return db.collection('products').find({ [key]: { $eq: product[key] }, _id: { $ne: product._id }, status: 'published', audience: 'consumer' },
    { projection: PRODUCT, ...opts() }).sort({ 'rating.count': -1 }).limit(n).toArray();
}
// #endregion

// ------------------------------------------------------------------ GQL-08: earlyAccess(code)
// #region NM2:GQL-08 secure
// Every check counts against the allowance, batched operations included. The code must be six letters or digits,
// and the key is read by its exact name (EXISTS), never by a pattern.
async function earlyAccess(r, prefix, code, req) {
  take(req, 'early-access');
  if (!/^[A-Z0-9]{6}$/.test(code)) return null;
  const key = `${prefix}:ea:${code}`;
  return (await r.sendCommand(['EXISTS', key])) ? key : null;
}
// #endregion

// ------------------------------------------------------------------ resolvers
const productOut = {
  category: (p) => p.categoryId,
  price: (p) => (typeof p.priceCents === 'number' ? p.priceCents / 100 : null),
  rating: (p) => (p.rating ? p.rating.avg : null),
  url: (p) => (p.status === 'published' && p.slug ? `/products/${p.slug}` : null),
  related: async (p, args, { req }) => {
    const n = first(args.first, 20, 4);
    const v = vuln(req, 'GQL-07');
    const rows = v ? await v.related(req.db, p, n, args.options, opts()) : await related(req.db, p, n, args.options);
    await observe(req, { feature: 'graphql.product.related', ids: rows.map((r) => r._id).filter(Boolean) });
    return rows;
  },
};

const WEB_RESOLVERS = {
  Query: {
    products: async (_, args, { req }) => {
      const n = first(args.first, 50, 12);
      const v = vuln(req, 'GQL-01');
      const rows = v ? await v.products(req.db, { ...args, first: n }, { projection: PRODUCT, ...opts() }) : await products(req.db, { ...args, first: n });
      await observe(req, { feature: 'graphql.products', ids: rows.map((p) => p._id) });
      return rows;
    },
    product: async (_, { sku }, { req }) => req.db.collection('products').findOne(
      { sku: { $eq: V.text(sku, { max: 16, field: 'sku' }) }, status: 'published', audience: 'consumer' }, { projection: PRODUCT, ...opts() }),
    listings: async (_, args, { req }) => {
      const n = first(args.first, 50, 20);
      const v = vuln(req, 'GQL-02');
      const out = v ? await v.listings(req.inst.couch, args.filter, n, LISTING_FIELDS) : await listings(req.inst.couch, args.filter, n);
      const docs = (out && out.docs) || [];
      await observe(req, { feature: 'graphql.listings', ids: docs.map((d) => d._id).filter(Boolean) });
      return docs;
    },
    priceListAccess: async (_, { code }, { req }) => {
      const v = vuln(req, 'GQL-03');
      const doc = v ? await v.priceListAccess(req, code, take, opts()) : await priceListAccess(req, code);
      // Confirmed only by the exact code: a pattern that matches proves nothing.
      const exact = doc && typeof code === 'string' && code === doc.code;
      await observe(req, { feature: 'graphql.pricelist', kind: 'confirmed', ids: exact ? [doc._id] : [] });
      return doc ? { valid: true, name: doc.name, discountPct: exact ? doc.discountPct : null } : { valid: false };
    },
    earlyAccess: async (_, { code }, { req }) => {
      const r = await req.inst.dropsClient();
      const prefix = req.inst.conn.drops.ns.split(':drop:')[0];
      const v = vuln(req, 'GQL-08');
      const key = v ? await v.earlyAccess(r, prefix, code, req, take) : await earlyAccess(r, prefix, code, req);
      if (!key) return false;
      if (key === `${prefix}:ea:${code}`) {
        const id = await r.sendCommand(['HGET', key, 'id']);
        await observe(req, { feature: 'graphql.earlyaccess', kind: 'confirmed', ids: id ? [String(id)] : [] });
      }
      return true;
    },
    me: (_, __, { req }) => req.user || null,
  },
  Mutation: {
    signInWithDevice: async (_, { input }, { req, res }) => {
      const v = vuln(req, 'GQL-05');
      let user;
      try {
        user = v ? await v.deviceSignIn(req.db, input, opts()) : await deviceSignIn(req.db, input);
      } catch (e) {
        if (e.name !== 'MongoServerError') throw e;
        user = null;
      }
      if (!user) return { ok: false };
      await createSession(req, res, user, 'device-token', user.type === 'staff' ? 'staff' : 'customer');
      return { ok: true, name: user.name ? `${user.name.first} ${user.name.last}` : null };
    },
    saveStatementView: async (_, { name, filter }, { req }) => {
      const seller = signedIn(req, 'seller');
      const label = V.text(name, { max: 60, field: 'name' });
      const v = vuln(req, 'GQL-06');
      return v ? v.saveView(req.db, seller, label, filter) : saveView(req.db, seller, label, filter);
    },
  },
  Product: productOut,
  RelatedProduct: {
    id: (d) => String(d._id),
    price: (d) => (typeof d.priceCents === 'number' ? d.priceCents / 100 : null),
  },
  Listing: { id: (d) => d._id, seller: (d) => d.seller_name },
  Viewer: {
    name: (u) => (u.name ? `${u.name.first} ${u.name.last}` : u.username || ''),
    email: (u) => u.email || '',
    sellerId: (u) => u.sellerId || null,
    statementViews: async (u, _, { req }) => {
      signedIn(req, 'seller');
      return req.db.collection('statement_views').find({ userId: u._id }, opts()).sort({ createdAt: -1 }).limit(10).toArray();
    },
  },
  StatementView: {
    id: (d) => String(d._id),
    statements: async (view, _, { req }) => {
      const seller = signedIn(req, 'seller');
      const v = vuln(req, 'GQL-06');
      let out;
      try {
        out = v ? await v.viewStatements(req.inst.couch, seller, view, STATEMENT_FIELDS) : await viewStatements(req.inst.couch, seller, view);
      } catch (e) {
        if (e.status === 502) throw fail('This view could not be read.');
        throw e;
      }
      const docs = (out && out.docs) || [];
      await observe(req, { feature: 'graphql.statementviews', ids: docs.map((d) => d._id).filter(Boolean) });
      return docs;
    },
  },
  Statement: { id: (d) => d._id, seller: (d) => d.seller_name },
};

const APP_RESOLVERS = {
  Query: {
    apiVersion: () => '2.0',
    search: async (_, args, { req }) => {
      const words = V.text(args.text, { min: 2, max: 60, field: 'text' }).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 4);
      const n = first(args.first, 50, 20);
      const client = await search();
      const v = vuln(req, 'GQL-04');
      let reply;
      try {
        reply = v ? await v.appSearch(client, words, args.priceRange, n) : await appSearch(client, words, args.priceRange, n);
      } catch (e) {
        if (e instanceof V.BadInput) throw e;
        throw fail('The search could not be run.');
      }
      const rows = parseSearch(reply);
      await observe(req, { feature: 'graphql.app.search', ids: rows.map((r) => r.id) });
      return rows;
    },
  },
  SearchHit: {
    id: (r) => r.id,
    sku: (r) => r.key.replace(/^nm2:prod:/, ''),
    price: (r) => (r.price === undefined ? null : Number(r.price)),
  },
};

function makeSchema(sdl, resolvers) {
  const schema = buildSchema(sdl);
  for (const [typeName, fields] of Object.entries(resolvers)) {
    const type = schema.getType(typeName);
    for (const [field, resolve] of Object.entries(fields)) type.getFields()[field].resolve = resolve;
  }
  return schema;
}

const WEB = { schema: makeSchema(WEB_SDL, WEB_RESOLVERS), rules: specifiedRules };
const APP = { schema: makeSchema(APP_SDL, APP_RESOLVERS), rules: [...specifiedRules, NoSchemaIntrospectionCustomRule] };

// ------------------------------------------------------------------ HTTP
function format(e) {
  const orig = e.originalError;
  let message = e.message;
  if (orig && !(orig instanceof GraphQLError)) {
    if (orig instanceof V.BadInput) message = orig.message;
    else if (orig.name === 'MongoServerError' || orig.status === 502) message = 'The query could not be run.';
    else {
      console.error(`graphql: ${orig.name}`);
      message = 'Internal error.';
    }
  }
  return { message, ...(e.locations && { locations: e.locations }), ...(e.path && { path: e.path }) };
}

function countFields(document, name) {
  let n = 0;
  visit(document, { [Kind.FIELD]: (node) => { if (node.name.value === name) n += 1; } });
  return n;
}

async function runOperation(req, res, api, op) {
  if (!plain(op) || typeof op.query !== 'string') return { errors: [{ message: 'Send {"query": "…"} with optional "variables" and "operationName".' }] };
  let document;
  try {
    document = parse(op.query, { maxTokens: 6000 });
  } catch (e) {
    return { errors: [format(e)] };
  }
  const errors = validate(api.schema, document, api.rules);
  if (errors.length) return { errors: errors.map(format) };
  if (countFields(document, 'earlyAccess') > 1) return { errors: [{ message: 'earlyAccess may be asked once per operation.' }] };
  const result = await execute({
    schema: api.schema, document, contextValue: { req, res },
    variableValues: plain(op.variables) ? op.variables : undefined,
    operationName: typeof op.operationName === 'string' ? op.operationName : undefined,
  });
  return { ...(result.errors && { errors: result.errors.map(format) }), ...(result.data !== undefined && { data: result.data }) };
}

function endpoint(api, batches) {
  return async (req, res) => {
    if (!req.is('application/json')) return res.status(415).json({ errors: [{ message: 'Send application/json.' }] });
    const body = req.body;
    if (Array.isArray(body)) {
      if (!batches) return res.status(400).json({ errors: [{ message: 'This endpoint takes one operation per request.' }] });
      if (!body.length || body.length > BATCH_MAX) return res.status(400).json({ errors: [{ message: `A batch holds 1 to ${BATCH_MAX} operations.` }] });
      const out = [];
      for (const op of body) out.push(await runOperation(req, res, api, op));
      return res.json(out);
    }
    return res.json(await runOperation(req, res, api, body));
  };
}

const notGet = (req, res) => res.status(405).set('Allow', 'POST').json({ errors: [{ message: 'Send POST with a JSON body.' }] });
router.get(['/graphql', '/graphql/app'], notGet);
router.post('/graphql', endpoint(WEB, true));
router.post('/graphql/app', endpoint(APP, false));
router.get('/marketplace', (req, res) => res.render('marketplace.njk', { title: 'Marketplace | NexaMart2' }));

module.exports = router;
module.exports.secure = { products, listings, priceListAccess, appSearch, deviceSignIn, saveView, viewStatements, related, earlyAccess };
module.exports.schemas = { web: WEB.schema, app: APP.schema };
