'use strict';
// The hub and store-tablet GraphQL APIs (graphql-js). Labs GQL-VH-01 to GQL-INS-04 (PLAN.md §13).
//
//   POST /graphql/hub     gift registries, wishlists, reviewer rewards, trade quotes, the catalogue team's campaign
//                         report and Seller Hub dashboard widgets: introspection on, batches of up to 40 operations.
//   POST /graphql/stores  the store tablets: stock and restock overrides; introspection off, no batches.
//
// Same conventions as /graphql (features/graphql.js): JSON bodies, the website's session cookie. JSON is a custom
// scalar without parsing rules; SafeFilter checks a filter written in the query text. The pages that go with these
// fields (the registry, the merchandising report, the Seller Hub dashboard) are in features/hard-pages.js.
const express = require('express');
const crypto = require('crypto');
const { buildSchema, parse, validate, execute, specifiedRules, visit, valueFromASTUntyped, NoSchemaIntrospectionCustomRule,
  GraphQLError, Kind } = require('graphql');
const config = require('../config');
const { vuln } = require('../dispatch');
const { observe } = require('../observe');
const { withJsSlot } = require('../jslimit');
const { createSession } = require('../context');
const V = require('../validation');

const router = express.Router();
const opts = () => ({ maxTimeMS: config.maxQueryMs });
const BATCH_MAX = 40;
const MAX_DEPTH = 8;
const LIMITS = { 'registry-access': 10 }; // checks a minute per client
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const sameText = (a, b) => typeof a === 'string' && typeof b === 'string' && crypto.timingSafeEqual(sha(a), sha(b));
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (message) => new GraphQLError(message);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const REGISTRY_ID = /^REG-[0-9]{4}$/;

const HUB_SDL = `
"Any JSON value."
scalar JSON
"A filter on a wishlist's owner: owner fields (ownerName, ownerCity) and text values. Operators are refused."
scalar SafeFilter

type Query {
  "Gift registries. search: the couple's or family's name."
  registries(search: String, "Internal: extra conditions for the registry team's tools." where: JSON): [Registry!]!
  "Check a private registry's passcode before opening it. At most 3 checks per operation and 10 a minute."
  registryAccess(registry: ID!, passcode: JSON!): Boolean!
  "The registry page: is this the passcode on the invitation card?"
  registryUnlock(id: ID!, passcode: JSON!): Boolean!
  "Public wishlists. text: words of the wishlist's name."
  wishlistSearch(input: WishlistSearchInput!): [Wishlist!]!
  "Reviewer rewards: the top reviewers."
  topReviewers: [Reviewer!]!
  "Reviewer rewards: reviews and helpful votes under your nickname."
  myReviewStats: ReviewStats!
  "Catalogue managers: weekly sales of a campaign (autumn-2026, black-friday-2026). stages: MongoDB pipeline stages ($group, $sort, $limit) applied after the campaign filter."
  campaignReport(campaign: String!, stages: [JSON!]): [JSON!]!
  "Trade customers: a quote at your trade price sheet."
  tradeQuote(input: TradeQuoteInput!): TradeQuote!
  "Trade customers: check a price sheet's 10-character access code (from the trade agreement)."
  priceSheetCodeCheck(id: ID!, code: JSON!): Boolean!
}

type Mutation {
  "Reviewer rewards: the nickname shown with your reviews."
  setReviewerNickname(nickname: String!): ReviewStats!
  "Reviewer rewards: pool points from a member's account into yours with that member's 6-digit transfer PIN (transferPin)."
  transferPoints(from: String!, points: Int!, pin: String!): Transfer!
  "Back-office sign-in of the 2019 client."
  staffSignIn(input: StaffSignInInput!): SignInResult! @deprecated(reason: "Use the staff sign-in page (/admin/login).")
  "Seller Hub dashboard: add a widget. config: {title, metric: payouts, range: {from, to}} with months of 2026 (YYYY-MM)."
  saveDashboardWidget(config: JSON!): Widget!
}

input WishlistSearchInput {
  text: String
  owner: WishlistOwnerInput
}

input WishlistOwnerInput {
  "Owner fields to match, for example {ownerCity: \\"Valden\\"}."
  match: SafeFilter
}

input StaffSignInInput {
  username: String!
  "SHA-1 digest of the password (40 hex digits), as the 2019 back-office client sent it."
  legacyDigest: JSON!
}

input TradeQuoteInput {
  sku: String!
  quantity: Int!
  account: TradeAccountInput
}

input TradeAccountInput {
  "Which of your trade accounts, for example {\\"accountNo\\": \\"TA-1001\\"}."
  match: JSON
}

type Registry {
  id: ID!
  couple: String!
  event: String
  date: String
  private: Boolean!
  items: [String!]!
}

type Wishlist {
  id: ID!
  name: String!
  owner: String
  city: String
  items: Int
  visibility: String
}

type Reviewer {
  nickname: String!
  name: String
  reviews: Int
}

type ReviewStats {
  nickname: String
  reviews: Int!
  helpfulVotes: Int!
}

type Transfer {
  ok: Boolean!
  from: String
  points: Int
}

type SignInResult {
  ok: Boolean!
  name: String
}

type TradeQuote {
  accountNo: String!
  company: String!
  priceSheet: ID!
  sku: String!
  quantity: Int!
  unitPrice: Float
  total: Float
}

type Widget {
  id: ID!
  title: String!
}
`;

