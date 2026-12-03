<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/brand/armour-infosec-on-dark-1200.png">
    <img src=".github/brand/armour-infosec-on-light-1200.png" alt="Armour Infosec" width="360">
  </picture>
</p>

<p align="center">
  <img src=".github/banner.png" alt="NexaMart2 NoSQLi Range — 71 hands-on NoSQL injection labs, Beginner to Insane, on MongoDB, Redis and CouchDB in a realistic marketplace and its REST, SOAP and GraphQL APIs, each with a patched build to compare" width="100%">
</p>

# NexaMart2 NoSQLi Range

> ⚠️ **Intentionally vulnerable security training environment.** NexaMart2 contains deliberate NoSQL injection
> flaws in MongoDB, Redis and CouchDB queries. Run it only on your own machine. It binds to `127.0.0.1` by default
> and must never be exposed on a shared or public network. Keep `BIND_ADDRESS=127.0.0.1` in `.env`.
>
> To reach it from another machine on a **trusted, isolated lab network**, give the launcher one of this machine's
> addresses: `./nexamart2 up 192.168.1.7`. Every machine that can reach that address can then use the range and its
> deliberate flaws. The address applies to that run only and is never written to `.env`; `./nexamart2 up` with no
> address puts the range back on `127.0.0.1`.

| Interface | URL | Purpose |
|---|---|---|
| **NexaMart2** | http://127.0.0.1:8680 | The business application under test: an online marketplace with a storefront, customer accounts, Seller Hub, affiliate portal, store POS and back office |
| **NoSQLi Range academy** (NexaMart2 Security Academy) | http://127.0.0.1:8690 | Training dashboard: lab catalogue, scenarios, hints, walkthroughs, vulnerable and secure source, launch, patched-build switch, reset, progress, mailbox |

NexaMart2 looks and behaves like a real shop and shows no training wording or hints. Everything about the labs
lives in the academy.

This range teaches you to find, exploit, understand and fix **NoSQL injection** (CWE-943): MongoDB operator
injection, authentication bypass, Boolean and blind extraction, server-side JavaScript (`$where`) injection,
query-object injection in JSON APIs, aggregation pipeline injection, second-order injection and Extended JSON
type confusion, plus injection into the Redis Query Engine, Redis Lua scripts, CouchDB Mango selectors and
CouchDB's HTTP view API. The API labs teach the same flaws through NexaMart2's own REST API, its partner SOAP
services and its GraphQL APIs. The 71 labs run on five levels, Beginner to Insane, and every lab runs against a
real engine: MongoDB 8.0.38, Redis 8.2.11 and CouchDB 3.5.3.

## Quick start

Requirements: Docker Engine **28 or newer** with the Compose plugin (v2), about 2.5 GB of disk for images,
about 1.5–2 GB of free RAM, and internet access while the images build. See
[docs/installation.md](docs/installation.md).

```bash
./nexamart2 up        # build and start; creates .env with random internal secrets on first run
# open http://127.0.0.1:8690, pick a lab and press "Launch lab"
./nexamart2 up 192.168.1.7   # only on a trusted, isolated lab network: the same on this machine's LAN address
./nexamart2 down      # stop and remove containers, networks, volumes and the range's images
```

On the first start the validator prepares the live store and then the 71 lab databases in the background. Lab
cards show **Preparing** until their instance is ready.

Learner accounts (all synthetic; each lab page says which one to use):

