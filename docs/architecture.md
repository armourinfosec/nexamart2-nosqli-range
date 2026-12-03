# Architecture

NexaMart2 NoSQLi Range is a Docker Compose project (`nexamart2-nosqli-range`) of ten services. A realistic
marketplace, NexaMart2, runs as two builds of one image beside each other. A training dashboard (the academy)
and a validator (the single authority on lab state) sit next to it. The databases are real MongoDB, Redis and
CouchDB engines on an internal network. This page describes the services, networks, the two builds,
NexaMart2's own APIs, how a lab is launched, observed, validated and reset, and how labs are configured.

## Services

| Service | Image (base) | Stack | Role | Networks |
|---|---|---|---|---|
| `gateway` | `nexamart2-nosqli-range/gateway:1.0` (`nginx:1.27.5-alpine`, config baked in) | nginx | The only published service. `:8080` proxies to `shop` or `shop-secure` by the `nexamart2_build` cookie and adds the solve-notification script before `</body>` of HTML pages (not HTML sent as a download); `:8090` proxies to the academy. `/__solve/` on both goes to the academy, unbuffered, with at most 20 open event streams per client address. Returns 404 for paths that start with `/internal/` on both. Everything else on `:8080`, the APIs included, goes to the shop. | `edge`, `front` |
| `shop` | `nexamart2-nosqli-range/shop:1.0` (`node:24.22.3-bookworm-slim`) | Node.js 24, Express 5.3.0, Nunjucks 3.2.4, `mongodb` 7.9.1, `redis` 6.4.0, ajv 8.20.0, helmet 8.3.0, graphql 16.15.0, saxes 6.0.0 (XML) | NexaMart2, **vulnerable build** (`NEXAMART2_BUILD=vulnerable`). App on `:3000` (the pages and the REST, SOAP and GraphQL APIs), internal control API on `:3100`. | `front`, `core`, `data` |
| `shop-secure` | same image | same | NexaMart2, **secure build** (`NEXAMART2_BUILD=secure`). Never loads `src/vulnerable/`. | `front`, `core`, `data` |
| `academy` | `nexamart2-nosqli-range/python:1.0` (`python:3.12.16-slim`) | Flask 3.1.3, gunicorn 27.0.1, PyYAML, Markdown | Training dashboard on `:8100`: catalogue, lab pages, hints, walkthroughs, code view, progress, accounts, mailbox, environment, docs. No database access: everything goes through the validator. | `front`, `core` |
| `validator` | same Python image | Flask, pymongo 4.20.2, redis-py 8.2.0, urllib for CouchDB | Lab state authority on `:7100`: seed, provisioning, reset, launch tickets, observations, completion rules, watchdogs. Owns `nm2_training`. | `core`, `data` |
| `mongo` | `nexamart2-nosqli-range/mongo:8.0` (`mongo:8.0.38`) | MongoDB 8.0.38 | Live store, 71 lab databases and `nm2_training`. Authorisation on, server-side JavaScript on (five labs), JIT off. | `data` |
| `redis-search` | `nexamart2-nosqli-range/redis:8.2` (`redis:8.2.11-alpine`) | Redis 8.2 with the Query Engine | Product index (`nm2:idx:catalog`), shared by every instance and read-only to the shop: the header's instant search, the app API's search, the partner brand feed and the app's GraphQL search (RED-01, REST-VH-03, SOAP-04, GQL-04). No persistence; reseeded by the validator. | `data` |
| `redis-drops` | same Redis image | Redis 8.2, Lua, Functions | One key namespace (`nm2:<lab>:*`) and two ACL users per lab instance: limited-release "drops" (stock and reservations, RED-02) in every namespace, and the keys of the Redis API labs that need their own (product waitlists, the early-access invitation, pickup lockers, return label queues, store restock overrides). No persistence. | `data` |
| `docstore` | `nexamart2-nosqli-range/couchdb:3.5` (`couchdb:3.5.3`, Fauxton deleted) | CouchDB 3.5.3 | Seller Hub documents (payouts, settlement statements, listings, integration records and events, payout statements). One partitioned database per CouchDB lab (10) and one for the live store, which every other lab instance also uses. | `data` |
| `tests` | same Python image, profile `test` | pytest, requests | End-to-end suite, run only by `./nexamart2 test` in a separate project. | `front`, `core` |