const STORES_SDL = `
type Query {
  "Units of a product at a store."
  storeStock(store: String!, sku: String!): Int!
  "Store managers: allow a restock above the weekly limit with the store's 6-character override code."
  restockOverride(store: String!, code: String!): Boolean!
  apiVersion: String!
}
`;

// Per-client allowances (checks a minute), kept in memory per shop process.
const windows = new Map();
function take(req, name, n = 1) {
  const who = `${req.binding ? req.binding.lab : 'live'}:${name}:${req.session ? req.session._id : req.ip}`;
  const now = Date.now();
  let w = windows.get(who);
  if (!w || now - w.start > 60000) {
    w = { start: now, n: 0 };
    windows.set(who, w);
    if (windows.size > 5000) windows.clear();
  }
  w.n += n;
  if (w.n > LIMITS[name]) throw fail(`Too many checks: ${LIMITS[name]} a minute.`);
}

function signedIn(req, role) {
  const u = req.user;
  if (!u || (role === 'seller' && !(u.roles || []).includes('seller')) || (role === 'customer' && u.type !== 'customer')) {
    throw fail(role === 'seller' ? 'Sign in to Seller Hub.' : 'Please sign in.');
  }
  return u;
}

function catalogueManager(req) {
  const u = req.user;
  if (!u || u.type !== 'staff') throw fail('Sign in with a staff account.');
  if (!(u.roles || []).includes('catalog_manager') && !(u.roles || []).includes('administrator')) throw fail('Catalogue managers only.');
  return u;
}

// ------------------------------------------------------------------ GQL-VH-01: registryAccess
// #region NM2:GQL-VH-01 secure
// Every registryAccess field in the document counts, fragments included, and every check that runs is charged
// against the allowance. The passcode must be a string of the documented shape, compared in the shop.
function countChecks(document) {
  let n = 0;
  visit(document, { [Kind.FIELD]: (node) => { if (node.name.value === 'registryAccess') n += 1; } });
  return n;
}

async function registryAccess(req, registry, passcode) {
  take(req, 'registry-access');
  if (typeof passcode !== 'string' || !/^[A-Z0-9]{8}$/.test(passcode)) return null;
  const doc = await req.db.collection('registries').findOne({ id: { $eq: registry }, visibility: 'private' }, opts());
  return doc && sameText(doc.passcode, passcode) ? doc : null;
}
// #endregion

// ------------------------------------------------------------------ GQL-VH-02: wishlistSearch (SafeFilter)
const OWNER_KEYS = ['ownerName', 'ownerCity'];

class FilterValue {
  constructor(value, source) {
    this.value = value;
    this.source = source;
  }
}

