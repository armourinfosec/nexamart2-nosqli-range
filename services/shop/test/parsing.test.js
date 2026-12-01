'use strict';
// How request bodies and query strings become JavaScript values in Express 5.3 with the shop's settings
// (query parser "extended", urlencoded extended): the root of the form-based operator injection.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { BSON } = require('mongodb');

function serve(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('extended parsers turn bracket syntax into operator objects (query string and form body)', async () => {
  const app = express();
  app.set('query parser', 'extended');
  app.use(express.urlencoded({ extended: true }));
  app.all('/echo', (req, res) => res.json({ query: req.query, body: req.body || null }));
  const server = await serve(app);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const q = await (await fetch(`${base}/echo?email[$ne]=x&code[$nin][]=A&code[$nin][]=B`)).json();
    assert.deepEqual(q.query.email, { $ne: 'x' });
    assert.deepEqual(q.query.code, { $nin: ['A', 'B'] });
    const b = await (await fetch(`${base}/echo`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'code%5B%24ne%5D=000000' })).json();
    assert.deepEqual(b.body.code, { $ne: '000000' });
  } finally {
    server.close();
  }
});

test('Express 5 defaults would not have produced objects', async () => {
  const app = express(); // default query parser "simple", urlencoded extended false
  app.use(express.urlencoded());
  app.all('/echo', (req, res) => res.json({ query: req.query, body: req.body || null }));
  const server = await serve(app);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const q = await (await fetch(`${base}/echo?email[$ne]=x`)).json();
    assert.equal(q.query['email[$ne]'], 'x');
  } finally {
    server.close();
  }
});

test('Extended JSON turns {"$regularExpression": ...} into a BSONRegExp value, not a plain object', () => {
  const v = BSON.EJSON.parse('{"a": {"$regularExpression": {"pattern": ".*", "options": ""}}}', { relaxed: false });
  assert.equal(v.a._bsontype, 'BSONRegExp');
  assert.notEqual(Object.getPrototypeOf(v.a), Object.prototype);
});