| Account | Password | Who | Used in |
|---|---|---|---|
| `jordan.blake@example.net` | `Jordan-Shops-2026` | Customer (EU) | Most storefront labs and the customer API labs |
| `sam.ortiz` | `Support-Desk-2026` | Back-office support agent, region EU | AUTH-02, OPR-03 |
| `lee.nakamura` | `Flagship-Store-2026` | Store manager, S-01 Downtown Flagship | AGG-02 |
| `noor.haddad` | `Insights-2026` | Analyst | AGG-03 |
| `partners@trailhead-media.example` | `Trailhead-2026` | Affiliate partner (Trailhead Media) | AGG-01 |
| `seller@copperleaf.example` | `Copperleaf-2026` | Seller S-1043 (Copperleaf Home) | MDB-01, CDB-01, CDB-02, REST-08, GQL-06, REST-VH-04, SOAP-INS-04, GQL-INS-03 |
| `swiftship` | `Swiftship-2026` | Carrier partner Swiftship Couriers (SOAP service account) | SOAP-01 to SOAP-07, SOAP-VH-01 to SOAP-VH-03, SOAP-INS-01 to SOAP-INS-03 |
| `copperleaf-erp` | `Copperleaf-ERP-2026` | Copperleaf Home's ERP sync account (SOAP) | SOAP-08, SOAP-VH-04, SOAP-INS-04 |

Customers and sellers sign in at `/account/login`, staff at `/admin/login`. The SOAP accounts sign in with a
WS-Security `UsernameToken` in the SOAP Header; carrier partners can also sign in to the partner portal
(`/partners/portal`). Labs without an account start as a visitor.

## How a lab works

1. **Launch.** On a lab page in the academy, **Launch lab** asks the validator for a signed, single-use launch
   ticket (HMAC-SHA256, valid 300 s). Your browser takes it to NexaMart2, which redeems it and binds your
   session to that lab's own instance: its own MongoDB database and least-privilege account, its own Redis key
   namespace and ACL users, and (Seller Hub labs) its own CouchDB database. You land on the lab's starting page.
2. **Vulnerable and patched builds side by side.** Two containers run the same NexaMart2 image: `shop` (the
   vulnerable build) and `shop-secure` (the patched build). **Run against the patched build** launches the same
   lab against `shop-secure`, so you can replay your exploit and watch it fail. Inside the vulnerable build only
   the lab you launched runs its vulnerable code; every other feature runs the secure implementation. The
   academy's code view shows both implementations of each lab side by side.
3. **Completion from observed behaviour.** NexaMart2 reports what it actually did (the ids of the records it
   returned, the session it created, the order it placed, the payout it recorded, the reservation it made) to a
   validator. The validator compares that with ground truth fixed at reset, which no lab account can read. It
   never sees or matches your payload text, and nothing done through the patched build can solve a lab.
4. **Reset.** **Reset lab** (or `./nexamart2 reset <LAB-ID>`) rebuilds the lab's instance from the deterministic
   seed with new per-reset secrets: a new administrator password, staff coupon code, corporate gift card,
   licence key, POS PIN, account number and seller API key. Old sessions end. Your progress (hints revealed,
   solution viewed, solved before) is kept.

Without a launch ticket, NexaMart2 serves the **live store**, a separate database that always runs secure code.

### Solve messages

When a lab is solved you hear about it at once. The academy always shows a toast ("✓ Lab solved: …"), a
congratulations banner on that lab's page, a "✓ Solved – " tab title while it is in the background and, if you
allowed **Desktop alerts** (on `127.0.0.1` only), a desktop notification. Inside NexaMart2 the same toast and a
banner at the top of the page appear too, behind a **Solve messages On | Off** switch that starts On. On
NexaMart2's first launch in your browser, a small pill at the bottom left shows the switch on every page of that
tab, so you can choose On or Off right at the start. As soon as you pick On or Off in it, the switch is set and
the pill goes; it does not come back on that tab's other pages or reloads. NexaMart2 shows no pill after that, or
in later tabs, and the switch is **Solve message in NexaMart2** on a lab page or the Progress page. (If the
browser blocks site storage, the pill shows on every launch.) The switch is kept with the validator's state: it survives `stop`, `up` and every reset,
and `./nexamart2 down` puts it back to On. This only announces a solve; how a solve is decided does not change.

## Commands

