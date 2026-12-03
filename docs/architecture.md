# Architecture

NexaMart2 NoSQLi Range is a Docker Compose project (`nexamart2-nosqli-range`) of ten services. A realistic
marketplace, NexaMart2, runs as two builds of one image beside each other. A training dashboard (the academy)
and a validator (the single authority on lab state) sit next to it. The databases are real MongoDB, Redis and
CouchDB engines on an internal network. This page describes the services, networks, the two builds, how a lab is
launched, observed, validated and reset, and how labs are configured.

## Services

| Service | Image (base) | Stack | Role | Networks |
|---|---|---|---|---|
| `gateway` | `nexamart2-nosqli-range/gateway:1.0` (`nginx:1.27.5-alpine`, config baked in) | nginx | The only published service. `:8080` proxies to `shop` or `shop-secure` by the `nexamart2_build` cookie and adds the solve-notification script before `</body>` of HTML pages (not HTML sent as a download); `:8090` proxies to the academy. `/__solve/` on both goes to the academy, unbuffered, with at most 20 open event streams per client address. Returns 404 for `/internal/` on both. | `edge`, `front` |
| `shop` | `nexamart2-nosqli-range/shop:1.0` (`node:24.22.3-bookworm-slim`) | Node.js 24, Express 5.3.0, Nunjucks 3.2.4, `mongodb` 7.9.1, `redis` 6.4.0, ajv 8.20.0, helmet 8.3.0 | NexaMart2, **vulnerable build** (`NEXAMART2_BUILD=vulnerable`). App on `:3000`, internal control API on `:3100`. | `front`, `core`, `data` |
| `shop-secure` | same image | same | NexaMart2, **secure build** (`NEXAMART2_BUILD=secure`). Never loads `src/vulnerable/`. | `front`, `core`, `data` |
| `academy` | `nexamart2-nosqli-range/python:1.0` (`python:3.12.16-slim`) | Flask 3.1.3, gunicorn 27.0.1, PyYAML, Markdown | Training dashboard on `:8100`: catalogue, lab pages, hints, walkthroughs, code view, progress, accounts, mailbox, environment, docs. No database access: everything goes through the validator. | `front`, `core` |
| `validator` | same Python image | Flask, pymongo 4.20.2, redis-py 8.2.0, urllib for CouchDB | Lab state authority on `:7100`: seed, provisioning, reset, launch tickets, observations, completion rules, watchdogs. Owns `nm2_training`. | `core`, `data` |
| `mongo` | `nexamart2-nosqli-range/mongo:8.0` (`mongo:8.0.38`) | MongoDB 8.0.38 | Live store, 55 lab databases and `nm2_training`. Authorisation on, server-side JavaScript on (three labs), JIT off. | `data` |
| `redis-search` | `nexamart2-nosqli-range/redis:8.2` (`redis:8.2.11-alpine`) | Redis 8.2 with the Query Engine | Product index for the header's instant search (RED-01). No persistence; reseeded by the validator. | `data` |
| `redis-drops` | same Redis image | Redis 8.2, Lua, Functions | Limited-release "drops": stock and reservations, one namespace per lab instance (RED-02). No persistence. | `data` |
| `docstore` | `nexamart2-nosqli-range/couchdb:3.5` (`couchdb:3.5.3`, Fauxton deleted) | CouchDB 3.5.3 | Seller Hub payouts and settlement statements (CDB-01, CDB-02 and the live store). | `data` |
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
starting that flow again.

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
   redirects to the lab's starting page (for example `/orders/track`).
4. Every following request is served from that lab's own database with that lab's own least-privilege
   account. Sessions are stored in the instance's `sessions` collection (8-hour TTL).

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

The gateway never proxies `:3100` or `:7100`, and returns 404 for any `/internal/` path on both published ports.

## Observations

The shop calls `observe()` where it **acts**: after sending records in a response, creating a session, placing
an order, recording a payout, activating a licence, writing an alert notification or making a reservation.

```json
{ "lab": "OPR-01", "generation": 7, "build": "vulnerable", "mode": "vulnerable",
  "feature": "orders.track", "kind": "documents",
  "actor": {"id": "…", "kind": "guest", "roles": []},
  "ids": ["665f…"], "fields": [], "via": null, "sessionId": null, "elapsedMs": null }
```

