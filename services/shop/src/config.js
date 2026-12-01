'use strict';
// Settings from the environment (docker-compose.yml). NEXAMART2_BUILD selects the build this process serves.
const int = (v, d) => (Number.isInteger(Number(v)) && v !== '' && v != null ? Number(v) : d);

module.exports = Object.freeze({
  build: process.env.NEXAMART2_BUILD === 'secure' ? 'secure' : 'vulnerable',
  secret: process.env.SHOP_SECRET_KEY || 'nexamart2-local-shop-secret',
  ticketKey: process.env.TICKET_KEY || 'nexamart2-local-ticket-key',
  observerToken: process.env.OBSERVER_TOKEN || 'nexamart2-local-observer-token',
  controlToken: process.env.SHOP_CONTROL_TOKEN || 'nexamart2-local-shop-control-token',
  validatorUrl: process.env.VALIDATOR_URL || 'http://validator:7100',
  mongoHost: process.env.MONGO_HOST || 'mongo:27017',
  redisSearchHost: process.env.REDIS_SEARCH_HOST || 'redis-search:6379',
  redisDropsHost: process.env.REDIS_DROPS_HOST || 'redis-drops:6379',
  redisShopPassword: process.env.REDIS_SHOP_PASSWORD || 'nexamart2-local-redis-shop',
  couchUrl: (process.env.COUCHDB_URL || 'http://docstore:5984').replace(/\/$/, ''),
  maxQueryMs: int(process.env.LAB_MAX_QUERY_MS, 4000),
  maxJsQueries: int(process.env.LAB_MAX_JS_QUERIES, 2),
  port: int(process.env.PORT, 3000),
  controlPort: int(process.env.CONTROL_PORT, 3100),
});
