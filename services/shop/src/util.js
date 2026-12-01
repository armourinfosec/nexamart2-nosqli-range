'use strict';
const crypto = require('crypto');
const { ObjectId } = require('mongodb');
const config = require('./config');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function money(cents) {
  const n = Number(cents || 0) / 100;
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

function hmac(value) {
  return crypto.createHmac('sha256', config.secret).update(value).digest('base64url');
}

function sign(value) {
  return `${value}.${hmac(value)}`;
}

function unsign(signed) {
  if (typeof signed !== 'string') return null;
  const i = signed.lastIndexOf('.');
  if (i < 1) return null;
  const value = signed.slice(0, i);
  const a = Buffer.from(hmac(value));
  const b = Buffer.from(signed.slice(i + 1));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? value : null;
}

function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function randomCode(n) {
  let out = '';
  for (let i = 0; i < n; i += 1) out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return out;
}

function randomDigits(n) {
  let out = '';
  for (let i = 0; i < n; i += 1) out += String(crypto.randomInt(10));
  return out;
}

function randomLower(n) {
  const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < n; i += 1) out += a[crypto.randomInt(a.length)];
  return out;
}

// scrypt$N$r$p$salt$hash, shared with the validator's seed (Python hashlib.scrypt).
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${dk.toString('base64')}`;
}

function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, salt, hash] = parts;
  const want = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(password, Buffer.from(salt, 'base64'), want.length,
    { N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function oid(v) {
  try { return new ObjectId(String(v)); } catch { return null; }
}

async function sendMail(db, to, subject, body, kind) {
  await db.collection('outbound_mail').insertOne({ to: String(to).toLowerCase(), subject, body, kind, sentAt: new Date() });
}

async function audit(req, action, target = {}, details = {}, category = 'security') {
  try {
    await req.db.collection('audit_logs').insertOne({
      at: new Date(), actorId: req.user ? req.user._id : null, actorType: req.user ? req.user.type : 'guest',
      action, target, ip: req.ip, category, details,
    });
  } catch { /* auditing must never break a request */ }
}

function fullName(u) {
  return u && u.name ? `${u.name.first} ${u.name.last}` : '';
}

module.exports = {
  money, sha256, sign, unsign, randomToken, randomCode, randomDigits, randomLower, hashPassword, verifyPassword,
  safeEqual, oid, sendMail, audit, fullName, CODE_ALPHABET,
};
