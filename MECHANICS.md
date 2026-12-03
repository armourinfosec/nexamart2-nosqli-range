# NexaMart2 NoSQLi Range: numbers that shape how it plays

This is a web training range, not a game. Its "mechanics" are the addresses, lab counts, time limits, sizes and
secret shapes that decide how the labs behave. There is no original to measure against: every value is a design
decision from PLAN.md (approved) or a measurement taken while building, and each row names its source.
`mechanics.json` holds the same values.

## Interfaces and controls

| Value | Setting | Source |
|---|---|---|
| Shop (business application) | `http://127.0.0.1:8680` | labs.toml ports; docker-compose.yml (gateway, `${BIND_ADDRESS:-127.0.0.1}`) |
| Training dashboard (academy) | `http://127.0.0.1:8690` | labs.toml ports; docker-compose.yml |
| Start / stop and remove | `./nexamart2 up` / `./nexamart2 down` | nexamart2 launcher |
| Start on another address | `./nexamart2 up <IPv4 address on this machine>`, that run only (refused: `0.0.0.0`, hostnames, other addresses; exit 2) | nexamart2 launcher (`check_address`) |
| Run every test suite | `./nexamart2 test` (throwaway project `nexamart2-nosqli-test`) | nexamart2 launcher |
| Reset one lab or all | `./nexamart2 reset <LAB-ID>` / `./nexamart2 reset` | nexamart2 launcher, validator reset_cli |
| Launch ticket validity | 300 s, single use | services/validator/nexamart2_validator/tickets.py |
| Build switch | cookie `nexamart2_build` (`secure` goes to shop-secure) | services/gateway/nginx.conf |
| Session lifetime | 8 h | services/shop/src/context.js |

## Labs