// The SafeFilter check, as the scalar applies it to a filter written in the query text (both builds).
function checkFilter(v) {
  if (!plain(v) || !Object.keys(v).length) throw new TypeError('SafeFilter: an object of owner fields (ownerName, ownerCity).');
  for (const [k, x] of Object.entries(v)) {
    if (!OWNER_KEYS.includes(k)) throw new TypeError(`SafeFilter: ${k} is not an owner field (ownerName, ownerCity).`);
    if (typeof x !== 'string' || !x || x.length > 40 || x.includes('$')) throw new TypeError(`SafeFilter: ${k} takes text without operators.`);
  }
  return v;
}

// #region NM2:GQL-VH-02 secure
// The filter is checked whatever way it arrived (query text or variables); each owner field is compared with $eq and
// the visibility scope is set last.
async function wishlistSearch(db, input) {
  const fv = input.owner && input.owner.match;
  const match = fv ? checkFilter(fv instanceof FilterValue ? fv.value : fv) : {};
  const filter = {};
  if (input.text !== undefined && input.text !== null) filter.name = { $regex: escapeRe(V.text(input.text, { max: 40, field: 'text' })), $options: 'i' };
  for (const [k, x] of Object.entries(match)) filter[k] = { $eq: x };
  filter.visibility = 'public';
  return db.collection('wishlists').find(filter, opts()).limit(50).toArray();
}
// #endregion

// ------------------------------------------------------------------ GQL-VH-03: restockOverride (store tablets)
// #region NM2:GQL-VH-03 secure
// The code must be six letters or digits, and the key is read by its exact name (EXISTS), never by a pattern.
async function restockOverride(r, ns, store, code) {
  if (typeof code !== 'string' || !/^[A-Z0-9]{6}$/.test(code)) return null;
  const key = `${ns}:restock:${store}:${code}`;
  return Number(await r.sendCommand(['EXISTS', key])) === 1 ? key : null;
}
// #endregion

// ------------------------------------------------------------------ GQL-VH-04: reviewer nicknames and stats
const NICKNAME = /^[A-Za-z0-9._-]{3,24}$/;

// #region NM2:GQL-VH-04 secure
// A nickname has the documented shape, and the statistics are read from the caller's own record: no JavaScript.
async function setNickname(db, me, nickname) {
  if (typeof nickname !== 'string' || !NICKNAME.test(nickname)) throw new V.BadInput('nickname is 3 to 24 letters, digits, dots, dashes or underscores.');
  await db.collection('reviewers').updateOne({ userId: me._id }, { $set: { nickname } });
  return nickname;
}

async function reviewStats(db, me) {
  const mine = await db.collection('reviewers').findOne({ userId: me._id }, opts());
  return mine ? { nickname: mine.nickname, reviews: mine.reviews || 0, helpfulVotes: mine.helpfulVotes || 0 }
    : { nickname: null, reviews: 0, helpfulVotes: 0 };
}
// #endregion

// ------------------------------------------------------------------ GQL-INS-01: legacy staff sign-in, campaign report
const REPORT_FIELDS = ['week', 'channel', 'region', 'orders', 'revenueCents'];
const GROUP_BY = ['$week', '$channel', '$region'];

// #region NM2:GQL-INS-01 secure
// The digest is 40 hex digits compared in the shop. Report stages are checked one by one: $group by week, channel
// or region with $sum accumulators of report fields, $sort on report fields and $limit; nothing else.
async function staffSignIn(db, input) {
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  const digest = input.legacyDigest;
  if (!/^[a-z]+\.[a-z]+$/.test(username) || typeof digest !== 'string' || !/^[0-9a-f]{40}$/.test(digest)) return null;
  const rec = await db.collection('staff_digests').findOne({ username: { $eq: username } }, opts());
  if (!rec || !sameText(rec.digest, digest)) return null;
  return db.collection('users').findOne({ type: 'staff', username: { $eq: username } }, opts());
}