| Command | What it does |
|---|---|
| `./nexamart2 up [address]` | Check Docker (Engine 28+, Compose plugin), create `.env` if missing, build the images, start the range on 127.0.0.1 and print the URLs. With an address (an IPv4 address on this machine, for example `192.168.1.7`) the range is published there instead, for that run only, with a warning; `0.0.0.0`, hostnames and addresses not on this machine are refused before anything starts |
| `./nexamart2 stop` | Stop the containers and keep their data |
| `./nexamart2 down` | Stop and remove containers, networks, volumes and the range's images (`.env` is kept) |
| `./nexamart2 status` | Show container status and the URLs, read from the running gateway (so they show the address in use) |
| `./nexamart2 logs [service]` | Follow logs (`shop`, `shop-secure`, `academy`, `validator`, `mongo`, `redis-search`, `redis-drops`, `docstore`, `gateway`) |
| `./nexamart2 test [pytest args]` | Run every test suite in a separate, throwaway copy of the range |
| `./nexamart2 reset [<LAB-ID>]` | Restore one lab (for example `OPR-01`) or, without an id, every lab and the live store; progress is kept |

## Labs

| ID | Title | Category | Level | Engine |
|---|---|---|---|---|
| OPR-01 | Track any order | Operator injection | Beginner | MongoDB 8.0 |
| OPR-02 | The staff discount | Operator injection | Beginner | MongoDB 8.0 |
| OPR-03 | Customers outside your region | Operator injection | Intermediate | MongoDB 8.0 |
| AUTH-01 | Sign in with someone else's code | Authentication bypass | Beginner | MongoDB 8.0 |
| AUTH-02 | The back office trusts a hash | Authentication bypass | Intermediate | MongoDB 8.0 |
| AUTH-03 | Reset without the link | Authentication bypass | Beginner | MongoDB 8.0 |
| BOOL-01 | A corporate gift card, one character at a time | Boolean-based | Intermediate | MongoDB 8.0 |
| BOOL-02 | Is this email taken? | Boolean-based | Intermediate | MongoDB 8.0 (`$where`) |
| BLIND-01 | Valid link or not | Blind | Intermediate | MongoDB 8.0 |
| BLIND-02 | Slow order search | Blind, time-based | Advanced | MongoDB 8.0 (`$where`) |
| API-01 | Upcoming products in the search API | JSON APIs | Beginner | MongoDB 8.0 |
| API-02 | Your orders, and everyone else's | JSON APIs | Intermediate | MongoDB 8.0 |
| AGG-01 | Inflated commission statement | Aggregation | Intermediate | MongoDB 8.0 |
| AGG-02 | Group by anything | Aggregation | Intermediate | MongoDB 8.0 |
| AGG-03 | One more stage | Aggregation | Advanced | MongoDB 8.0 |
| SEC-01 | Saved search alerts | Second-order | Advanced | MongoDB 8.0 (`$where`) |
| SEC-02 | Recommended for you | Second-order | Advanced | MongoDB 8.0 |
| MDB-01 | Extended JSON past the sanitizer | Database-specific: MongoDB | Advanced | MongoDB 8.0 |
| RED-01 | Instant search on Redis | Database-specific: Redis | Intermediate | Redis 8.2 Query Engine |
| RED-02 | Midnight drop | Database-specific: Redis | Advanced | Redis 8.2 Lua |
| CDB-01 | Everyone's payouts | Database-specific: CouchDB | Intermediate | CouchDB 3.5 Mango |
| CDB-02 | Statements by period | Database-specific: CouchDB | Advanced | CouchDB 3.5 views |

**REST API** (category · technique)

| ID | Title | Category | Level | Engine |
|---|---|---|---|---|
| REST-01 | Click & collect by code | REST API · Operator injection | Beginner | MongoDB 8.0 |
| REST-02 | The v1 catalogue is still live | REST API · JSON APIs | Beginner | MongoDB 8.0 |
| REST-03 | Same endpoint, form body | REST API · Operator injection | Beginner | MongoDB 8.0 |
| REST-04 | Choose your fields | REST API · Aggregation | Intermediate | MongoDB 8.0 |
| REST-05 | Invoices by company name | REST API · Second-order | Intermediate | MongoDB 8.0 |
| REST-06 | The waitlist path | REST API · Database-specific: Redis | Intermediate | Redis 8.2 (`SCAN MATCH`) |
| REST-07 | One batch, many guesses | REST API · Boolean-based | Advanced | MongoDB 8.0 |
| REST-08 | The cursor knows too much | REST API · Database-specific: CouchDB | Advanced | CouchDB 3.5 Mango |
| REST-09 | Behind the public docs | REST API · Blind | Advanced | MongoDB 8.0 |