Every image is built from a Dockerfile under `services/`. Nothing is bind-mounted from the host and no container
gets the Docker socket. The academy image carries `labs/`, `docs/` and a read-only copy of the shop's `src/` for
the code view.

## Networks

```text
             127.0.0.1:8680                 127.0.0.1:8690      (or <address>:8680 / :8690 after ./nexamart2 up <address>)
                   │                              │
 ┌──── edge 172.30.60.0/24 (bridge, not internal, IP masquerading off) ────┐
 │                             gateway                                     │
 └───────────────────────────────┬─────────────────────────────────────────┘
 ┌──── front 172.30.61.0/24 (internal, isolated gateway) ──────────────────┐
 │   gateway     shop     shop-secure     academy     (tests)              │
 └─────────────────────────────────────────────────────────────────────────┘
 ┌──── core 172.30.62.0/24 (internal, isolated gateway) ───────────────────┐
 │   shop     shop-secure     academy     validator     (tests)            │
 └─────────────────────────────────────────────────────────────────────────┘
 ┌──── data 172.30.63.0/24 (internal, isolated gateway) ───────────────────┐
 │   shop   shop-secure   validator   mongo   redis-search   redis-drops   │
 │   docstore                                                              │
 └─────────────────────────────────────────────────────────────────────────┘
```

- `front`, `core` and `data` are `internal: true` with `com.docker.network.bridge.gateway_mode_ipv4: isolated`
  (Docker Engine 28 or newer). The bridge has no host address, so containers on them cannot reach the internet,
  the host, host services, cloud metadata or outside DNS.
- The database engines are on `data` only. The academy and the gateway cannot reach them; the academy talks only
  to the validator, with a token.
- The subnets are pinned (and overridable in `.env`) because VPN routes on the build host defeat Docker's
  automatic allocator. `./nexamart2 test` uses `172.30.66.0/24`–`172.30.69.0/24`.

## One image, two builds

`shop` and `shop-secure` are the same image and the same code tree; only `NEXAMART2_BUILD` differs. The secure
build is therefore a real, separately running program, not a branch inside one process.

Every lab feature goes through `vuln(req, labId)` in `src/dispatch.js`. It returns the lab's vulnerable module
only when **all** of these hold:

- the process is the vulnerable build;
- the visitor's session is bound to that lab (signed `nexamart2_lab` cookie);
- the lab was launched in vulnerable mode.

Otherwise the handler runs the secure function from `src/features/*.js`. In the secure build `src/vulnerable/`
is never `require`d at all, and `/internal/selfcheck` reports how many vulnerable modules are loaded.

Editing cookies cannot mix the builds into a solve. If `nexamart2_build=secure` but the lab was launched in
vulnerable mode, the request reaches the secure container and runs secure code. If `nexamart2_build=vulnerable`
but the lab was launched in secure mode, the vulnerable container sees mode `secure` and runs secure code. The
validator only evaluates observations reported with build `vulnerable` **and** mode `vulnerable`.

### Differences between the builds

Most features are identical. These differ between the builds as a whole (not per lab), because the vulnerable
build is NexaMart2 *as shipped*:

| Area | Vulnerable build (`shop`) | Secure build (`shop-secure`) |
|---|---|---|
| Emailed sign-in codes (`login_codes`) | 6-digit code stored in plaintext (`code`) | HMAC-SHA256 of the code (`codeHash`), compared with `timingSafeEqual`; 5 attempts per code |
| Password-reset tokens | 20 lowercase letters and digits, stored in `users.recovery.token` | 32 random bytes (base64url), only the SHA-256 is stored (`recovery.tokenHash`) |
| Back-office sign-in | Legacy page hashes `username:password` with SHA-256 in the browser and posts `passwordDigest` | Page posts the password; the server verifies its scrypt hash |
| Store POS PIN | Compared with the plaintext `pos.pin` | Verified against the scrypt `pos.pinHash` |
| Search page and "My orders" widget | Send MongoDB field names and operators built in the browser (`categoryId`, `priceCents: {$lte}`, `status: {$in}`) | Send plain fields (`category`, `priceMax`, `status: [...]`) |
| Analytics page | Has an "Advanced options" JSON panel for extra pipeline stages | No client stages; analytics run under a read-only analytics account |
| Redis drops account | `drops_<lab>` (may `EVAL`) | `drops_<lab>_s` (`-eval -evalsha +fcall`) |