function reportStage(stage) {
  const keys = plain(stage) ? Object.keys(stage) : [];
  const bad = () => new V.BadInput('stages: $group (by $week, $channel or $region, with $sum), $sort and $limit only.');
  if (keys.length !== 1) throw bad();
  const [op] = keys;
  const body = stage[op];
  if (op === '$limit') return { $limit: V.int(body, { min: 1, max: 100, field: '$limit' }) };
  if (op === '$sort') {
    if (!plain(body) || !Object.keys(body).length) throw bad();
    const out = {};
    for (const [k, d] of Object.entries(body)) {
      if (![...REPORT_FIELDS, '_id'].includes(k) && !/^[a-zA-Z]{1,20}$/.test(k)) throw bad();
      if (d !== 1 && d !== -1) throw bad();
      out[k] = d;
    }
    return { $sort: out };
  }
  if (op === '$group') {
    if (!plain(body) || !GROUP_BY.includes(body._id)) throw bad();
    const out = { _id: body._id };
    for (const [k, acc] of Object.entries(body)) {
      if (k === '_id') continue;
      const sum = plain(acc) && Object.keys(acc).length === 1 ? acc.$sum : undefined;
      if (!/^[a-zA-Z]{1,20}$/.test(k) || !(sum === 1 || ['$orders', '$revenueCents'].includes(sum))) throw bad();
      out[k] = { $sum: sum };
    }
    return { $group: out };
  }
  throw bad();
}

function reportPipeline(campaign, stages) {
  const list = stages === undefined || stages === null ? [] : stages;
  if (!Array.isArray(list) || list.length > 5) throw new V.BadInput('stages holds up to 5 stages.');
  return [{ $match: { campaign: { $eq: campaign } } }, { $project: Object.fromEntries(REPORT_FIELDS.map((f) => [f, 1])) },
    ...list.map(reportStage), { $limit: 100 }];
}
// #endregion

// ------------------------------------------------------------------ GQL-INS-02: registries(where), registryUnlock
// #region NM2:GQL-INS-02 secure
// where takes event only, as text compared with $eq, and the public scope is set last; the passcode is a string of
// the documented shape, compared in the shop.
async function registries(db, search, where) {
  const filter = {};
  if (search) filter.couple = { $regex: escapeRe(search), $options: 'i' };
  if (where !== undefined && where !== null) {
    if (!plain(where) || Object.keys(where).some((k) => k !== 'event')) throw new V.BadInput('where takes event.');
    if (where.event !== undefined) filter.event = { $eq: V.text(where.event, { max: 40, field: 'event' }) };
  }
  filter.visibility = 'public';
  return db.collection('registries').find(filter, { projection: { passcode: 0, fund: 0 }, ...opts() }).limit(20).toArray();
}

async function registryUnlock(db, id, passcode) {
  if (typeof passcode !== 'string' || !/^[A-Z0-9]{8}$/.test(passcode)) return null;
  const doc = await db.collection('registries').findOne({ id: { $eq: id } }, opts());
  return doc && sameText(doc.passcode, passcode) ? doc : null;
}
// #endregion

// ------------------------------------------------------------------ GQL-INS-03: dashboard widgets
const PERIOD = /^2026-(0[1-9]|1[0-2])$/;

// #region NM2:GQL-INS-03 secure
// Both ends of the range must be months of 2026 (YYYY-MM strings); the view is read between [seller, from] and
// [seller, to], and only the seller's own rows are kept.
function widgetConfig(config) {
  const c = plain(config) ? config : null;
  if (!c || typeof c.title !== 'string' || !c.title.trim() || c.title.length > 40) throw new V.BadInput('config.title is 1 to 40 characters.');
  if (c.metric !== 'payouts') throw new V.BadInput('config.metric is payouts.');
  const range = plain(c.range) ? c.range : {};
  if (typeof range.from !== 'string' || !PERIOD.test(range.from) || typeof range.to !== 'string' || !PERIOD.test(range.to)) {
    throw new V.BadInput('config.range.from and config.range.to are months of 2026 (YYYY-MM).');
  }
  return { title: c.title.trim(), metric: 'payouts', range: { from: range.from, to: range.to } };
}

async function widgetRows(couch, seller, cfg) {
  const { from, to } = cfg.range;
  if (typeof from !== 'string' || typeof to !== 'string' || !PERIOD.test(from) || !PERIOD.test(to)) return [];
  const q = new URLSearchParams({ startkey: JSON.stringify([seller.sellerId, from]), endkey: JSON.stringify([seller.sellerId, to]),
    include_docs: 'true', limit: '100' });
  const out = await couch.get(`/${couch.db}/_design/dashboard/_view/payouts_by_seller_period?${q}`);
  return (out.rows || []).map((r) => r.doc).filter((d) => d && d.seller_id === seller.sellerId);
}
// #endregion

