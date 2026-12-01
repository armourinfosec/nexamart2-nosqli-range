# Remediation

Every lab has a secure implementation, and the patched build (`shop-secure`) runs it for the same request. This
page collects the rules they follow and shows them per lab family, with code from `services/shop/src/features/`
(the regions marked `// #region NM2:<LAB> secure`). The end-to-end suite proves each exploit fails against the
patched build while the feature keeps working.

## The rules

1. **Strict types and shapes at the boundary.** `text()`, `email()`, `int()` and `oneOf()` in
   `src/validation.js` throw a 400 for anything that is not exactly a string or number of the expected shape.
   Objects and arrays from the `qs` parser are refused, never coerced with `String()`. JSON bodies are checked with
   **ajv** schemas (`additionalProperties: false`, typed properties, enums, patterns, length limits) before any
   handler logic runs.
2. **Server-controlled query structure.** Filters, pipelines, Redis queries and CouchDB requests are built in code
   from validated values. Client objects are never spread or merged into a query.
3. **Scope keys are set by the server, last, with `$eq`.** `customerId`, `region`, `storeId`, `affiliateId` and
   `seller_id` cannot be overridden.
4. **Allowlists** for field names, group-by dimensions, sort keys and datasets, looked up with `Map` or
   `Object.hasOwn`, never `obj[input]`.
5. **`$eq` on every comparison with a user value**, as defence in depth: it even compares a regular-expression
   value literally (probe `eq_regex_value_is_literal`).
6. **No server-side JavaScript.** No `$where`, `$function` or `$accumulator`. In production set
   `security.javascriptEnabled: false`.
7. **Secrets are stored hashed and compared in constant time.** Sign-in codes use HMAC, reset tokens SHA-256 of 32
   random bytes, passwords and till PINs scrypt. Sensitive endpoints are rate-limited.
8. **Least privilege and schema validation** as the database-level backstop: one MongoDB account per lab
   database, collection-level roles for analytics, `$jsonSchema` validators, Redis ACLs, CouchDB member-only
   databases and partitions.
9. **Each engine's parameterised form:** `FT.SEARCH … PARAMS` (DIALECT 2), Redis Functions with `KEYS`/`ARGV`,
   CouchDB partition-scoped requests built with `URLSearchParams`.

## Why filtering is not the fix

Removing `$` keys (as `mongo-sanitize` does) or blocking words is the tempting fix, and NexaMart2 shows why it is
not enough:

* **MDB-01.** The customer verification API strips `$`-prefixed keys after parsing Extended JSON, and the stripping
  visibly works for `{"$ne": …}`. But `{"$regularExpression": …}` has already become a `BSONRegExp` value, which is
  not a plain object. MongoDB treats a regex value in an equality position as a pattern.
* **AGG-03.** The analytics endpoint checks that every stage is an object with one `$` key. `$unionWith` is exactly
  that.
* **SEC-01, SEC-02.** The stored values are valid strings. Any filter at the entry point passes them.

Validation is useful when it checks the **positive** shape (this must be a 6-digit string), not when it searches
for bad things.

## Per family

### Operator injection: OPR-01, OPR-02, AUTH-01, BOOL-01

```js
// before (OPR-01)
db.collection("orders").findOne({ orderNumber: req.query.order, "billing.email": req.query.email });
// after
const order = text(req.query.order, { pattern: /^NM2-\d{6}$/ });
const email = text(req.query.email, { max: 254, pattern: EMAIL_RE }).toLowerCase();
orders.findOne({ orderNumber: { $eq: order }, "billing.emailLower": { $eq: email } }, { projection: TRACKING_FIELDS });
```

OPR-02 also checks the coupon's audience against the buyer, both when the code is applied and again at checkout.
BOOL-01 adds a rate limit of 10 balance checks per minute per session.

### Authentication: AUTH-01, AUTH-02, AUTH-03, BLIND-01

* Fetch the record by an identifier compared with `$eq`, then **verify the secret in code**: a keyed HMAC for
  sign-in codes, `sha256(token)` for reset tokens, scrypt for passwords, each with `timingSafeEqual`.