**SOAP API** (category · technique)

| ID | Title | Category | Level | Engine |
|---|---|---|---|---|
| SOAP-01 | Every partner's shipments | SOAP API · Operator injection | Beginner | MongoDB 8.0 |
| SOAP-02 | The ops account's token | SOAP API · Authentication bypass | Beginner | MongoDB 8.0 |
| SOAP-03 | The old tracking action | SOAP API · Operator injection | Beginner | MongoDB 8.0 |
| SOAP-04 | Brand feed past the filter | SOAP API · Database-specific: Redis | Intermediate | Redis 8.2 Query Engine |
| SOAP-05 | A routing rule for later | SOAP API · Second-order | Intermediate | MongoDB 8.0 |
| SOAP-06 | Report stages | SOAP API · Aggregation | Intermediate | MongoDB 8.0 |
| SOAP-07 | The delivery PIN | SOAP API · Blind | Advanced | MongoDB 8.0 |
| SOAP-08 | Settlements over SOAP 1.2 | SOAP API · Database-specific: CouchDB | Advanced | CouchDB 3.5 Mango |

**GraphQL API** (category · technique)

| ID | Title | Category | Level | Engine |
|---|---|---|---|---|
| GQL-01 | The hidden where argument | GraphQL API · JSON APIs | Beginner | MongoDB 8.0 |
| GQL-02 | Draft listings | GraphQL API · Operator injection | Beginner | CouchDB 3.5 Mango |
| GQL-03 | Thirty guesses, one request | GraphQL API · Boolean-based | Intermediate | MongoDB 8.0 |
| GQL-04 | Did you mean priceRange? | GraphQL API · Database-specific: Redis | Intermediate | Redis 8.2 Query Engine |
| GQL-05 | Signed in by device | GraphQL API · Authentication bypass | Intermediate | MongoDB 8.0 |
| GQL-06 | A saved view for later | GraphQL API · Second-order | Advanced | CouchDB 3.5 Mango |
| GQL-07 | Related products, unrelated data | GraphQL API · Aggregation | Advanced | MongoDB 8.0 |
| GQL-08 | Early access, one batch | GraphQL API · Blind | Advanced | Redis 8.2 (`SCAN MATCH`) |

### Very Hard and Insane

Two levels above Advanced, all of them API labs ([`templates/hard-labs.md`](../../templates/hard-labs.md) in the
harness). A **Very Hard** lab combines at least two of: layered defences (a filter plus normalisation plus a length
or character-set limit, or a rule set in front of the API), a weak one-bit oracle that needs a script, an engine or
parser quirk to fingerprint first, and an unusual way in (a header, a stored value, an undocumented method). An
**Insane** lab is a chain of at least three steps using two or more techniques: the lab's own API carries the key
step, a page or another API carries another, finding the way in is part of it, and only the last step reveals the
secret. At these levels the lab page does not name the vulnerable input, and every walkthrough ends with a complete
solution script (Python 3 with `requests`) that the regression test runs as it is, in both builds.

