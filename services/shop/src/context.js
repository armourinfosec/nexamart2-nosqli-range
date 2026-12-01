'use strict';
// Per-request context: lab binding (signed cookie from a launch ticket), the bound instance's databases, the
// session (stored in that instance's `sessions` collection), the signed-in user, CSRF, and template locals.
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');
const { sign, unsign, randomToken } = require('./util');
const { observe, actorOf } = require('./observe');

const SESSION_TTL_MS = 8 * 3600 * 1000;
const COOKIE = { httpOnly: true, sameSite: 'lax', path: '/' };

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || out[k] !== undefined) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[k] = part.slice(i + 1).trim(); }
  }
  return out;
}

function readBinding(req) {
  const raw = unsign(req.cookies.nexamart2_lab);
  if (!raw) return null;
  const [lab, gen, mode] = raw.split('|');
  if (!lab || !/^\d+$/.test(gen) || !['vulnerable', 'secure'].includes(mode)) return null;
  return { lab, generation: Number(gen), mode };
}

function clearBinding(res) {
  res.clearCookie('nexamart2_lab', COOKIE);
  res.clearCookie('nexamart2_build', { path: '/', sameSite: 'lax' });
  res.clearCookie('nexamart2_sid', COOKIE);
}

async function loadInstance(req, res) {
  req.binding = readBinding(req);
  if (req.binding) {
    try {
      req.inst = await db.instanceFor(req.binding.lab, req.binding.generation);
      return;
    } catch (e) {
      if (!e.stale) throw e;
      clearBinding(res); // the lab was reset: fall back to the live store
      req.binding = null;
      delete req.cookies.nexamart2_sid;
    }
  }
  req.inst = await db.instanceFor(db.LIVE);
}

async function ensureSession(req, res) {
  if (req.session) return req.session;
  const doc = {
    _id: randomToken(24), userId: null, kind: 'guest', createdVia: null,
    generation: req.binding ? req.binding.generation : 0, createdAt: new Date(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS), csrf: randomToken(18), cart: { items: [], couponId: null }, data: {},
  };
  await req.db.collection('sessions').insertOne(doc);
  res.cookie('nexamart2_sid', sign(doc._id), COOKIE);
  req.session = doc;
  return doc;
}

// Rotates the session id on sign-in and records how the session was created (completion evidence for labs).
async function createSession(req, res, user, via, kind = 'customer') {
  const old = req.session;
  const doc = {
    _id: randomToken(24), userId: user._id, kind, createdVia: via,
    generation: req.binding ? req.binding.generation : 0, createdAt: new Date(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS), csrf: randomToken(18),
    cart: old ? old.cart : { items: [], couponId: null }, data: {},
  };
  await req.db.collection('sessions').insertOne(doc);
  if (old) await req.db.collection('sessions').deleteOne({ _id: old._id });
  await req.db.collection('users').updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
  res.cookie('nexamart2_sid', sign(doc._id), COOKIE);
  req.session = doc;
  req.user = user;
  await observe(req, { feature: 'session.created', kind: 'session', ids: [String(user._id)], via, sessionId: doc._id, actor: actorOf(req) });
  return doc;
}

async function endSession(req, res) {
  if (req.session) await req.db.collection('sessions').deleteOne({ _id: req.session._id });
  req.session = null;
  req.user = null;
  res.clearCookie('nexamart2_sid', COOKIE);
}

async function saveSession(req, fields) {
  Object.assign(req.session, fields);
  await req.db.collection('sessions').updateOne({ _id: req.session._id }, { $set: fields });
}

function middleware() {
  return async (req, res, next) => {
    try {
      req.cookies = parseCookies(req.headers.cookie);
      await loadInstance(req, res);
      req.db = req.inst.db;
      const sid = unsign(req.cookies.nexamart2_sid);
      req.session = sid ? await req.db.collection('sessions').findOne({ _id: sid, expiresAt: { $gt: new Date() } }) : null;
      req.user = req.session && req.session.userId ? await req.db.collection('users').findOne({ _id: req.session.userId }) : null;
      if (req.method === 'GET' && req.accepts(['html', 'json']) === 'html' && !req.path.startsWith('/api/')) {
        await ensureSession(req, res);
      }
      const cartCount = req.session ? (req.session.cart.items || []).reduce((n, i) => n + i.qty, 0) : 0;
      Object.assign(res.locals, {
        user: req.user, csrf: req.session ? req.session.csrf : '', cartCount, path: req.path, query: req.query,
        isStaff: !!(req.user && req.user.type === 'staff'),
        isSeller: !!(req.user && (req.user.roles || []).includes('seller')),
        isAffiliate: !!(req.user && (req.user.roles || []).includes('affiliate')),
        legacyStaffLogin: config.build === 'vulnerable',
      });
      next();
    } catch (e) {
      next(e);
    }
  };
}

// Form posts must carry the session's CSRF token. JSON endpoints require Content-Type: application/json, which a
// cross-site form cannot send without a CORS preflight.
function csrf(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (req.is('application/json')) return next();
  const token = typeof req.body?._csrf === 'string' ? req.body._csrf : '';
  const want = req.session ? req.session.csrf : '';
  if (want && token.length === want.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(want))) return next();
  const err = new Error('Your session expired. Please go back, reload the page and try again.');
  err.status = 403;
  err.expose = true;
  return next(err);
}

function requireUser(kind) {
  return (req, res, next) => {
    const u = req.user;
    const ok = u && (!kind || (kind === 'staff' ? u.type === 'staff' : kind === 'customer' ? u.type === 'customer'
      : (u.roles || []).includes(kind)));
    if (ok) return next();
    if (req.path.startsWith('/api/') || req.is('application/json')) return res.status(401).json({ error: 'Please sign in.' });
    const login = kind === 'staff' ? '/admin/login' : '/account/login';
    return res.redirect(`${login}?next=${encodeURIComponent(req.originalUrl)}`);
  };
}

function requireRole(...roles) {
  return (req, res, next) => {
    const u = req.user;
    if (u && u.type === 'staff' && (u.roles.includes('administrator') || roles.some((r) => u.roles.includes(r)))) return next();
    if (!u || u.type !== 'staff') return res.redirect(`/admin/login?next=${encodeURIComponent(req.originalUrl)}`);
    return res.status(403).render('admin/forbidden.njk', { title: 'Access denied' });
  };
}

module.exports = {
  middleware, csrf, ensureSession, createSession, endSession, saveSession, requireUser, requireRole, clearBinding,
  parseCookies, COOKIE,
};
