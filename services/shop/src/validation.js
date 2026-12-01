'use strict';
// Strict input validation used by every secure implementation (PLAN.md §5.0). Values must already have the
// exact type and shape expected: objects and arrays built by the query-string parser, JSON operators and BSON
// values are rejected, never coerced with String().
const Ajv = require('ajv');

class BadInput extends Error {
  constructor(message = 'Please check the details you entered.', field) {
    super(message);
    this.status = 400;
    this.field = field;
    this.expose = true;
  }
}

const EMAIL_RE = /^[^\s@"<>()]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,24}$/;

function text(v, { max = 200, min = 1, pattern, optional = false, message, field } = {}) {
  if (v === undefined || v === null || v === '') {
    if (optional) return '';
    throw new BadInput(message, field);
  }
  if (typeof v !== 'string') throw new BadInput(message, field);
  const s = v.trim();
  if (s.length < min || s.length > max) throw new BadInput(message, field);
  if (pattern && !pattern.test(s)) throw new BadInput(message, field);
  return s;
}

function email(v, opts = {}) {
  return text(v, { max: 254, pattern: EMAIL_RE, ...opts }).toLowerCase();
}

function int(v, { min = 0, max = Number.MAX_SAFE_INTEGER, optional = false, message, field } = {}) {
  if (v === undefined || v === null || v === '') {
    if (optional) return null;
    throw new BadInput(message, field);
  }
  if (typeof v === 'number' && Number.isInteger(v)) return check(v);
  if (typeof v !== 'string' || !/^-?\d{1,12}$/.test(v)) throw new BadInput(message, field);
  return check(Number(v));
  function check(n) {
    if (n < min || n > max) throw new BadInput(message, field);
    return n;
  }
}

function oneOf(v, allowed, { optional = false, message, field } = {}) {
  if ((v === undefined || v === '') && optional) return null;
  if (typeof v !== 'string' || !allowed.includes(v)) throw new BadInput(message, field);
  return v;
}

function bool(v) {
  return v === true || v === 'on' || v === '1' || v === 'true';
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const ajv = new Ajv({ allErrors: false, strict: true, coerceTypes: false, useDefaults: false });
const compiled = new Map();

// Validate a JSON body against a schema registered under `name`. Throws BadInput with a generic message.
function body(name, schema, value, message) {
  if (!compiled.has(name)) compiled.set(name, ajv.compile(schema));
  const validate = compiled.get(name);
  if (!validate(value)) throw new BadInput(message || 'The request was not in the expected format.');
  return value;
}

module.exports = { BadInput, EMAIL_RE, text, email, int, oneOf, bool, escapeRegex, body };