| ID | Title | API | Level | Technique (chain) | Engine |
|---|---|---|---|---|---|
| REST-VH-01 | Stock behind the edge rules | REST | Very Hard | Operator injection | MongoDB 8.0 |
| REST-VH-02 | One bit per key | REST | Very Hard | Boolean-based | MongoDB 8.0 |
| REST-VH-03 | Full-width search | REST | Very Hard | Database-specific: Redis | Redis 8.2 Query Engine |
| REST-VH-04 | Transfer code, one comparison at a time | REST | Very Hard | Blind | CouchDB 3.5 Mango |
| REST-INS-01 | From a device token to payroll | REST | Insane | Aggregation (blind + aggregation) | MongoDB 8.0 |
| REST-INS-02 | Partner onboarding to production | REST | Insane | JSON APIs (authentication bypass + JSON APIs) | MongoDB 8.0 |
| REST-INS-03 | The staff locker | REST | Insane | Database-specific: Redis (Redis + boolean-based) | Redis 8.2 (`SCAN MATCH`) |
| REST-INS-04 | The depot's gate code | REST | Insane | Second-order (second-order + blind) | MongoDB 8.0 |
| SOAP-VH-01 | Encoded criteria | SOAP | Very Hard | Operator injection | MongoDB 8.0 |
| SOAP-VH-02 | Fault or no fault | SOAP | Very Hard | Blind | MongoDB 8.0 (`$where`) |
| SOAP-VH-03 | The console session header | SOAP | Very Hard | Authentication bypass | MongoDB 8.0 |
| SOAP-VH-04 | Begins with | SOAP | Very Hard | Database-specific: CouchDB | CouchDB 3.5 Mango |
| SOAP-INS-01 | A notification rule that answers | SOAP | Insane | Second-order (second-order + boolean-based) | MongoDB 8.0 |
| SOAP-INS-02 | The ops ticket | SOAP | Insane | Aggregation (authentication bypass + aggregation) | MongoDB 8.0 |
| SOAP-INS-03 | Priority labels | SOAP | Insane | Database-specific: Redis (Redis + blind) | Redis 8.2 (`SCAN MATCH`) |
| SOAP-INS-04 | Seller sync | SOAP | Insane | Operator injection (operator injection + JSON APIs) | CouchDB 3.5 Mango |
| GQL-VH-01 | Fragments don't count | GraphQL | Very Hard | Boolean-based | MongoDB 8.0 |
| GQL-VH-02 | Variables are different | GraphQL | Very Hard | JSON APIs | MongoDB 8.0 |
| GQL-VH-03 | Classes only | GraphQL | Very Hard | Database-specific: Redis | Redis 8.2 (`SCAN MATCH`) |
| GQL-VH-04 | The nickname runs later | GraphQL | Very Hard | Second-order | MongoDB 8.0 (`$where`) |
| GQL-INS-01 | The deprecated staff sign-in | GraphQL | Insane | Authentication bypass (authentication bypass + aggregation) | MongoDB 8.0 |
| GQL-INS-02 | The private registry | GraphQL | Insane | Blind (operator injection + blind) | MongoDB 8.0 |
| GQL-INS-03 | A widget for every seller | GraphQL | Insane | Second-order (second-order + CouchDB) | CouchDB 3.5 (views) |
| GQL-INS-04 | The trade price sheet | GraphQL | Insane | JSON APIs (JSON APIs + blind) | MongoDB 8.0 |

**71 labs**, every one CWE-943:

| | Core labs | REST API | SOAP API | GraphQL API | All |
|---|---|---|---|---|---|
| Beginner | 5 | 3 | 3 | 2 | 13 |
| Intermediate | 10 | 3 | 3 | 3 | 19 |
| Advanced | 7 | 3 | 2 | 3 | 15 |
| Very Hard | – | 4 | 4 | 4 | 12 |
| Insane | – | 4 | 4 | 4 | 12 |
| MongoDB | 18 | 12 | 11 | 10 | 51 |
| Redis | 2 | 3 | 2 | 3 | 10 |
| CouchDB | 2 | 2 | 3 | 3 | 10 |
| **Labs** | **22** | **17** | **16** | **16** | **71** |

By category, the 22 core labs are operator injection 3, authentication bypass 3, Boolean-based 2, blind 2, JSON
APIs 2, aggregation 3, second-order 2 and database-specific 5. The 49 API labs have the category of their API (REST
API 17, SOAP API 16, GraphQL API 16) and name the category they use as their technique: database-specific 10,
operator injection 8, second-order 7, aggregation 5, blind 6, authentication bypass 4, JSON APIs 5 and
Boolean-based 4. The 25 Beginner to Advanced API labs use all eight categories as techniques, and so do the 24
Very Hard and Insane labs; each API reaches MongoDB, Redis and CouchDB at both tiers. Routes, parameters,
objectives and completion conditions are in the [lab catalogue](docs/lab-catalog.md).