Both builds read the same lab databases. Switching build in the middle of a reset or sign-in-code flow means
starting that flow again. The APIs below have no build-wide differences: both builds serve the same routes, the
same OpenAPI, WSDL and GraphQL schema documents, and `vuln()` picks each lab's code per request.

## NexaMart2's APIs

The API labs use NexaMart2's own APIs. They are routes of the shop app on `:3000` in both containers, reached
through the gateway on the shop's published port (8680) like the pages, so no other port is opened.

| API | Endpoints | Description | Code | Labs |
|---|---|---|---|---|
| REST, the app API | `/api/v2` (one route table; `POST /api/v2/batch` runs up to 50 GET or POST sub-requests through it); the retired `/api/v1` answers 410, except in REST-02 | OpenAPI 3.1 at `/api/v2/openapi.json`, linked from the Developers page (`/developers`) | `features/api.js` (edge, route table, batch, Developers page), `features/api-hard.js` (the Very Hard and Insane routes), `openapi.js` | REST-01 to REST-09, REST-VH-01 to REST-INS-04 |
| SOAP, the partner fulfilment service | `POST /soap/FulfilmentService`: SOAP 1.1 (`text/xml` and `SOAPAction`) and SOAP 1.2 (`application/soap+xml; action=…`) on one address | WSDL 1.1 at `?wsdl`, one binding per SOAP version | `features/soap.js`, `soap/xml.js`, `soap/wsdl.js` | SOAP-01 to SOAP-08 |
| SOAP, the partner returns service and the seller sync service | `POST /soap/ReturnsService`, `POST /soap/SellerSyncService` (same conventions) | WSDL 1.1 at `/soap/ReturnsService?wsdl` (operations part at `?wsdl=ops`) and `/soap/SellerSyncService?wsdl` | `features/soap-returns.js`, `soap/wsdl-returns.js` | SOAP-VH-01 to SOAP-INS-04 |
| GraphQL, the marketplace API | `POST /graphql` (introspection on, batches of up to 40 operations); `POST /graphql/app`, the mobile app's endpoint (introspection off, one operation per request) | introspection; the Marketplace page (`/marketplace`) calls both | `features/graphql.js` | GQL-01 to GQL-08 |
| GraphQL, the hub API and the store tablets | `POST /graphql/hub` (introspection on, batches of up to 40 operations); `POST /graphql/stores` (introspection off, one operation per request) | introspection (hub) | `features/graphql-hub.js` | GQL-VH-01 to GQL-INS-04 |

`src/server.js` mounts, in this order: `context.middleware()` (lab binding, instance, session, signed-in user) for
every request; the customer verification API (`/api/customers/search`, MDB-01), which reads its own body; the JSON
(100 KB) and form (32 KB) body parsers, which also keep the raw body of `/api/v2/stores/` requests for the edge
rule set in front of that path (REST-VH-01); the REST API, the fulfilment service, the returns and seller sync
services, `/graphql` and `/graphql/app`, `/graphql/hub` and `/graphql/stores`; then the CSRF check; then
`/session/start`, `/session/end` and the pages.