- `ids` are the `_id`s (or Redis/CouchDB keys) of what was actually sent, stored or created.
- `fields` are the key names present in returned objects (AGG-02 needs them).
- `actor` describes the signed-in principal: kind, roles, region, seller id, customer reference.
- **No request input text is ever sent**, so no rule can match a payload string, even by accident.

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
| `session_created` | AUTH-01, AUTH-02, AUTH-03, BLIND-01, BOOL-02 | A session for the target principal was created by the named path (`email-code` for the administrator, `staff-digest` for a Finance team member, `pos-pin` for `mara.quinn`, `password` for the administrator after recovery), confirmed in the `sessions` collection with the current generation. AUTH-03 and BLIND-01 also need a `password.recovered` audit entry since the reset and a password hash that differs from the reset-time hash |
| `order_paid_with` | OPR-02, BOOL-01 | A customer account placed an order with the internal staff coupon, or paid with Harbor & Finch Events' corporate gift card (and is not Harbor & Finch), confirmed on the order document |
| `license_activated` | BLIND-02 | Kestrel Analytics' NexaStudio Pro licence now belongs to another account, confirmed on the `licenses` document |
| `payout_exceeds_earned` | AGG-01 | A Trailhead Media payout request is larger than its approved commission, recomputed from `commissions` |
| `hidden_fields_exposed` | AGG-02 | A sales-report response returned `unitCostCents` inside group keys for Aurora X2 Espresso Machine sales lines |
| `foreign_collection_returned` | AGG-03 | An analytics response contained the administrator's `users` document |
| `reservation_while_sold_out` | RED-02 | The learner's customer reference holds a reservation of at least 1 for the sold-out Aurora X2 Limited Edition, read back with `HGET` |

A solve records one line of evidence (for example *"A session for administrator was created by the email-code
sign-in."*), which the academy shows on the lab page. Because every secret is random per reset, an old payload's
output is never enough.

## Lab configuration

Two sources describe a lab, and `tests/e2e/test_manifests.py` checks that they agree:

- **`labs/<LAB-ID>/lab-manifest.yaml`**, read by the academy: `id` (equal to the folder name), `order`,
  `title`, `category`, `difficulty`, `engine`, `engine_version`, `cwe` (primary CWE-943 plus related CWEs),
  `summary`, `scenario`, `objective`, `application` (feature, route, vulnerable parameter, query context, start
  page), `query` (the vulnerable and the secure query), `learning_objectives`, `prerequisites`, `accounts`,
  `completion` (rule, condition, evidence), `reset` (procedure, engines), `secure_implementation`, `code`
  (vulnerable file, secure file, `#region` name), `source_to_sink`, `root_cause`, `remediation`, `hints`,
  `solution.walkthrough`, `database_notes` and `regression_test`. Text may contain per-instance placeholders such
  as `{target_order}`, `{licence_order}`, `{seller_api_key}`, `{admin_email}`, `{learner_ref}` and `{northwind}`,
  which the academy fills from the validator's facts. [docs/lab-catalog.md](lab-catalog.md) is generated from
  these files.
- **`services/validator/nexamart2_validator/labs.py`**, read by the validator: the lab id and title, the engine,
  the start page, the shop feature that reports the solving observation, and the completion rule. The instance
  key (`opr01`), database name (`nm2_lab_opr01`) and CouchDB database (`nm2_sellerhub_cdb01`) derive from the id.

In the shop, each vulnerable module in `src/vulnerable/` starts with a header (lab, CWE, route, parameter, query
context, secure counterpart) and sits between `// #region NM2:<LAB-ID> vulnerable` markers. Its secure
counterpart in `src/features/*.js` sits between `// #region NM2:<LAB-ID> secure` markers. The academy's code
view shows both regions.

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
2. builds a fresh copy of the deterministic seed and applies new per-reset secrets with Python's `secrets`
   module (administrator password and digest, staff coupon code, corporate gift card, Kestrel licence key, POS
   PIN, Margaret's account number, seller API key) and picks a new target order;
3. drops the lab's MongoDB users, roles and database, re-creates every collection with its `$jsonSchema`
   validator and indexes, inserts the seed, and creates the lab account (`lab_<key>`, readWrite on its own
   database, new random password); AGG-03 also gets `lab_agg03_analytics`;
4. reloads the `nm2drops` Redis Function library, deletes the lab's `redis-drops` namespace, reseeds it and
   (re)creates its two ACL users with new passwords;
5. for CDB-01 and CDB-02, deletes and recreates the partitioned CouchDB database, its member account,
   `_security`, documents and design documents;
6. stores targets, secrets, facts and connection details, marks the lab `ready` and unsolved, and tells both
   shop containers to drop their pooled clients for that lab.

Sessions bound to the old generation disappear with the old database. Progress is kept. `POST /v1/reset-all`
(`./nexamart2 reset`) does this for the live store and all 55 labs in turn.

## Background work in the validator

| Loop | Interval | What it does |
|---|---|---|
| Boot | once, retried every 5 s while engines start | Creates CouchDB system databases, builds the Redis search index, loads Redis drops, prepares the live store, then every lab that is not `ready`, four at a time |
| MongoDB watchdog | every 5 s | `currentOp` on `nm2_lab_*` and `nm2_live`; `killOp` for any lab operation running 10 s or longer |
| Redis watchdog | every 3 s | Rebuilds `redis-search` or `redis-drops` content after a restart; sends `SCRIPT KILL` when `redis-drops` has answered `BUSY` for 2 s, or `SHUTDOWN NOSAVE` if the script already wrote (the container restarts empty and is reseeded) |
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