Each lab has a manifest (`labs/<LAB-ID>/lab-manifest.yaml`) with its scenario, objective, prerequisites,
accounts, the query the application builds (vulnerable and secure), completion condition, reset procedure,
source-to-sink flow, root cause, remediation, hints, walkthrough and the regression test that proves it.
API labs add `api` (rest, soap or graphql), `technique` (one of the eight categories above) and `api_entry`.
Insane labs also list `chain_techniques`, the techniques their chain uses.

### API labs

NexaMart2's own APIs, on NexaMart2's port (8680) through the same gateway; no other port is opened.

| API | Entry point | Documentation | Way in from the shop |
|---|---|---|---|
| REST, the app API | `http://127.0.0.1:8680/api/v2` (the retired `/api/v1` still answers in REST-02) | OpenAPI 3.1 at `/api/v2/openapi.json` | Footer link **Developers** (`/developers`) |
| SOAP, the partner fulfilment service (SOAP 1.1 and 1.2) | `http://127.0.0.1:8680/soap/FulfilmentService` | WSDL 1.1 at `/soap/FulfilmentService?wsdl` | **Developers** page, section "Partner fulfilment service" |
| SOAP, the partner returns service (SOAP 1.1 and 1.2; Very Hard and Insane SOAP labs) | `http://127.0.0.1:8680/soap/ReturnsService`; `/soap/SellerSyncService` for seller ERPs | WSDL 1.1 at `/soap/ReturnsService?wsdl` (imports `?wsdl=ops`), `/soap/SellerSyncService?wsdl` | **Developers** page, section "Partner returns service"; Seller Hub > Integrations |
| GraphQL, the marketplace API | `http://127.0.0.1:8680/graphql` (introspection on, batches of operations); `/graphql/app`, the mobile app's endpoint (introspection off) | introspection | Footer link **Marketplace** (`/marketplace`), whose page calls both; **Developers** page |
| GraphQL, the hub API and the store tablets (Very Hard and Insane GraphQL labs) | `http://127.0.0.1:8680/graphql/hub` (introspection on, batches of up to 40 operations); `/graphql/stores`, the store tablets' endpoint (introspection off, no batches) | introspection (hub); field suggestions (stores) | **Developers** page, section "Marketplace API (GraphQL)"; footer link **Gift registry** (`/registry`); Back office > Merchandising; Seller Hub > Dashboard |

The API uses the shop's session: sign in on the website and send its cookies (`nexamart2_lab`, `nexamart2_build`,
`nexamart2_sid`; copy them from the browser where you launched the lab). Each walkthrough gives the exact `curl`
requests.

The SOAP service signs partners in with a WS-Security `UsernameToken` in the SOAP Header (each SOAP lab's manifest
gives the partner account); send the lab cookies `nexamart2_lab` and `nexamart2_build` with it so the request
reaches your lab instance. Its XML parser refuses any document type declaration, so no DTD or external entity is
ever read; character references and CDATA sections work as XML defines them. SOAP walkthroughs send the whole
envelope with `curl --data-binary @-`.

The GraphQL APIs take JSON (`query`, `variables`, `operationName`) on `POST /graphql`, `/graphql/app`,
`/graphql/hub` and `/graphql/stores`; `/graphql` and `/graphql/hub` also take an array of such operations (a
batch). Public queries need no account; signed-in fields use the shop's session cookie, as the REST API does.
GraphQL walkthroughs send the exact JSON body with `curl`, and the extraction labs give a short Python script.
Very Hard and Insane walkthroughs end with a complete solution script for every API.

## Repository layout

