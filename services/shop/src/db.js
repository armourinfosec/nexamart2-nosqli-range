'use strict';
// Connection registry. Every lab instance has its own MongoDB database and least-privilege account, its own
// Redis key namespace and ACL users on redis-drops, and (Seller Hub) a CouchDB database with a member account.
// Details come from the validator and are cached per (lab, generation); a reset invalidates them.
const { MongoClient } = require('mongodb');
const { createClient } = require('redis');
const config = require('./config');
const validator = require('./validator');

const LIVE = 'LIVE';
const cache = new Map();
let searchClient = null;

function mongoUri(user, password, db) {
  return `mongodb://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${config.mongoHost}/${db}?authSource=${db}`;
}

class Couch {
  constructor({ db, user, password }) {
    this.db = db;
    this.auth = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  }

  // `path` is appended to the server URL as given (it starts with "/").
  async request(method, path, body) {
    const res = await fetch(config.couchUrl + path, {
      method,
      headers: { Authorization: this.auth, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(config.maxQueryMs + 2000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(`document store answered ${res.status}`);
      err.status = 502;
      err.couch = data;
      throw err;
    }
    return data;
  }

  get(path) { return this.request('GET', path); }
  post(path, body) { return this.request('POST', path, body); }
}

class Instance {
  constructor(conn) {
    this.lab = conn.lab;
    this.generation = conn.generation;
    this.conn = conn;
    this.client = new MongoClient(mongoUri(conn.mongo.user, conn.mongo.password, conn.mongo.db), {
      maxPoolSize: 4, minPoolSize: 0, maxIdleTimeMS: 60000, serverSelectionTimeoutMS: 5000, appName: 'nexamart2-shop',
    });
    this.db = this.client.db(conn.mongo.db);
    this.couch = new Couch(conn.couch);
    this.analyticsDb = null;
    this.drops = null;
    this.usedAt = Date.now();
  }

  // AGG-03 secure build: analytics run under an account that can only `find` on orders, order_items, products.
  analytics() {
    if (!this.conn.mongo.analytics) return this.db;
    if (!this.analyticsDb) {
      const a = this.conn.mongo.analytics;
      this.analyticsClient = new MongoClient(mongoUri(a.user, a.password, this.conn.mongo.db), { maxPoolSize: 3 });
      this.analyticsDb = this.analyticsClient.db(this.conn.mongo.db);
    }
    return this.analyticsDb;
  }

  async dropsClient() {
    if (!this.drops) {
      const d = this.conn.drops;
      const secure = config.build === 'secure';
      const [host, port] = config.redisDropsHost.split(':');
      const client = createClient({
        socket: { host, port: Number(port), connectTimeout: 4000, reconnectStrategy: (n) => Math.min(n * 200, 2000) },
        username: secure ? d.secureUser : d.user,
        password: secure ? d.securePassword : d.password,
        disableClientInfo: true,
        RESP: 2,
      });
      client.on('error', () => {});
      await client.connect();
      this.drops = client;
    }
    return this.drops;
  }

  async close() {
    await Promise.allSettled([
      this.client.close(), this.analyticsClient && this.analyticsClient.close(), this.drops && this.drops.quit(),
    ]);
  }
}

const MAX_OPEN = 5;

async function instanceFor(lab, generation) {
  const cached = cache.get(lab);
  if (cached && (!generation || cached.generation === generation)) {
    cached.usedAt = Date.now();
    return cached;
  }
  const { status, data } = await validator.connection(lab, generation);
  if (status === 410) {
    const err = new Error('stale lab instance');
    err.stale = true;
    throw err;
  }
  if (status !== 200 || !data || !data.connection) {
    const err = new Error('store unavailable');
    err.status = 503;
    throw err;
  }
  if (cached) cached.close();
  const inst = new Instance(data.connection);
  cache.set(lab, inst);
  // Keep the live store and the few most recently used lab instances connected; close the rest.
  while (cache.size > MAX_OPEN) {
    const oldest = [...cache.entries()].filter(([k]) => k !== LIVE).sort((a, b) => a[1].usedAt - b[1].usedAt)[0];
    if (!oldest) break;
    cache.delete(oldest[0]);
    oldest[1].close();
  }
  return inst;
}

function invalidate(lab, generation) {
  const cached = cache.get(lab);
  if (cached && cached.generation !== generation) {
    cache.delete(lab);
    cached.close();
  }
}

async function search() {
  if (!searchClient) {
    const [host, port] = config.redisSearchHost.split(':');
    const client = createClient({
      socket: { host, port: Number(port), connectTimeout: 4000, reconnectStrategy: (n) => Math.min(n * 200, 2000) },
      username: 'shop_search',
      password: config.redisShopPassword,
      disableClientInfo: true,
      RESP: 2,
    });
    client.on('error', () => {});
    await client.connect();
    searchClient = client;
  }
  return searchClient;
}

module.exports = { LIVE, instanceFor, invalidate, search, cache };