// ------------------------------------------------------------------ GQL-INS-04: trade quotes and price sheet codes
// #region NM2:GQL-INS-04 secure
// The account match takes accountNo only, as text compared with $eq, and the caller's scope is set last; a price
// sheet code is a string of the documented shape, compared in the shop.
async function tradeAccount(db, me, match) {
  const filter = {};
  if (match !== undefined && match !== null) {
    if (!plain(match) || Object.keys(match).some((k) => k !== 'accountNo')) throw new V.BadInput('account.match takes accountNo.');
    if (match.accountNo !== undefined) filter.accountNo = { $eq: V.text(match.accountNo, { max: 7, pattern: /^TA-[0-9]{4}$/, field: 'accountNo' }) };
  }
  filter.userId = me._id;
  return db.collection('trade_accounts').findOne(filter, opts());
}

async function sheetCodeMatches(db, id, code) {
  if (typeof code !== 'string' || !/^[A-Z0-9]{10}$/.test(code)) return false;
  const doc = await db.collection('price_sheets').findOne({ _id: { $eq: id } }, opts());
  return !!doc && sameText(doc.accessCode, code);
}
// #endregion

// ------------------------------------------------------------------ resolvers
const mongoFailed = (e) => e && (e.name === 'MongoServerError' || e.name === 'BSONError');

function joinedIds(rows) {
  const ids = [];
  for (const row of rows) {
    for (const value of Object.values(row || {})) {
      if (Array.isArray(value)) value.forEach((d) => d && d._id !== undefined && ids.push(d._id));
    }
  }
  return ids;
}

function registryId(v) {
  return V.text(v, { max: 8, pattern: REGISTRY_ID, field: 'registry' });
}