```text
app/
├── README.md  LICENSE  .env.example  .gitignore  .dockerignore  docker-compose.yml
├── nexamart2               launcher: up | stop | down | status | logs [svc] | test | reset [<LAB-ID>]
├── .github/                banner.html, banner.png, brand/ (Armour Infosec logo for this README)
├── docs/                   the documentation listed below
├── labs/<LAB-ID>/          lab-manifest.yaml, one folder per lab
├── services/
│   ├── gateway/            nginx: the only published service (8680 shop, 8690 academy)
│   ├── shop/               NexaMart2 (Node.js 24, Express 5, Nunjucks); one image, two builds
│   │   └── src/            server.js, context.js (sessions, CSRF, lab binding), db.js (per-lab connections),
│   │                       dispatch.js, observe.js, validation.js, features/ (secure code, #region markers;
│   │                       api.js and api-hard.js REST, soap.js and soap-returns.js SOAP, graphql.js and
│   │                       graphql-hub.js GraphQL, hard-pages.js the pages of the Very Hard and Insane labs),
│   │                       soap/ (XML parser, WSDLs), openapi.js, vulnerable/ (one module per lab, with a header)
│   ├── python/             one image for the academy, the validator and the test runner
│   ├── academy/            training dashboard (Flask)
│   ├── validator/          lab state authority: seed, provisioning, reset, tickets, rules, watchdogs (Flask)
│   ├── mongo/              MongoDB 8.0.38 image with the provisioning account
│   ├── redis/              Redis 8.2.11 image, configuration and ACL bootstrap (used twice)
│   └── couchdb/            CouchDB 3.5.3 image without the Fauxton UI
├── tests/                  e2e/ (every lab: benign use, exploit, patched build, reset), selftest.py,
│                           launcher/ (address switch, test counting), host/ (solve pill and switch)
└── tools/                  generate_lab_catalog.py, verify_compose.py, count_tests.py, capture_academy.py,
                            probes/ (engine probe scripts that established the behaviour the labs rely on)
```

## Documentation

| Document | Content |
|---|---|
| [installation](docs/installation.md) | Requirements, first start, `.env`, ports, accounts, commands, upgrading, uninstalling |
| [architecture](docs/architecture.md) | Services, networks, the two builds, launch tickets, internal APIs, observations, completion rules, manifests, reset |
| [lab catalogue](docs/lab-catalog.md) | Every lab with its route, parameter, objective and completion condition (generated from the manifests) |
| [NoSQL injection fundamentals](docs/nosql-injection-fundamentals.md) | How NoSQL injection differs from SQL injection, the vulnerability categories, how parsers create operators |
| [MongoDB query model](docs/mongodb-query-model.md) | Implicit equality and `$eq`, regex values, `null` and missing fields, server-side JavaScript and its 8.0 deprecation, time limits, schema validation, roles |
| [aggregation pipelines](docs/aggregation-pipelines.md) | The stages NexaMart2 uses, field paths and `$$` variables, `$lookup`/`$unionWith` scope, `$out`/`$merge`, safe pipelines |
| [Redis and CouchDB](docs/redis-and-couchdb.md) | Redis Query Engine syntax and dialects, Lua and Functions, ACLs; CouchDB Mango, collation, views over HTTP, partitions |
| [database schema](docs/database-schema.md) | Databases, accounts, collections, validators, indexes, seed sizes, per-reset secrets, Redis keys, CouchDB documents |
| [remediation](docs/remediation.md) | The secure implementation of every lab and the general rules behind them |
| [security model](docs/security-model.md) | Isolation, least privilege, timing bounds, hardening, synthetic data, known limits |
| [troubleshooting](docs/troubleshooting.md) | Ports, subnets, Docker version, memory, labs stuck in Preparing, engines not ready, resetting everything |

## Tests

`./nexamart2 test` runs every suite in a throwaway copy of the range: a separate Compose project
(`nexamart2-nosqli-test`) with its own networks (`172.30.66–69.0/24`), its own volumes and random loopback ports,
removed again when the run ends. A running range and your progress are never touched.

The end-to-end lab suite checks every lab four ways: the feature works normally in both builds; the walkthrough's
exploit makes the validator report the lab solved by the expected rule; the same exploit against the patched
build fails, leaves the lab unsolved and leaks no target record; and a reset gives a new generation and new
secrets while keeping progress. Blind labs extract their secrets end to end (character-class bisection, and
timing for BLIND-02). For the 24 Very Hard and Insane labs the exploit is the walkthrough's own solution script,
run as it is against both builds: it must solve the lab in the vulnerable build and exit with an error, the lab
unsolved, in the patched one.