The APIs therefore run before the CSRF check and take no plain form posts. The REST API's edge accepts a fixed set
of methods and refuses a body that is not JSON unless it carries `X-Requested-With`; GraphQL takes
`application/json` only; the SOAP services take `text/xml` or `application/soap+xml` (at most 64 KB) and sign a
partner in with a WS-Security `UsernameToken` in the SOAP Header (the returns service also accepts the returns
console's `ConsoleSession` header). The XML parser refuses any document type declaration. REST and GraphQL use
the website's session cookie for signed-in calls.

Because `context.middleware()` runs first, an API call is served exactly like a page: from the instance named by
the signed `nexamart2_lab` cookie, in the build the gateway chose from `nexamart2_build`, with `vuln(req, labId)`
choosing the code per lab. API clients therefore send the launch cookies (`nexamart2_lab`, `nexamart2_build`, and
`nexamart2_sid` for signed-in calls); without them a call reaches the live store and secure code.

### Very Hard and Insane labs

Their API routes are in `features/api-hard.js`, `features/soap-returns.js` and `features/graphql-hub.js`. The pages
that go with them are in `features/hard-pages.js`, mounted with the other pages after the CSRF check: the payroll
report (finance managers), partner onboarding and its integration kit, pickup lockers, an account's delivery
options, the partner portal, the returns console, label reprints, the Seller Hub's Integrations page, the gift
registry, the merchandising report (catalogue managers) and the Seller Hub dashboard. Pages and APIs read the
same `req.db` and `req.inst`, so a chain that moves from a page to an API, or from one API to another, stays
inside the one instance the launch ticket bound. Each lab's extra data (`seed_hard.py`) goes into that lab's
instance only; the live store gets just the parts an ordinary visitor sees.

## Launching a lab

```text
academy ──POST /v1/labs/<id>/launch {"mode"}──► validator      (X-Academy-Token)
        ◄── {url, ticket, start} ──────────────
browser ──GET /session/start?ticket=…──► gateway ──► shop or shop-secure
shop    ──POST /v1/tickets/redeem {ticket}──► validator       (X-Observer-Token)
        ◄── {mode, start, connection{mongo, drops, couch}} ──
browser ◄── Set-Cookie nexamart2_lab, nexamart2_build; 303 → start page
```

1. **Launch lab** (or **Run against the patched build**, `"mode": "secure"`) asks the validator for a ticket.
   The lab must be `ready`. The ticket is `base64url(payload).base64url(HMAC-SHA256(TICKET_KEY, payload))` with
   `{lab, generation, mode, nonce, expiry}` and is valid for 300 s.
2. The shop checks the ticket by redeeming its nonce with the validator. A nonce works once. The validator
   returns the lab's connection details: database name, MongoDB user and password, the Redis namespace and ACL
   users, and the CouchDB database and member account.
3. The shop sets `nexamart2_lab` (HttpOnly, SameSite=Lax, HMAC-signed `lab|generation|mode`) and
   `nexamart2_build` (`vulnerable` or `secure`, read only by the gateway), drops any previous session and
   redirects to the lab's starting page (for example `/orders/track`). The REST, SOAP and Very Hard labs open the
   Developers page (`/developers`), GQL-01 to GQL-08 the Marketplace page (`/marketplace`), and the Insane labs
   the home page (`/`), because finding the way in is part of them.
4. Every following request, page or API call, is served from that lab's own database with that lab's own
   least-privilege account. Sessions are stored in the instance's `sessions` collection (8-hour TTL).

Without a binding, the shop serves the **live store** (`nm2_live`, account `shop_live`) with secure code.
`/session/end` (used by the academy's stop action) clears the binding.

Each shop container keeps a small registry of open instance connections: the live store plus the most recently
used lab instances, at most five in total. The least recently used lab instance is closed when another one is
opened, and reopened on demand through `GET /v1/labs/<id>/connection?generation=`. If the lab was reset in the
meantime the validator answers 410, the shop clears the binding and the visitor falls back to the live store.

## Internal APIs

| From → to | Endpoint | Auth | Purpose |
|---|---|---|---|
| academy → validator `:7100` | `GET /v1/labs`, `GET /v1/labs/<id>` | `X-Academy-Token` | Status, generation, solved, evidence, progress and the learner's own per-instance facts (target order number, seller API key…) |
| academy → validator | `POST /v1/labs/<id>/launch`, `POST /v1/labs/<id>/reset`, `POST /v1/reset-all`, `POST /v1/stop` | same | Tickets, reset, reset everything, stop the running lab |
| academy → validator | `POST /v1/labs/<id>/progress`, `GET /v1/progress`, `DELETE /v1/progress`, `GET /v1/activity`, `GET /v1/labs/<id>/observations` | same | Started / hint / solution events, progress, activity feed, observations |
| academy → validator | `GET /v1/mailbox?lab=`, `GET /v1/environment` | same | Mail sent to learner-owned addresses only; engine versions and health |
| academy → validator | `GET /v1/solve?seconds=600`, `POST /v1/solve/settings` | same | Solve notification: the in-app switch and each lab's solve of the last 10 minutes, read from `lab_state` (current generation only, so a reset drops it); set the switch |
| shop → validator | `POST /v1/tickets/redeem`, `GET /v1/labs/<id>/connection?generation=` | `X-Observer-Token` | Ticket redemption; reconnecting after a restart or eviction |
| shop → validator | `POST /v1/observations` | same | What the shop actually did (below) |
| validator → shop `:3100` | `POST /internal/labs/<id>/invalidate`, `GET /internal/selfcheck` | `X-Shop-Control-Token` | Drop pooled clients after a reset; self-report (build, uid, read-only root, vulnerable modules loaded, egress probes) |

The gateway never proxies `:3100` or `:7100`, and returns 404 for any path that starts with `/internal/` on both
published ports.

## Observations

The shop calls `observe()` where it **acts**: after sending records in a response, creating a session, placing
an order, recording a payout, activating a licence, writing an alert notification or making a reservation. In
the API labs it also reports a check that accepted a code or key (kind `confirmed`, with the record's id only when
the value matched exactly) and an operation that needed a secret and went through: a delivery confirmed, a listing
transferred, a consignment released, a refund approved, points transferred, a locker opened, a label reprinted.

```json
{ "lab": "OPR-01", "generation": 7, "build": "vulnerable", "mode": "vulnerable",
  "feature": "orders.track", "kind": "documents",
  "actor": {"id": "…", "kind": "guest", "roles": []},
  "ids": ["665f…"], "fields": [], "via": null, "sessionId": null, "elapsedMs": null }
```

- `ids` are the `_id`s (or Redis/CouchDB keys) of what was actually sent, stored or created, or a stable name the
  validator also recorded at reset (for example `delivery:<id>` for a confirmed delivery or `parcel:<id>` for a
  parcel a locker released).
- `fields` are the key names present in returned objects (AGG-02 needs them). For REST-04 the shop compares the
  values it sent with the product's supplier unit cost and reports `supplier.unitCostCents` when the cost is among
  them, under any name.
- `actor` describes the signed-in principal: kind, roles, region, seller id, customer reference. SOAP observations
  carry the partner account that signed the request (kind `partner`, its role and seller id), not the website
  user; the customer verification API reports a caller that used an API key as `api-key`.
- **No request input text is ever sent**, so no rule can match a payload string, even by accident.

Each observation names the shop `feature` that acted (`labs.py` lists the one that solves each lab). For most labs
that is the lab's own route or operation. An Insane lab is solved where its chain shows the secret, which can be a
page or another API than the lab's own.

The validator stores each observation in the capped `nm2_training.observations` collection with a `targetsHit`
flag, then evaluates the lab's rule. Observations from the secure build or secure mode are stored but never
evaluated; the tests use them to prove that no target record left the patched build. An observation slower than
900 ms from the vulnerable build adds a "slow response" note to the lab's activity feed (activity only, never a
completion rule).

## Completion rules

A rule runs only when the observation's build and mode are both `vulnerable`, its `feature` is the lab's
feature and its `generation` is current. Each rule compares the observation with ground truth fixed at reset and
held in `nm2_training.lab_state`, which no lab account can read, and where possible confirms the result in the
lab's own engine.

| Rule (`rules.py`) | Labs | Solved when |
|---|---|---|
| `target_documents_returned` | OPR-01, OPR-03, API-01, API-02, SEC-01, SEC-02, MDB-01, RED-01, CDB-01, CDB-02 | The returned ids intersect the lab's target set (the target order, key-account customers including Margaret Ellison-Vance, `upcoming` or trade-only products, Dalia Ferreira's orders, Margaret's record, Northwind Pottery's payouts or statements), and the actor is not the owner (for example a support agent outside the `KEY` region, a seller other than S-1187, or a seller/API caller for MDB-01) |
| `target_documents_returned` (API labs) | REST-01, REST-02, REST-03, REST-05, REST-06, REST-07, REST-08, REST-09, SOAP-01 to SOAP-08, GQL-01, GQL-02, GQL-03, GQL-04, GQL-06, GQL-07, GQL-08 | The same comparison with the lab's target set in `TARGET_SETS` (for example other customers' pickups, other carriers' shipments, unreleased or trade-only products, sellers' draft listings, Northwind Pottery's documents, or the record whose code or key a check confirmed exactly). REST-08, SOAP-08 and GQL-06 do not count for seller S-1187, REST-09 not for Kestrel Analytics |
| `target_documents_returned` (Very Hard and Insane) | all 24, REST-VH-01 to GQL-INS-04 | The same comparison, with target sets that `seed_hard.py` builds into the lab's own instance at reset (new ObjectIds or stable names). Several of these labs end in secure code that accepts the extracted secret only on an exact, constant-time comparison and then reports the record it unlocked |
| `session_created` | AUTH-01, AUTH-02, AUTH-03, BLIND-01, BOOL-02, GQL-05 | A session for the target principal was created by the named path (`email-code` for the administrator, `staff-digest` for a Finance team member, `pos-pin` for `mara.quinn`, `password` for the administrator after recovery, `device-token` for the administrator through the GraphQL device sign-in), confirmed in the `sessions` collection with the current generation. AUTH-03 and BLIND-01 also need a `password.recovered` audit entry since the reset and a password hash that differs from the reset-time hash |
| `order_paid_with` | OPR-02, BOOL-01 | A customer account placed an order with the internal staff coupon, or paid with Harbor & Finch Events' corporate gift card (and is not Harbor & Finch), confirmed on the order document |
| `license_activated` | BLIND-02 | Kestrel Analytics' NexaStudio Pro licence now belongs to another account, confirmed on the `licenses` document |
| `payout_exceeds_earned` | AGG-01 | A Trailhead Media payout request is larger than its approved commission, recomputed from `commissions` |
| `hidden_fields_exposed` | AGG-02 | A sales-report response returned `unitCostCents` inside group keys for Aurora X2 Espresso Machine sales lines |
| `foreign_collection_returned` | AGG-03 | An analytics response contained the administrator's `users` document |
| `reservation_while_sold_out` | RED-02 | The learner's customer reference holds a reservation of at least 1 for the sold-out Aurora X2 Limited Edition, read back with `HGET` |
| `cost_exposed` | REST-04 | A product response from the app API contained the product's supplier unit cost among its values, under any name (the shop reports `supplier.unitCostCents` in `fields`) |