const HUB_RESOLVERS = {
  Query: {
    registries: async (_, { search, where }, { req }) => {
      const term = search === undefined || search === null ? '' : V.text(search, { max: 60, field: 'search' });
      const v = vuln(req, 'GQL-INS-02');
      try {
        return v ? await v.registries(req.db, term, where, opts()) : await registries(req.db, term, where);
      } catch (e) {
        if (mongoFailed(e)) throw fail('The registries could not be read.');
        throw e;
      }
    },
    registryAccess: async (_, { registry, passcode }, { req }) => {
      const id = registryId(registry);
      const v = vuln(req, 'GQL-VH-01');
      let doc;
      try {
        doc = v ? await v.registryAccess(req.db, id, passcode, opts()) : await registryAccess(req, id, passcode);
      } catch (e) {
        if (!mongoFailed(e)) throw e;
        doc = null;
      }
      // Confirmed only by the exact passcode: a pattern that matches proves nothing.
      const exact = doc && typeof passcode === 'string' && passcode === doc.passcode;
      await observe(req, { feature: 'graphql.hub.registryaccess', kind: 'confirmed', ids: exact ? [doc._id] : [] });
      return !!doc;
    },
    registryUnlock: async (_, { id, passcode }, { req }) => {
      const rid = registryId(id);
      const v = vuln(req, 'GQL-INS-02');
      try {
        return !!(v ? await v.registryUnlock(req.db, rid, passcode, opts()) : await registryUnlock(req.db, rid, passcode));
      } catch (e) {
        if (mongoFailed(e)) return false;
        throw e;
      }
    },
    wishlistSearch: async (_, { input }, { req }) => {
      const v = vuln(req, 'GQL-VH-02');
      let rows;
      try {
        rows = v ? await v.wishlistSearch(req.db, input, opts()) : await wishlistSearch(req.db, input);
      } catch (e) {
        if (e instanceof TypeError || e instanceof RangeError) throw new V.BadInput(e.message);
        if (mongoFailed(e)) throw fail('The search could not be run.');
        throw e;
      }
      await observe(req, { feature: 'graphql.hub.wishlists', ids: rows.map((r) => r._id) });
      return rows;
    },
    topReviewers: async (_, __, { req }) => req.db.collection('reviewers').find({}, { projection: { transferPin: 0 }, ...opts() })
      .sort({ reviews: -1 }).limit(10).toArray(),
    myReviewStats: async (_, __, { req }) => {
      const me = signedIn(req, 'customer');
      const v = vuln(req, 'GQL-VH-04');
      try {
        return v ? (await withJsSlot(req, () => v.reviewStats(req.db, me, opts()))).value : await reviewStats(req.db, me);
      } catch (e) {
        if (mongoFailed(e)) throw fail('Your statistics could not be read.');
        throw e;
      }
    },
    campaignReport: async (_, { campaign, stages }, { req }) => {
      const staff = catalogueManager(req);
      const name = V.oneOf(campaign, ['autumn-2026', 'black-friday-2026'], { field: 'campaign' });
      const v = vuln(req, 'GQL-INS-01');
      let rows;
      try {
        const pipeline = v ? v.reportPipeline(name, stages) : reportPipeline(name, stages);
        rows = await req.db.collection('campaign_sales').aggregate(pipeline, opts()).toArray();
      } catch (e) {
        if (e instanceof RangeError) throw new V.BadInput(e.message);
        if (mongoFailed(e)) throw fail('The report could not be run.');
        throw e;
      }
      await observe(req, { feature: 'graphql.hub.campaignreport', ids: joinedIds(rows),
        actor: { id: String(staff._id), kind: 'staff', roles: staff.roles, region: staff.region || null } });
      return rows;
    },
    tradeQuote: async (_, { input }, { req }) => {
      const me = signedIn(req, 'customer');
      const sku = V.text(input.sku, { max: 16, field: 'sku' });
      const quantity = V.int(input.quantity, { min: 1, max: 500, field: 'quantity' });
      const v = vuln(req, 'GQL-INS-04');
      const match = input.account ? input.account.match : undefined;
      let account;
      try {
        account = v ? await v.tradeAccount(req.db, me, match, opts()) : await tradeAccount(req.db, me, match);
      } catch (e) {
        if (!mongoFailed(e)) throw e;
        account = null;
      }
      if (!account) throw fail('No trade account matches.');
      const product = await req.db.collection('products').findOne({ sku: { $eq: sku }, status: 'published' }, opts());
      if (!product) throw fail('Unknown product.');
      const unit = product.priceCents / 100;
      return { accountNo: account.accountNo, company: account.company, priceSheet: account.priceSheet, sku, quantity, unitPrice: unit,
        total: Math.round(unit * quantity * 100) / 100 };
    },
    priceSheetCodeCheck: async (_, { id, code }, { req }) => {
      signedIn(req, 'customer');
      const sheet = V.text(id, { max: 9, pattern: /^PS-[A-Z0-9]{4,6}$/, field: 'id' });
      const v = vuln(req, 'GQL-INS-04');
      try {
        return v ? await v.sheetCodeMatches(req.db, sheet, code, opts()) : await sheetCodeMatches(req.db, sheet, code);
      } catch (e) {
        if (mongoFailed(e)) return false;
        throw e;
      }
    },
  },
  Mutation: {
    setReviewerNickname: async (_, { nickname }, { req }) => {
      const me = signedIn(req, 'customer');
      const v = vuln(req, 'GQL-VH-04');
      try {
        if (v) await v.setNickname(req.db, me, nickname);
        else await setNickname(req.db, me, nickname);
      } catch (e) {
        if (e instanceof RangeError) throw new V.BadInput(e.message);
        throw e;
      }
      const mine = await req.db.collection('reviewers').findOne({ userId: me._id }, opts());
      return { nickname: mine ? mine.nickname : null, reviews: mine ? mine.reviews : 0, helpfulVotes: mine ? mine.helpfulVotes : 0 };
    },
    transferPoints: async (_, { from, points, pin }, { req }) => {
      const me = signedIn(req, 'customer');
      const nick = V.text(from, { max: 24, field: 'from' });
      const n = V.int(points, { min: 1, max: 100000, field: 'points' });
      const member = await req.db.collection('reviewers').findOne({ nickname: { $eq: nick } }, opts());
      if (!member || !/^[0-9]{6}$/.test(pin) || !sameText(member.transferPin, pin)) return { ok: false };
      if (String(member.userId) === String(me._id) || (member.points || 0) < n) return { ok: false };
      await req.db.collection('reviewers').updateOne({ _id: member._id }, { $inc: { points: -n } });
      await req.db.collection('reviewers').updateOne({ userId: me._id }, { $inc: { points: n } });
      await observe(req, { feature: 'graphql.hub.transferpoints', ids: [member._id] });
      return { ok: true, from: member.nickname, points: n };
    },
    staffSignIn: async (_, { input }, { req, res }) => {
      const v = vuln(req, 'GQL-INS-01');
      let user;
      try {
        user = v ? await v.staffSignIn(req.db, input, opts()) : await staffSignIn(req.db, input);
      } catch (e) {
        if (!mongoFailed(e)) throw e;
        user = null;
      }
      if (!user) return { ok: false };
      await createSession(req, res, user, 'legacy-digest', 'staff');
      return { ok: true, name: user.name ? `${user.name.first} ${user.name.last}` : user.username };
    },
    saveDashboardWidget: async (_, { config: cfg }, { req }) => {
      const seller = signedIn(req, 'seller');
      const v = vuln(req, 'GQL-INS-03');
      let stored;
      try {
        stored = v ? v.widgetConfig(cfg) : widgetConfig(cfg);
      } catch (e) {
        if (e instanceof RangeError) throw new V.BadInput(e.message);
        throw e;
      }
      const widgets = req.db.collection('dashboard_widgets');
      const doc = { userId: seller._id, sellerId: seller.sellerId, config: stored, createdAt: new Date() };
      await widgets.insertOne(doc);
      const old = await widgets.find({ userId: seller._id }, opts()).sort({ createdAt: -1 }).skip(5).toArray();
      if (old.length) await widgets.deleteMany({ _id: { $in: old.map((w) => w._id) } });
      return { id: String(doc._id), title: stored.title };
    },
  },
  Registry: { private: (r) => r.visibility === 'private', items: (r) => r.items || [] },
  Wishlist: { id: (w) => String(w._id), owner: (w) => w.ownerName, city: (w) => w.ownerCity },
};