The solve-pill suite opens NexaMart2 in this machine's headless Chromium (or Google Chrome; set
`NEXAMART2_CHROMIUM` to use another path) with a fresh profile, against the throwaway copy: the pill shows on
every page of the first tab that opens the app and in no tab opened after it, where a solve still shows the toast
and the banner; picking Off in it (a real mouse click) turns the switch Off and removes the pill, which stays gone
after a reload; picking On removes it too, and a solve then still shows the toast and the banner.

Every test in the repository runs, and the run ends with one count across all suites. A skipped test makes the run
fail just like a failed one, so "ALL TEST SUITES PASSED" means everything ran. The academy units compare the
dashboard's stylesheet, theme script and logos with the harness's shared `templates/` folder (beside the labs, or
`NEXAMART2_TEMPLATES_DIR`), which the launcher streams into the offline test container.

Last full run (`./nexamart2 test`, ALL TEST SUITES PASSED):

| Suite | Result |
|---|---|
| Compose and binding checks (`tools/verify_compose.py`, host) | 1 passed |
| Launcher: address switch and test counting (`tests/launcher`, host, standard library) | 25 passed |
| Shop units (`node:test`, offline) | 85 passed |
| Validator units (pytest, offline) | 13 passed |
| Academy units (pytest, offline) | 310 passed |
| End-to-end: 71 labs × 4 checks, business workflows, isolation, branding, manifests, solve notification | 329 passed (284 of them lab checks) |
| Self-test (`tests/selftest.py`: move, act, hud, secure, reset, isolation) | 6 passed |
| Solve pill on the first launch only, gone once picked (`tests/host/test_solve_pill_browser.py`, host Chromium, test copy) | 4 passed |
| Solve switch survives restarts, stop/up and reset (`tests/host/test_solve_switch_restarts.py`, test copy) | 4 passed |
| **TOTAL** | **777 passed, 0 failed, 0 skipped** |

## Scope and limitations

- **Local, single-user training only.** The range is designed for one learner on one machine. Ports are bound to
  `127.0.0.1` by default. `./nexamart2 up <address>` lets you reach your own range from another machine on a
  trusted, isolated lab network; it is not a way to share one range. For classroom or shared use, give each
  learner a dedicated VM.
- **Containers share the host kernel.** The isolation (internal networks, no host mounts, no capabilities,
  resource limits) protects the host from the lab's intended attack surface, which is database queries. It is
  not a sandbox for hostile code.
- **Server-side JavaScript is enabled in MongoDB** because BOOL-02, BLIND-02, SEC-01, SOAP-VH-02 and GQL-VH-04
  need `$where`.
  MongoDB 8.0 deprecates `$where`, `$function` and `$accumulator` but still runs them; a future major release may
  remove them. The patched build uses no server-side JavaScript. Every lab query is bounded to 4 s, except SOAP-02's
  UsernameToken lookup, which the watchdog stops at 10 s.
- **Redis licence.** The range pulls the official `redis:8.2.11-alpine` image, which is licensed under RSALv2,
  SSPLv1 or AGPLv3. This repository references that image and does not redistribute Redis.
- **Training integrity, not security, is at stake inside a lab.** A learner who controls a lab's queries can
  read and change that lab's own data. That cannot reach other labs' data, the validator's ground truth or the
  host. One gap: Redis does not filter `SCAN` by ACL key patterns, so RED-02's Lua injection can list other labs'
  Redis key names (not their values), and GQL-08, REST-INS-03, SOAP-INS-03 and GQL-VH-03 keep their codes in key
  names (see the [security model](docs/security-model.md)).

Use this range only for authorised training on systems you own. See the
[security model](docs/security-model.md) for details.

## License

[MIT](LICENSE) © 2026 Armour Infosec.

The Armour Infosec name and logo are trademarks of Armour Infosec and are not licensed under the MIT
licence. The fictional companies, people and data in this lab are invented for training.