A solve records one line of evidence (for example *"A session for administrator was created by the email-code
sign-in."*), which the academy shows on the lab page. Because every secret is random per reset, an old payload's
output is never enough.

## Lab configuration

Two sources describe a lab, and `tests/e2e/test_manifests.py` checks that they agree:

- **`labs/<LAB-ID>/lab-manifest.yaml`**, read by the academy: `id` (equal to the folder name), `order`,
  `title`, `category`, `difficulty`, `engine`, `engine_version`, `cwe` (primary CWE-943 plus related CWEs),
  `summary`, `scenario`, `objective`, `application` (feature, route, vulnerable parameter, query context, start
  page), `query` (the vulnerable and the secure query), `learning_objectives`, `prerequisites`, `accounts`,
  `completion` (rule, condition, evidence), `reset` (procedure, scope: the engines a reset touches),
  `secure_implementation`, `code` (vulnerable file, secure file, `#region` name), `source_to_sink`, `root_cause`,
  `remediation`, `hints`, `solution.walkthrough`, `database_notes` and `regression_test`. Text may contain
  per-instance placeholders such as `{target_order}`, `{licence_order}`, `{seller_api_key}`, `{admin_email}`,
  `{learner_ref}`, `{northwind}` and `{pin_tracking}`, which the academy fills from the validator's facts.
  [docs/lab-catalog.md](lab-catalog.md) is generated from these files by `tools/generate_lab_catalog.py`.
- **`services/validator/nexamart2_validator/labs.py`**, read by the validator: the lab id and title, the engine,
  the start page, the shop feature that reports the solving observation, and the completion rule. The instance
  key (`opr01`, `restvh01`), database name (`nm2_lab_opr01`) and, for CouchDB labs only, the CouchDB database
  (`nm2_sellerhub_cdb01`) derive from the id; the other labs use the live store's `nm2_sellerhub_live`.

The API labs (all 49 REST, SOAP and GraphQL labs) add three manifest fields: `api` (`rest`, `soap` or
`graphql`), `technique` (one of the eight categories, shown as a second category badge) and `api_entry` (the
entry point the lab page shows, with the address the range is published on). Their `category` is `rest-api`,
`soap-api` or `graphql-api`, and `difficulty` runs from Beginner to Insane. Insane labs also list
`chain_techniques`: two or more techniques, their own `technique` among them. At Very Hard and Insane the lab page
does not show the vulnerable input or the query context, and the walkthrough ends with a complete solution script
(Python 3 with `requests`, given the launch cookies in `NM2_COOKIE`) that `tests/e2e/test_labs.py` runs as it is:
it must solve the lab in the vulnerable build and stop with an error in the patched build. The academy's loader
(`catalog.py`) refuses an API lab without these fields, another lab with them, a Very Hard or Insane lab that is
not an API lab, and `chain_techniques` on a lab that is not Insane.

In the shop, each vulnerable module in `src/vulnerable/` (one per lab, registered in `src/vulnerable/index.js`)
starts with a header (lab, CWE, route or operation, parameter, query context, secure counterpart) and sits between
`// #region NM2:<LAB-ID> vulnerable` markers. Its secure counterpart in `src/features/*.js` sits between
`// #region NM2:<LAB-ID> secure` markers; for the API labs that is `api.js`, `api-hard.js`, `soap.js`,
`soap-returns.js`, `graphql.js` or `graphql-hub.js`. The academy's code view shows both regions.

## State

`nm2_training` is reachable only by the validator's account (`nm2_provisioner`):

| Collection | Content |
|---|---|
| `lab_state` | One document per lab and for `LIVE`: `generation`, `status` (`preparing`, `ready`, `error`), `targets` (ground truth), `secrets`, `facts` (values the learner may see), `connection`, `solved`, `solvedAt`, `evidence`, last launch mode |
| `progress` | Started, hints revealed, solution viewed, solved, first and last solved time. Survives lab resets; **Reset all progress** clears it |
| `activity` | Capped (5 MB) feed for the lab pages and the Progress page |
| `observations` | Capped (10 MB) log of what the shops reported |
| `tickets` | Launch-ticket nonces (TTL index) |
| `meta` | The lab currently running, and the solve notification's in-app switch (`solve_notification`, starts On; removed with the volume by `./nexamart2 down`) |

## Solve notification

`templates/solve-notification.md` describes it for every lab. Here: the validator records a solve when the shop
reports what it did, so a solve is known with no academy page open and no timer is needed. The academy serves
`/__solve/` (the shared `notify.js`, `notify-worker.js` and `notify.css`, `settings` and the `events` stream),
outside its CSRF and session handling; the gateway proxies NexaMart2's `/__solve/` to it and adds
`<script src="/__solve/notify.js" data-surface="app" defer>` before `</body>` of every HTML page that is not a
download. The validator's MongoDB is the one source of truth: while a stream is open, one reader per academy
process reads it every 0.5 s and wakes that process's streams, so a solve recorded by any validator process or a
change of the switch reaches every open page within about a second. A browser shares one stream per origin
across its tabs (`notify-worker.js`), and NexaMart2 shows the switch's pill only in the first tab that opens it in
a browser, until the learner picks On or Off in it (the academy's switch is always there); the gateway allows 20 open streams per client address and an academy
process 32, which leaves gunicorn threads for pages. NexaMart2's code, routes and Content-Security-Policy are
unchanged; the script, worker and stylesheet are same-origin files its policy already allows. The validator and
the tests' direct checks reach the shops by their internal names, never through the gateway.

## Reset

`POST /v1/labs/<id>/reset` (the lab page's **Reset lab**, or `./nexamart2 reset <LAB-ID>`) does, under a per-lab
lock:

1. increments `generation` and marks the lab `preparing`;
2. builds a fresh copy of the deterministic seed (with the API labs' collections) and applies new per-reset
   secrets with Python's `secrets` module (administrator password and digest, staff coupon code, corporate gift
   card, Kestrel licence key, POS PIN, Margaret's account number, seller API key, the passwords of the partner
   accounts the learner does not own, the delivery PIN, the administrator's device token, the trade price list
   code) and picks a new target order; a Very Hard or Insane lab then adds its own data from `seed_hard.py`, with
   new codes and keys, and its targets and facts;
3. drops the lab's MongoDB users, roles and database, re-creates the collections with their `$jsonSchema`
   validators and indexes (`schemas.py`), inserts the seed and the lab's own extra collections, and creates the
   lab account (`lab_<key>`, readWrite on its own database, new random password); AGG-03 also gets
   `lab_agg03_analytics`;
4. reloads the `nm2drops` Redis Function library, deletes the lab's `redis-drops` namespace (`nm2:<key>:*`),
   reseeds it (the drop, and the lab's own keys: product waitlists for REST-06, a new early-access invitation code
   for GQL-08, lockers for REST-INS-03, label queues for SOAP-INS-03, restock overrides for GQL-VH-03, the codes
   new each time) and (re)creates its two ACL users with new passwords;
5. for each of the ten CouchDB labs, deletes and recreates its partitioned database (`nm2_sellerhub_<key>`), its
   member account, `_security`, the documents (the Seller Hub seed plus the lab's own: GQL-02's listings, the
   Very Hard and Insane labs' documents) and the design documents; the other labs keep the live store's database;
6. stores targets, secrets, facts and connection details, marks the lab `ready` and unsolved, and tells both
   shop containers to drop their pooled clients for that lab.

Sessions bound to the old generation disappear with the old database. Progress is kept. `POST /v1/reset-all`
(`./nexamart2 reset`) does this for the live store and all 71 labs in turn.

## Background work in the validator

| Loop | Interval | What it does |
|---|---|---|
| Boot | once, retried every 5 s while engines start | Creates CouchDB system databases, builds the Redis search index, loads Redis drops, prepares the live store, then every lab that is not `ready`, four at a time |
| MongoDB watchdog | every 5 s | `currentOp` on `nm2_lab_*` and `nm2_live`; `killOp` for any lab operation running 10 s or longer |
| Redis watchdog | every 3 s | Rebuilds `redis-search` or `redis-drops` content after a restart (every ready instance's namespace, with its stored ACL passwords; the codes kept in Redis are drawn again, the targets are stable names); sends `SCRIPT KILL` when `redis-drops` has answered `BUSY` for 2 s, or `SHUTDOWN NOSAVE` if the script already wrote (the container restarts empty and is reseeded) |
| Heal | every 30 s (inside the Redis loop) | Re-provisions lab instances in `error`, or stuck in `preparing` for more than 2 minutes |

## Request flow examples

**OPR-01, vulnerable build:**

```text
GET /orders/track?order=NM2-118042&email[$ne]=x
 → gateway (cookie nexamart2_build=vulnerable) → shop
 → Express "extended" query parser: req.query.email = { $ne: "x" }
 → vuln(req, "OPR-01") → vulnerable/opr01-order-tracking.js
 → db.orders.findOne({ orderNumber: "NM2-118042", "billing.email": { $ne: "x" } })   as lab_opr01
 → page renders the order → observe({feature: "orders.track", ids: [order _id]})
 → validator: target_documents_returned → solved
```

**The same request, patched build:**

```text
 → gateway (cookie nexamart2_build=secure) → shop-secure
 → features/cart.js trackOrder: validation.email({ $ne: "x" }) throws BadInput (not a string)
 → no query runs; 404, the tracking page says it cannot find the order; nothing to observe
```

**REST-01, an API lab, vulnerable build:**

```text
POST /api/v2/pickups/lookup   Cookie: nexamart2_lab=…; nexamart2_build=vulnerable; nexamart2_sid=…
Content-Type: application/json   {"store": "S-01", "code": {"$gt": 0}}
 → gateway (cookie nexamart2_build=vulnerable) → shop
 → context.middleware(): nexamart2_lab → REST-01's instance (nm2_lab_rest01)
 → express.json: req.body.code = { $gt: 0 }
 → features/api.js: API edge (method, JSON body) → route table → pickupLookup
 → vuln(req, "REST-01") → vulnerable/rest01-pickup-code.js
 → db.pickups.findOne({ storeId: "S-01", code: { $gt: 0 }, status: "ready" })   as lab_rest01
 → JSON response with the pickup → observe({feature: "api.v2.pickups", ids: [pickup _id]})
 → validator: target_documents_returned (another customer's pickup) → solved
```

**The same request, patched build:**

```text
 → gateway (cookie nexamart2_build=secure) → shop-secure
 → features/api.js lookupPickup: the JSON schema wants code as a six-digit integer; BadInput
 → no query runs; 400 "The request was not in the expected format."; nothing to observe
```