* AUTH-02: a client-side digest is a password (CWE-836). The patched sign-in page sends the password, and the
  server verifies its scrypt hash.
* Limit attempts (5 per sign-in code, 5 PINs then a 15-minute lock), make tokens single-use, and end every session
  of an account after a password reset.

### Query-object injection: OPR-03, API-01, API-02

```js
// before (API-02): the browser builds the filter, the server spreads it
db.orders.find({ customerId: user._id, ...body.filter });
// after: typed fields, a schema, the server builds the query
V.body("orders.list", ORDERS_SCHEMA, body);   // status: array of enums; placedFrom/placedTo: dates
const filter = { customerId: { $eq: user._id } };
if (f.status?.length) filter.status = { $in: f.status };
```

### Server-side JavaScript: BOOL-02, BLIND-02, SEC-01

```js
// before (BOOL-02)
users.findOne({ $where: `this.email.toLowerCase() == '${email}'.toLowerCase()` });
// after: a normalised field, unique index, $eq
users.countDocuments({ emailLower: { $eq: email } }, { limit: 1 });
```

BLIND-02 shows that **output filtering is not access control**. The vulnerable search reads every customer's
orders and filters them in code, so timing still leaks. The fix scopes the query in the database
(`customerId: { $eq: user._id }`) and escapes the search text for its regular-expression context.

### Aggregation: AGG-01, AGG-02, AGG-03

See [aggregation-pipelines.md](aggregation-pipelines.md): server-built `$match` with the scope set last, a `Map`
of allowed group-by expressions, no client stages, a collection-level analytics role, and money recomputed from
the ledger, never from a report.

### Second-order: SEC-01, SEC-02

Validate preferences against allowlists **when they are saved** (category in the category list, brand in the brand
list). More importantly, build every later query as an **object**, never as JavaScript or JSON text:

```js
// before (SEC-02)
JSON.parse(`{"status":"published","audience":"consumer","categoryId":"${p.favouriteCategory}","brand":"${p.favouriteBrand}"}`);
// after
{ status: "published", audience: "consumer", categoryId: { $eq: p.favouriteCategory }, brand: { $eq: p.favouriteBrand } }
```

### Redis: RED-01, RED-02

* RED-01: the category is an allowlisted slug; the typed prefix goes in `PARAMS` (`@name:($t0*)` with
  `PARAMS 2 t0 lam DIALECT 2`). The shop's search account can read and search but not write.
* RED-02: one Redis Function (`#!lua name=nm2drops`), loaded by the validator and called with
  `FCALL reserve 2 <stockKey> <reservationsKey> <customerRef> <qty>`. The quantity is validated as 1 or 2 and read
  with `tonumber(ARGV[2])`. The patched build's ACL user may call `FCALL` but not `EVAL`.

### CouchDB: CDB-01, CDB-02

* Validate the request with a schema and fix `fields` on the server.
* Use the engine's tenant boundary: in a partitioned database, `POST /{db}/_partition/{seller}/_find` and
  `/{db}/_partition/{seller}/_design/…/_view/…` cannot leave the seller's partition, even with extra parameters
  (probe `partition_view_extra_param`).
* Build view URLs with `new URL()` and `searchParams.set("startkey", JSON.stringify(from))`, which encodes `&`.

## Defence in depth used by the range

| Layer | Where |
|---|---|
| One database and account per lab instance | `nexamart2_validator/provision.py` |
| `$jsonSchema` validators on business collections | `nexamart2_validator/schemas.py` |
| `maxTimeMS` 4000 ms on every lab query, two JavaScript queries per session, watchdog at 10 s | `src/config.js`, `src/jslimit.js`, `watchdog.py` |
| Redis ACLs per lab namespace; `-@admin -@dangerous` | `provision.py` |
| CouchDB member-only databases, Fauxton removed | `provision.py`, `services/couchdb/Dockerfile` |
| Generic error pages; no database error text reaches the browser | `src/server.js` |