const STORES = ['S-01', 'S-02', 'S-03', 'S-04', 'S-05'];
const STORES_RESOLVERS = {
  Query: {
    apiVersion: () => '1.4',
    storeStock: async (_, { store, sku }, { req }) => {
      const s = V.oneOf(store, STORES, { field: 'store' });
      const rows = await req.db.collection('store_stock').find({ store: { $eq: s }, sku: { $eq: V.text(sku, { max: 16, field: 'sku' }) } }, opts()).toArray();
      return rows.reduce((n, r) => n + (r.qty || 0), 0);
    },
    restockOverride: async (_, { store, code }, { req }) => {
      const s = V.oneOf(store, STORES, { field: 'store' });
      const r = await req.inst.dropsClient();
      const ns = req.inst.conn.drops.ns.split(':drop:')[0];
      const v = vuln(req, 'GQL-VH-03');
      const key = v ? await v.restockOverride(r, ns, s, code) : await restockOverride(r, ns, s, code);
      if (!key) return false;
      if (key === `${ns}:restock:${s}:${code}`) {
        const id = await r.sendCommand(['HGET', key, 'id']);
        await observe(req, { feature: 'graphql.stores.restock', kind: 'confirmed', ids: id ? [String(id)] : [] });
      }
      return true;
    },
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

const hubSchema = makeSchema(HUB_SDL, HUB_RESOLVERS);
const safeFilter = hubSchema.getType('SafeFilter');
safeFilter.parseLiteral = (ast, variables) => new FilterValue(checkFilter(valueFromASTUntyped(ast, variables)), 'literal');
safeFilter.parseValue = (value) => new FilterValue(value, 'variables');
safeFilter.serialize = (value) => value;

const HUB = { schema: hubSchema, rules: specifiedRules };
const STORE_API = { schema: makeSchema(STORES_SDL, STORES_RESOLVERS), rules: [...specifiedRules, NoSchemaIntrospectionCustomRule] };

// ------------------------------------------------------------------ HTTP
function format(e) {
  const orig = e.originalError;
  let message = e.message;
  if (orig && !(orig instanceof GraphQLError)) {
    if (orig instanceof V.BadInput) message = orig.message;
    else if (orig instanceof TypeError && /^SafeFilter:/.test(orig.message)) message = e.message;
    else if (orig.name === 'MongoServerError' || orig.status === 502) message = 'The query could not be run.';
    else if (orig.status === 429) message = orig.message;  // the JavaScript query limit (jslimit.js)
    else {
      console.error(`graphql hub: ${orig.name}`);
      message = 'Internal error.';
    }
  }
  return { message, ...(e.locations && { locations: e.locations }), ...(e.path && { path: e.path }) };
}

// The deepest selection of the document (fragments followed once each).
function depthOf(document) {
  const fragments = Object.fromEntries(document.definitions.filter((d) => d.kind === Kind.FRAGMENT_DEFINITION).map((d) => [d.name.value, d]));
  const walk = (set, seen) => {
    let max = 0;
    for (const sel of set ? set.selections : []) {
      if (sel.kind === Kind.FIELD) max = Math.max(max, 1 + walk(sel.selectionSet, seen));
      else if (sel.kind === Kind.INLINE_FRAGMENT) max = Math.max(max, walk(sel.selectionSet, seen));
      else if (sel.kind === Kind.FRAGMENT_SPREAD && fragments[sel.name.value] && !seen.has(sel.name.value)) {
        max = Math.max(max, walk(fragments[sel.name.value].selectionSet, new Set([...seen, sel.name.value])));
      }
    }
    return max;
  };
  return Math.max(0, ...document.definitions.filter((d) => d.kind === Kind.OPERATION_DEFINITION).map((d) => walk(d.selectionSet, new Set())));
}

async function runOperation(req, res, api, op) {
  if (!plain(op) || typeof op.query !== 'string') return { errors: [{ message: 'Send {"query": "…"} with optional "variables" and "operationName".' }] };
  let document;
  try {
    document = parse(op.query, { maxTokens: 8000 });
  } catch (e) {
    return { errors: [format(e)] };
  }
  const errors = validate(api.schema, document, api.rules);
  if (errors.length) return { errors: errors.map(format) };
  if (depthOf(document) > MAX_DEPTH) return { errors: [{ message: `The query is too deep (at most ${MAX_DEPTH} levels).` }] };
  if (api === HUB) {
    const v = vuln(req, 'GQL-VH-01');
    const checks = v ? v.countChecks(document) : countChecks(document);
    if (checks > 3) return { errors: [{ message: 'registryAccess may be asked at most 3 times per operation.' }] };
    if (v && checks) {
      try {
        take(req, 'registry-access', checks);  // charged up front from the count
      } catch (e) {
        return { errors: [format(e)] };
      }
    }
  }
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
router.get(['/graphql/hub', '/graphql/stores'], notGet);
router.post('/graphql/hub', endpoint(HUB, true));
router.post('/graphql/stores', endpoint(STORE_API, false));

// ------------------------------------------------------------------ for the pages (features/hard-pages.js)
async function widgetsFor(req, seller) {
  const widgets = await req.db.collection('dashboard_widgets').find({ userId: seller._id }, opts()).sort({ createdAt: -1 }).limit(5).toArray();
  const v = vuln(req, 'GQL-INS-03');
  const out = [];
  for (const w of widgets) {
    let rows = [];
    try {
      rows = v ? await v.widgetRows(req.inst.couch, seller, w.config) : await widgetRows(req.inst.couch, seller, w.config);
    } catch (e) {
      if (e.status !== 502) throw e;
    }
    out.push({ title: w.config.title, range: w.config.range, rows });
  }
  return out;
}

module.exports = router;
module.exports.widgetsFor = widgetsFor;
module.exports.secure = { countChecks, registryAccess, checkFilter, wishlistSearch, restockOverride, setNickname, reviewStats,
  staffSignIn, reportPipeline, registries, registryUnlock, widgetConfig, widgetRows, tradeAccount, sheetCodeMatches };
module.exports.FilterValue = FilterValue;
module.exports.schemas = { hub: HUB.schema, stores: STORE_API.schema };