| Value | Setting | Source |
|---|---|---|
| Labs | 71 | labs/*/lab-manifest.yaml, nexamart2_validator/labs.py |
| By engine | MongoDB 51 · Redis 10 · CouchDB 10 | manifests (`engine`) |
| By difficulty | Beginner 13 · Intermediate 19 · Advanced 15 · Very Hard 12 · Insane 12 | manifests (`difficulty`) |
| By category | operator 3 · auth 3 · boolean 2 · blind 2 · json-api 2 · aggregation 3 · second-order 2 · engine 5 · rest-api 17 · soap-api 16 · graphql-api 16 | manifests (`category`) |
| API labs (Beginner to Advanced) by technique | REST: operator 2 · json-api 1 · aggregation 1 · second-order 1 · engine 2 · boolean 1 · blind 1; SOAP: operator 2 · auth 1 · aggregation 1 · second-order 1 · engine 2 · blind 1; GraphQL: json-api 1 · operator 1 · boolean 1 · engine 1 · auth 1 · second-order 1 · aggregation 1 · blind 1 | manifests (`technique`) |
| Very Hard and Insane labs by technique | REST: operator 1 · boolean 1 · blind 1 · json-api 1 · aggregation 1 · second-order 1 · engine 2; SOAP: operator 2 · auth 1 · blind 1 · aggregation 1 · second-order 1 · engine 2; GraphQL: auth 1 · boolean 1 · blind 1 · json-api 2 · second-order 2 · engine 1 | manifests (`technique`); every category at least once (tests/e2e/test_manifests.py) |
| Very Hard and Insane split | 4 Very Hard and 4 Insane per API type (REST, SOAP, GraphQL); Insane labs chain two or more techniques (`chain_techniques`) | templates/hard-labs.md; manifests |
| Primary CWE | CWE-943 on every lab (no SQL, so no CWE-89) | manifests (`cwe.primary`) |
| Server-side JavaScript labs | 5 (BOOL-02, BLIND-02, SEC-01, SOAP-VH-02, GQL-VH-04) | services/shop/src/vulnerable/*.js (`usesServerSideJs`) |

## Safety bounds

| Value | Default | Source |
|---|---|---|
| maxTimeMS on every lab query | 4000 ms (`LAB_MAX_QUERY_MS`); not on SOAP-02's UsernameToken lookup (services/shop/src/vulnerable/soap02-usernametoken.js) | docker-compose.yml; PLAN.md §6; probe: maxTimeMS 2000 stopped a 10 s `sleep()` at 2002 ms |
| Concurrent `$where` queries per session | 2 (`LAB_MAX_JS_QUERIES`), extras get HTTP 429 | services/shop/src/jslimit.js |
| Watchdog | kills lab operations running ≥ 10 s, checks every 5 s | nexamart2_validator/watchdog.py |
| Redis Lua busy threshold | 1000 ms; SCRIPT KILL after 2 s, SHUTDOWN NOSAVE if the script wrote | services/redis/redis.conf, watchdog.py |
| Gateway read timeout | 20 s (shop), 60 s (academy), 1 h for the `/__solve/events` stream | services/gateway/nginx.conf |
| Solve notification replay | each lab's latest solve of the last 600 s, current generation only (a reset drops it) | nexamart2_academy/solve.py, nexamart2_validator/state.py |
| Solve notification stream | one reader per academy process reads the shared store every 0.5 s while a stream is open; `: keepalive` every 15 s | nexamart2_academy/solve.py |
| Open solve streams | 20 per client address at the gateway (both ports together), 32 per academy process | services/gateway/nginx.conf, nexamart2_academy/solve.py |
| Solve-notification files | `Cache-Control: max-age=3600` | nexamart2_academy/solve.py |
| Solve messages inside NexaMart2 | On by default; kept in `nm2_training.meta`, survives stop, up and resets | nexamart2_validator/state.py |
| NexaMart2's "Solve messages" pill | first launch only: every page of the first tab that opens the app in a browser (`localStorage` `solve-notify:launched`, `sessionStorage` `solve-notify:first-launch`), until On or Off is picked in it; the pick clears the tab's mark, so it does not come back | nexamart2_academy/solve_notification/notify.js (shared, unchanged) |
| Self-healing | instances in error or stuck preparing > 120 s are re-provisioned every 30 s | nexamart2_validator/provision.py (`heal`) |
| Gift-card balance checks (patched build) | 10 per minute per session | services/shop/src/features/cart.js |
| REST batch and coupon checks | batches of up to 50 requests; 20 coupon checks a minute | services/shop/src/features/api.js (`BATCH_MAX`, `COUPON_CHECKS_PER_MINUTE`) |
| GraphQL batches | up to 40 operations on `/graphql` and `/graphql/hub`; `/graphql/app` and `/graphql/stores` take one operation | services/shop/src/features/graphql.js, graphql-hub.js (`BATCH_MAX`) |
| GraphQL code checks per client | price-list access 10 a minute, early access 12 a minute, registry access 3 per operation and 10 a minute | graphql.js, graphql-hub.js (`LIMITS`) |
| Hub API query depth | 8 levels (fragments followed) | graphql-hub.js (`MAX_DEPTH`) |
| Till PIN lockout | 5 wrong PINs lock for 15 min | services/shop/src/features/pos.js |
| Email sign-in code | 6 digits, 10 min, 5 attempts | services/shop/src/features/account.js |
| Reset link | 30 min; 20 chars `[a-z0-9]` stored as is (shipped build) or 32 random bytes stored as SHA-256 (patched build) | account.js |

## Containers and limits

| Service | Memory | CPU | PIDs | Source |
|---|---|---|---|---|
| mongo | 1536 MB (WiredTiger cache 0.25 GB, nofile 64000) | 1.0 | 512 | docker-compose.yml; raised from the planned 768 MB after "Too many open files" crashes and a 737 MB peak under test |
| shop, shop-secure | 256 MB each | 0.75 | 128 | docker-compose.yml |
| validator | 256 MB | 0.5 | 64 | docker-compose.yml |
| academy | 192 MB | 0.5 | 128 (48 request threads, at most 32 of them holding solve streams) | docker-compose.yml |
| docstore (CouchDB) | 384 MB | 0.5 | 256 | docker-compose.yml |
| redis-search, redis-drops | 64 MB each (`maxmemory 48mb`) | 0.25 | 32 | docker-compose.yml, redis.conf |
| gateway | 64 MB | 0.25 | 32 | docker-compose.yml |
| Lab instances kept connected per shop | 5 (least recently used closed) | | | services/shop/src/db.js |

## Seed data (deterministic, `random.Random(20261201)`)

| Collection | Documents | Source |
|---|---|---|
| products | 179 (149 published consumer, 10 trade-only, 12 upcoming, 8 archived) | nexamart2_validator/seed.py (measured) |
| users | 334 (320 customers, 14 staff) | seed.py |
| orders / order_items | 1389 / 2982 | seed.py |
| reviews | 700 | seed.py |
| addresses / inventory | 452 / 1074 | seed.py |
| coupons / gift cards / licences | 16 / 61 / 335 | seed.py |
| support tickets / saved searches / report configs | 150 / 60 / 14 | seed.py |
| audit log entries | 2000 | seed.py |
| affiliates / commissions / payouts | 20 / 398 / 70 | seed.py |
| CouchDB Seller Hub documents | 990 (30 sellers) | seed.py `sellerhub_docs()` |
| Very Hard and Insane lab data | each lab's own collections, Redis keys and CouchDB documents, rebuilt with its instance | nexamart2_validator/seed_hard.py (`for_lab`, `redis_for`) |
| Redis search hashes | 171 (every non-archived product) | seed.py `search_rows()` |

## Secrets regenerated on every reset

| Secret | Shape | Source |
|---|---|---|
| Administrator password | 24 URL-safe characters | provision.py |
| Staff coupon | `NM2STAFF-` + 6 of `A–Z 2–9` (no I, O) | provision.py |
| Corporate gift card | `NM2C-XXXX-XXXX-XXXX` | provision.py |
| Target licence key | `NXS-XXXX-XXXX-XXXX` | provision.py |
| Till PIN (mara.quinn) | 6 digits | provision.py |
| Key-account number | `####-####` | provision.py |
| Seller API key | `nm2_sk_` + 32 hex | provision.py |
| Lab database, Redis and CouchDB accounts | 18–24 URL-safe characters | provision.py |
| Very Hard and Insane lab secrets (passcodes, PINs, access, release, override and transfer codes, payout accounts) | per lab, for example 8 or 10 characters of `A–Z 2–9` (no I, O) or 6 digits | seed_hard.py (`code()`, `secrets`) |

## Tests

| Suite | Tests | Source |
|---|---|---|
| End-to-end lab regression (71 labs × benign, exploit vulnerable, exploit secure, reset) | 284 | tests/e2e/test_labs.py (284 passed) |
| Shop units (node:test) | 85 | services/shop/test/*.test.js (85 passed) |
| Academy units (pytest) | 310 | services/academy/tests/test_academy.py (310 passed, 0 skipped) |
| Launcher: address switch and test counting (unittest, host) | 25 | tests/launcher/*.py (25 passed) |
| Self-test steps (tests/selftest.py, in the test copy) | 6 | ./nexamart2 test (6 passed) |
| Solve pill on the first launch only, gone once picked (host Chromium, test copy) | 4 | tests/host/test_solve_pill_browser.py (4 passed) |
| Solve switch survives restarts, stop/up and reset (host, test copy) | 4 | tests/host/test_solve_switch_restarts.py (4 passed) |
| Whole `./nexamart2 test` run | 777 | TOTAL: 777 passed, 0 failed, 0 skipped |
| Validator units (pytest) | 13 | services/validator/tests/test_validator.py (13 passed) |
| All end-to-end tests (labs, business workflows, isolation, branding, manifests, solve notification) | 329 | tests/e2e (329 passed in the full `./nexamart2 test` run) |
