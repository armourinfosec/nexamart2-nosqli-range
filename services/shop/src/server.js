'use strict';
// NexaMart2 marketplace. One image, two builds: NEXAMART2_BUILD=vulnerable (service `shop`) and
// NEXAMART2_BUILD=secure (service `shop-secure`). The gateway chooses one from the nexamart2_build cookie.
const path = require('path');
const http = require('http');
const express = require('express');
const helmet = require('helmet');
const nunjucks = require('nunjucks');
const config = require('./config');
const db = require('./db');
const context = require('./context');
const validator = require('./validator');
const { sign, money, fullName } = require('./util');
const { vulnerableModulesLoaded } = require('./dispatch');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback, uniquelocal');
// The storefront's own filters use nested parameters (price[min], filter[tier]), so the extended (qs) parser is on.
app.set('query parser', 'extended');

const env = nunjucks.configure(path.join(__dirname, '..', 'views'), { autoescape: true, express: app, noCache: false });
env.addFilter('money', money);
env.addFilter('fullname', fullName);
env.addFilter('date', (d, withTime) => {
  if (!d) return '';
  const x = new Date(d);
  return withTime ? x.toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : x.toISOString().slice(0, 10);
});
env.addFilter('json', (v) => JSON.stringify(v, null, 0));
env.addFilter('stars', (n) => '★★★★★'.slice(0, Math.round(n || 0)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n || 0)));
env.addGlobal('categories', [
  ['home', 'Home & Living'], ['kitchen', 'Kitchen'], ['audio', 'Audio'], ['computing', 'Computing'],
  ['cameras', 'Cameras'], ['outdoors', 'Outdoors'], ['fitness', 'Fitness'], ['garden', 'Garden'],
  ['toys', 'Toys & Games'], ['office', 'Office'], ['software', 'Software'], ['gift-cards', 'Gift Cards'],
]);
app.set('view engine', 'njk');

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      'default-src': ["'self'"], 'script-src': ["'self'"], 'style-src': ["'self'"], 'img-src': ["'self'", 'data:'],
      'connect-src': ["'self'"], 'form-action': ["'self'"], 'frame-ancestors': ["'none'"], 'base-uri': ["'self'"],
      'object-src': ["'none'"],
    },
  },
  strictTransportSecurity: false,
  crossOriginEmbedderPolicy: false,
}));

app.get('/healthz', (req, res) => res.json({ ok: true }));
app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h', index: false }));
app.get('/favicon.ico', (req, res) => res.redirect(301, '/static/img/nexamart2-mark.svg'));

// The customer verification API reads its own body (Extended JSON), so it is mounted before the JSON parser.
app.use(context.middleware());
app.use('/api/customers/search', express.text({ type: '*/*', limit: '16kb' }), require('./features/verify'));
// The API edge rule set in front of /api/v2/stores/ reads the raw request bytes, as a WAF would (features/api-hard.js).
const keepRaw = (req, res, buf) => { if (req.path.startsWith('/api/v2/stores/')) req.rawBody = buf.toString('latin1'); };
app.use(express.json({ limit: '100kb', strict: true, verify: keepRaw }));
app.use(express.urlencoded({ extended: true, limit: '32kb', parameterLimit: 200, verify: keepRaw }));
// The app API (/api/v1, /api/v2, the Developers page) has its own rule for bodies that are not JSON (features/api.js);
// the partner SOAP service (/soap/FulfilmentService) reads its own XML body and authenticates with WS-Security;
// the GraphQL API (/graphql, /graphql/app) takes JSON only.
app.use(require('./features/api'));
app.use(require('./features/soap'));
app.use(require('./features/soap-returns'));
app.use(require('./features/graphql'));
app.use(require('./features/graphql-hub'));
app.use(context.csrf);

// ------------------------------------------------------------------ launch and leave a lab instance
app.get('/session/start', async (req, res) => {
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
  const { status, data } = await validator.redeem(ticket);
  if (status !== 200 || !data) {
    return res.status(410).render('error.njk', { title: 'Link expired', message: 'This link has expired. Please start again.' });
  }
  const c = data.connection;
  db.invalidate(c.lab, c.generation);
  res.cookie('nexamart2_lab', sign(`${c.lab}|${c.generation}|${data.mode}`), context.COOKIE);
  res.cookie('nexamart2_build', data.mode === 'secure' ? 'secure' : 'vulnerable', { path: '/', sameSite: 'lax' });
  res.clearCookie('nexamart2_sid', context.COOKIE);
  return res.redirect(303, data.start || '/');
});

app.get('/session/end', (req, res) => {
  context.clearBinding(res);
  res.redirect(303, '/');
});

for (const name of ['storefront', 'cart', 'account', 'support', 'partners', 'seller', 'admin', 'drops', 'pos', 'hard-pages']) {
  app.use(require(`./features/${name}`));
}

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
  return res.status(404).render('error.njk', { title: 'Page not found', message: "We couldn't find that page." });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  const message = err.expose ? err.message : status === 503 ? 'The store is getting ready. Please try again in a moment.'
    : 'Something went wrong on our side. Please try again.';
  if (status >= 500 && !err.expose) console.error(`[${config.build}] ${req.method} ${req.path}:`, err.message);
  if (req.path.startsWith('/api/') || req.is('application/json')) return res.status(status).json({ error: message });
  return res.status(status).render('error.njk', { title: status === 404 ? 'Page not found' : 'Something went wrong', message });
});

// ------------------------------------------------------------------ internal control API (core network only)
const control = express();
control.use(express.json());
control.use((req, res, next) => {
  if (req.get('X-Shop-Control-Token') !== config.controlToken) return res.status(403).json({ error: 'forbidden' });
  return next();
});
control.post('/internal/labs/:lab/invalidate', (req, res) => {
  db.invalidate(req.params.lab, Number(req.body && req.body.generation));
  res.json({ ok: true });
});
control.get('/internal/selfcheck', async (req, res) => {
  const probe = async (url) => {
    try {
      await fetch(url, { signal: AbortSignal.timeout(2500) });
      return 'reachable';
    } catch (e) {
      return 'unreachable';
    }
  };
  const fs = require('fs');
  let readOnlyRoot = false;
  try { fs.writeFileSync('/srv/shop/.write-test', 'x'); } catch { readOnlyRoot = true; }
  res.json({
    build: config.build, uid: process.getuid(), readOnlyRoot,
    vulnerableModulesLoaded: vulnerableModulesLoaded().length,
    egress: {
      internet: await probe('http://1.1.1.1/'), dnsName: await probe('http://example.com/'),
      metadata: await probe('http://169.254.169.254/latest/meta-data/'),
    },
  });
});

if (require.main === module) {
  http.createServer(app).listen(config.port, '0.0.0.0', () => console.log(`NexaMart2 (${config.build} build) on :${config.port}`));
  http.createServer(control).listen(config.controlPort, '0.0.0.0');
}

module.exports = { app, control };
