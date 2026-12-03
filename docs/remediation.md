# Remediation

Every lab has a secure implementation, and the patched build (`shop-secure`) runs it for the same request. This
page collects the rules they follow and shows them per lab family, with code from `services/shop/src/features/`
(the regions marked `// #region NM2:<LAB> secure`). [Every lab](#every-lab) lists all 71 labs with the file and
functions of their secure code and what it does. The end-to-end suite proves each exploit fails against the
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
   `seller_id` cannot be overridden. The API labs scope the carrier (`carrier`), the partner (`partner`), the
   seller (`seller_id`) and the caller (`userId`) the same way, after any client-supplied filter, and add their
   fixed conditions (`status: "published"`, `status: "live"`, `status: "open"`, `visibility: "public"`) after it too.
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

The REST, SOAP and GraphQL labs follow the same nine rules and add these:

10. **Secrets are compared in the application, never by the query.** The record is found by its identifier with
    `$eq`; the secret (a partner password, device token, API key secret, session token, passcode, PIN, digest or
    access code) is then compared in the shop with `crypto.timingSafeEqual` on the SHA-256 of both values, so the
    database is never asked a question about the secret (SOAP-02, GQL-05, REST-VH-02, SOAP-VH-03, REST-INS-01,
    REST-INS-02, SOAP-INS-02, GQL-VH-01, GQL-INS-01, GQL-INS-02, GQL-INS-04).
11. **Every check counts.** An allowance is charged inside the resolver, each time a check runs, so aliases,
    fragments and batched operations all count (GQL-03, GQL-08, GQL-VH-01). A count taken from the query document
    must follow fragments: the secure `countChecks` counts every `registryAccess` field of the document, fragment
    definitions included.
12. **Custom GraphQL scalars are checked whichever way the value arrives.** graphql-js calls a scalar's
    `parseLiteral` for a value written in the query text and `parseValue` for one sent in `variables`. `SafeFilter`
    checks only literals, so the secure `wishlistSearch` runs the same check on the value in the resolver
    (GQL-VH-02). `JSON` and `DeviceToken` have no parsing rules at all, so every resolver that takes them checks the
    type and shape of what it receives.
13. **Redis keys by exact name.** Keys are read by their exact names (`EXISTS`, `HGETALL`), never through a
    `SCAN MATCH` or `KEYS` pattern built from input (REST-06, GQL-08, GQL-VH-03). Where a list needs a pattern, it
    is built from a value checked against its exact shape (a store `S-01` to `S-05`) or from the caller's own
    carrier code, so no glob character (`*`, `?`, `[`, `]`, `\`) from the request reaches it (REST-INS-03,
    SOAP-INS-03).
14. **Pipeline stages come from an allowlist.** No stage, collection name or field path is taken from the request.
    REST-INS-01's `compareWith` must be one of two collection names, which the server puts in its own `$unionWith`.
    Where a client describes stages, each one is checked against the allowed types and shapes and anything else is
    refused: `group`, `sort` and `limit` on fixed fields (SOAP-06); `$group` by week, channel or region with `$sum`
    accumulators, `$sort` and `$limit` (GQL-INS-01); `match`, `group`, `limit`, and a `lookup` that reads only
    `carriers` with fixed fields (SOAP-INS-02).
15. **Validate the value the handler uses, after decoding and normalising.** Edge rules and filters see the raw
    request; the handler sees the parsed value. The secure REST-VH-01 handler checks the decoded JSON values itself,
    with the edge rules still in front, and REST-VH-03 normalises the text (NFKC) before it keeps only letters and
    digits.
16. **SOAP: documented elements, read as text, by namespace and local name.** The secure handlers never use the
    partner kit's XML-to-value mapper (`toValue` in `src/soap/xml.js`), which turns `op` attributes into operators,
    `xsi:type` into types and child elements into objects. They read each documented element as text (an element
    with child elements has no text), accept only the documented `op` values and refuse `xsi:nil` where it is not
    documented. SOAP-VH-01 checks the parsed document, not the raw XML, and accepts a criterion only when both its
    namespace and its local name are documented.
17. **Every way in gets the same checks.** A retired API version answers 410 Gone (REST-02), a withdrawn SOAP action
    is refused, not routed (SOAP-03), a method reached through `X-HTTP-Method-Override` validates like the others
    (REST-05: PATCH like PUT), a form body is checked like a JSON one (REST-03), and `/api/v2/batch` runs the same
    handlers as single calls (REST-07).

## Why filtering is not the fix

Removing `$` keys (as `mongo-sanitize` does) or blocking words is the tempting fix, and NexaMart2 shows why it is
not enough:

* **MDB-01.** The customer verification API strips `$`-prefixed keys after parsing Extended JSON, and the stripping
  visibly works for `{"$ne": …}`. But `{"$regularExpression": …}` has already become a `BSONRegExp` value, which is
  not a plain object. MongoDB treats a regex value in an equality position as a pattern.
* **AGG-03.** The analytics endpoint checks that every stage is an object with one `$` key. `$unionWith` is exactly
  that.
* **SEC-01, SEC-02.** The stored values are valid strings. Any filter at the entry point passes them.
* **REST-VH-01.** The API's edge rule set reads the raw request bytes and blocks `$`. The JSON parser decodes
  escape sequences after the rules ran, so the handler receives a value the rules never saw.
* **REST-VH-03.** The search removes query-syntax characters and only then normalises full-width characters
  (NFKC), which turns them back into query syntax.
* **SOAP-VH-01.** A filter on the raw XML matches element and attribute names as they are written; the partner kit's
  mapper reads local names, so the two disagree about a namespace-prefixed name.
* **GQL-VH-02.** The `SafeFilter` scalar checks a filter written in the query text, not one sent in `variables`.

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

The API labs with a stored value follow the same rule. REST-05, SOAP-05, GQL-06, REST-INS-04, SOAP-INS-01 and
GQL-INS-03 check the value against its documented shape when it is saved; when it is used they take it only if it
still has the expected type (a string, an integer) and build the query from it on the server. GQL-VH-04 checks the
nickname when it is saved and never puts it in a query: the statistics are read by the caller's own id.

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

## Every lab

Each lab's secure code is the region `// #region NM2:<LAB-ID> secure` in the file named below, under
`services/shop/src/features/`, followed by the functions it defines. The same reference is in each manifest
(`secure_implementation.reference`), and the academy's code view shows it beside the vulnerable module
(`services/shop/src/vulnerable/`).

### Core labs

| Lab | Secure code | What it does |
|---|---|---|
| OPR-01 | `cart.js`: `trackOrder` | The order number (`NM2-` and six digits) and the email address must be strings of that shape; `$eq` on `orderNumber` and the normalised `billing.emailLower`. |
| OPR-02 | `cart.js`: `findCoupon`, `couponAllowedAtCheckout` | The code is a 4–32 character string of letters, digits and dashes, compared with `$eq`; the coupon's audience must be one the buyer belongs to, checked again at checkout. |
| OPR-03 | `admin.js`: `searchCustomers` | The filter takes `tier` (enum), `city` and an escaped last-name prefix only; unknown keys are refused; the agent's own `region` is set last with `$eq`. |
| AUTH-01 | `account.js`: `redeemLoginCode` | The code must be six digits; the newest unused code for the address is fetched with `$eq` and its HMAC compared in constant time; five wrong tries use the code up; a code works once. |
| AUTH-02 | `admin.js`: `staffSignIn` | The patched page sends the password; a schema requires two strings, the account is found by username with `$eq` and its scrypt hash verified in code. |
| AUTH-03 | `account.js`: `completeRecovery` | A schema requires strings (token 20–43 URL-safe characters); `sha256(token)` is compared in constant time; the recovery record is removed and every session of the account ends. |
| BOOL-01 | `cart.js`: `checkBalance` | The number must match the card format exactly and is compared with `$eq`; 10 balance checks a minute per session. |
| BOOL-02 | `account.js`: `emailTaken` | An email address, compared with `$eq` on the lower-cased, uniquely indexed `emailLower`; no server-side JavaScript. |
| BLIND-01 | `account.js`: `verifyRecoveryToken` | A schema requires a token string of the token format; it is compared with `$eq`. The patched build stores only a SHA-256 of a 32-byte token. |
| BLIND-02 | `account.js`: `searchOrders` | The term is a string of at most 80 characters, escaped for a regular expression; the query is scoped by `customerId` with `$eq`; no JavaScript. |
| API-01 | `storefront.js`: `searchProducts` | An ajv schema allows category, brand, price range and stock filters only; the filter is built field by field and `status` and `audience` are fixed by the server. |
| API-02 | `account.js`: `listOrders` | A schema allows a list of known statuses and ISO dates; the filter starts from the caller's `customerId` with `$eq`. |
| AGG-01 | `partners.js`: `commissionReport`, `payoutAmount` | Only `status` (enum) and months (`YYYY-MM`); the `$match` is built on the server with `affiliateId` last; the payout is recomputed from approved commissions in the database. |
| AGG-02 | `admin.js`: `salesReport` | Group by is looked up in a `Map` of server-defined expressions (category, brand, channel, day); a `$project` keeps only the reported fields. |
| AGG-03 | `admin.js`: `analyticsQuery` | No client stages: a schema of dataset, metric, period, sort and limit, which the server turns into stages; the query runs as an account that may only `find` on `orders`, `order_items` and `products`. |
| SEC-01 | `account.js`: `runAlert` | The stored text is data: escaped for a regular expression, in a filter built as an object; no JavaScript. |
| SEC-02 | `account.js`: `validatePreferences`, `recommendations` | A known department and a known brand when saved; a filter built as an object with `$eq` when used. |
| MDB-01 | `verify.js`: `verifyBuyer` | Plain `JSON.parse` (no Extended JSON), an ajv schema (an email string and a `####-####` string), and `$eq` on both. |
| RED-01 | `storefront.js`: `suggest` | The department is a known slug; the typed words travel as `PARAMS` (DIALECT 2); the shop's Redis user can read and search but not write. |
| RED-02 | `drops.js`: `reserve` | `FCALL reserve` (library `nm2drops`) with keys as `KEYS` and values as `ARGV`; the quantity is 1 or 2; the patched build's ACL user may call `FCALL` but not `EVAL`. |
| CDB-01 | `seller.js`: `searchPayouts` | A schema allows status and a period range only; `fields` are fixed; the request goes to `/{db}/_partition/<seller>/_find`. |
| CDB-02 | `seller.js`: `statements` | From and To must be `YYYY-MM`; the URL is built with `URLSearchParams` and `JSON.stringify` and reads the partitioned view of the seller's partition. |

### REST API

| Lab | Secure code | What it does |
|---|---|---|
| REST-01 | `api.js`: `lookupPickup` | A JSON schema: `store` one of S-01 to S-05, `code` an integer from 100000 to 999999, no other keys; both compared with `$eq`. |
| REST-02 | `api.js`: `v1Products` | Every `/api/v1` route answers 410 Gone and points to `/api/v2`, whose parameters are typed. |
| REST-03 | `api.js`: `lookupCase` | Whatever the content type (JSON or form), `caseNumber` must be a string `RC-` and six digits and `email` an email address; both compared with `$eq`. |
| REST-04 | `api.js`: `productFields` | `fields` must be a string; each comma-separated name must be a documented field, which maps to a fixed expression chosen by the server; any other name is refused. |
| REST-05 | `api.js`: `patchProfile`, `invoices` | PATCH, also when reached through `X-HTTP-Method-Override`, checks its body with the same schema as PUT; the invoices query uses the stored company only if it is a string, compared with `$eq`. |
| REST-06 | `api.js`: `waitlist` | The SKU must match `^[A-Z]{3}-[A-Z0-9]{2,5}$`, so it holds no glob character; the invitation-only check runs on that exact value; entries are read with `HGETALL` by exact key names, never by a pattern. |
| REST-07 | `api.js`: `validateCoupon` | A JSON schema requires `code` as a string of 3 to 40 characters, compared with `$eq`; sub-requests of a batch run the same handler. |
| REST-08 | `api.js`: `payoutsPage` | The cursor is signed (HMAC) and carries the seller id and CouchDB's bookmark only; a cursor that is unsigned or another seller's is refused; the selector is built on the server and runs in the seller's partition. |
| REST-09 | `api.js`: `verifyLicence` | A JSON schema: `orderNumber` `NM2-` and six digits, `key` `NXS-XXXX-XXXX-XXXX`; both compared with `$eq`, so the answer can only confirm a whole key. |

### SOAP API

| Lab | Secure code | What it does |
|---|---|---|
| SOAP-01 | `soap.js`: `findShipments` | Only the documented criteria (`status`, `shippedOn`, `region`), each a text value with `op` eq, gte, lte or in; a `carrier` criterion must name your own carrier; the carrier scope is set last with `$eq`. |
| SOAP-02 | `soap.js`: `authenticateToken` | `Username` and `Password` are read as text only; the account is found by username with `$eq`; the password is compared in constant time. |
| SOAP-03 | `soap.js`: `trackShipment`, `trackV1` | `TrackShipmentV1` is refused with a Client fault, not routed; `TrackShipment` takes a tracking number of the documented shape (`1Z` and ten letters or digits) and finds only your own carrier's shipments. |
| SOAP-04 | `soap.js`: `brandFeed` | The brand is a query parameter (`PARAMS`), so none of its characters is query syntax, whatever the XML decoded. |
| SOAP-05 | `soap.js`: `saveRule`, `pickList` | The match is read as text (`region`, `dock`) and stored as a string and an integer; the region `KEY` is refused; the pick list uses only stored values of those types, with the carrier scope, and the key-account guard is its own `$and` clause. |
| SOAP-06 | `soap.js`: `carrierReport` | Only `group`, `sort` and `limit` stages, from fixed field names and an integer limit of 1 to 100, after the server's carrier `$match`; any other type is refused. |
| SOAP-07 | `soap.js`: `confirmDelivery` | The PIN must be six digits and is compared with `$eq` on the stored value, with the tracking number and your own carrier; nothing from the request becomes an expression. |
| SOAP-08 | `soap.js`: `settlements` | The selector is built on the server and runs in the account's own partition; `sellerId` may only be the account's own id (or `xsi:nil` for it); `period` is `YYYY-MM` text with eq, gte or lte. |

### GraphQL API

| Lab | Secure code | What it does |
|---|---|---|
| GQL-01 | `graphql.js`: `products` | `where` takes only `brand` (text, `$eq`) and `maxPrice` (whole dollars, `$lte`); `status` and `audience` are set last by the server. |
| GQL-02 | `graphql.js`: `listings` | `filter` takes only `category` (a known category) and `seller` (`S-` and four digits), compared with `$eq`; `status: "live"` is set last. |
| GQL-03 | `graphql.js`: `priceListAccess` | Every resolver call counts against 10 checks a minute, aliases and batched operations included; the code must be a string `TPL-` and six letters or digits, compared with `$eq`. |
| GQL-04 | `graphql.js`: `appSearch` | `priceRange` must be two whole numbers; both ends and the search words travel as `PARAMS`. |
| GQL-05 | `graphql.js`: `deviceSignIn` | The token must be a string `dt_` and 40 hex digits; the account is found by its exact address and the token compared in the shop, in constant time, with the account's active devices. |
| GQL-06 | `graphql.js`: `saveView`, `viewStatements` | A view stores only `period`, or `from` and `to`, as `YYYY-MM` strings; its statements are read in your own partition with a selector built from them. |
| GQL-07 | `graphql.js`: `related` | `options` takes only `sameBrand` (true or false); the server builds a `find` on `products`. |
| GQL-08 | `graphql.js`: `earlyAccess` | Every resolver call counts against 12 checks a minute, batched operations included; the code must be six letters or digits and is read by its exact key name (`EXISTS`). |

### Very Hard and Insane

| Lab | Secure code | What it does |
|---|---|---|
| REST-VH-01 | `api-hard.js`: `stockFor` | The handler checks the decoded values: `sku` a string of the documented shape, `store` one of S-01 to S-05, both compared with `$eq`. The edge rules stay in front, but the handler no longer depends on them. |
| REST-VH-02 | `api-hard.js`: `credentialsOf`, `findKey` | Only the documented key format (`pk_live_…` and a 32-hex-digit secret) is read; the key is found by its id with `$eq` and the secret compared in the shop, in constant time. |
| REST-VH-03 | `api-hard.js`: `appQuery` | The text is normalised (NFKC) first, then only letters and digits are kept, at most six words, each a `PARAMS` value. |
| REST-VH-04 | `api-hard.js`: `listingExists` | `match` must be exactly one `sku`, a string of the documented shape compared with `$eq`; no field name or operator from the request reaches the selector, and only `_id` is returned. |
| REST-INS-01 | `api-hard.js`: `trustedDevice`, `payrollReport` | The device token must be `dt_` and 40 hex digits, compared in the shop, in constant time, with the account's active devices; `compareWith` is one of two collection names and the pipeline is built on the server. |
| REST-INS-02 | `api-hard.js`: `openApplication`, `sandboxOrders` | The partner code and six-digit passcode must have their documented shapes; the application is found by code with `$eq` and the passcode compared in the shop; the sandbox `filter` takes only `status` (enum) and `orderRef`, with `$eq`, and the server sets the sandbox and partner scope. |
| REST-INS-03 | `api-hard.js`: `lockersAt`, `codeMatches` | The store (S-01 to S-05) and the locker (two digits) are checked before they are part of a key name or pattern; the code check asks for one exact key (`EXISTS`). |
| REST-INS-04 | `api-hard.js`: `saveZone`, `zoneFor` | A stored zone is only a three-digit `postcodePrefix` and an optional `district` name; the delivery page uses the prefix only if it is a string, compared with `$eq` beside the server's `active` and `public` conditions. |
| SOAP-VH-01 | `soap-returns.js`: `findReturns` | Only the documented criteria (`status`, `raNumber`, `createdOn`), matched by namespace and local name, each a text value with `op` eq or in; the partner scope is set last with `$eq`. |
| SOAP-VH-02 | `soap-returns.js`: `validateLabel` | The label code must be eight letters or digits and is compared with `$eq`; no JavaScript runs, and the answer is the same whatever the code. |
| SOAP-VH-03 | `soap-returns.js`: `consoleSession` | The console session's `user` and `token` are read as text and must have their documented shapes; the session is found by its exact user and the token compared in the shop, in constant time. |
| SOAP-VH-04 | `soap-returns.js`: `listingTaken` | `listing` must hold exactly one `<sku>`, without attributes or child elements, of the documented shape, compared with `$eq`; only `_id` is returned. |
| SOAP-INS-01 | `soap-returns.js`: `saveRule`, `ruleMatches` | A rule matches only on `status` and `reason`, stored as plain strings; the portal compares them with `$eq` and sets the open status and the partner scope after them. |
| SOAP-INS-02 | `soap-returns.js`: `opsAccount`, `pipelineOf` | The username and the six-digit PIN are text of their documented shapes and the PIN is compared in the shop; stages are built from attributes only, and a lookup reads `carriers` only, with fixed fields. |
| SOAP-INS-03 | `soap-returns.js`: `labelQueues`, `checksumMatches` | The pattern may only name the caller's own queue, and the scan pattern is built from the caller's carrier code; the checksum check asks for one exact key (`EXISTS`) of the documented shape. |
| SOAP-INS-04 | `soap-returns.js`: `pullListings`, `integrationEvents` | Criteria are `status` and `sku`, text compared with `$eq`, with the seller scope set last; the events search takes `status` only and sets the event kind and the caller's seller id after it. |
| GQL-VH-01 | `graphql-hub.js`: `countChecks`, `registryAccess` | Every `registryAccess` field of the document counts, fragments included, and every check that runs is charged (10 a minute); the passcode must be an 8-character string, compared in the shop. |
| GQL-VH-02 | `graphql-hub.js`: `wishlistSearch` | The `SafeFilter` check runs in the resolver, however the filter arrived (query text or variables): owner fields only, text values compared with `$eq`, and `visibility: "public"` set last. |
| GQL-VH-03 | `graphql-hub.js`: `restockOverride` | The code must be six letters or digits, and the key is read by its exact name (`EXISTS`), never by a pattern. |
| GQL-VH-04 | `graphql-hub.js`: `setNickname`, `reviewStats` | A nickname is 3 to 24 letters, digits, dots, dashes or underscores; the statistics are read from the caller's own record; no JavaScript. |
| GQL-INS-01 | `graphql-hub.js`: `staffSignIn`, `reportPipeline` | The digest must be 40 hex digits, compared in the shop; at most five report stages, each checked: `$group` by week, channel or region with `$sum`, `$sort` and `$limit`, after the server's own `$match` and `$project`. |
| GQL-INS-02 | `graphql-hub.js`: `registries`, `registryUnlock` | `where` takes only `event`, as text compared with `$eq`, with `visibility: "public"` set last; passcodes and funds are never returned; the passcode is an 8-character string compared in the shop. |
| GQL-INS-03 | `graphql-hub.js`: `widgetConfig`, `widgetRows` | Both ends of the range must be months of 2026 (`YYYY-MM` strings); the view is read between `[seller, from]` and `[seller, to]`, and only the seller's own rows are kept. |
| GQL-INS-04 | `graphql-hub.js`: `tradeAccount`, `sheetCodeMatches` | `account.match` takes only `accountNo`, as text compared with `$eq`, with the caller's own scope set last; a price sheet code is a 10-character string compared in the shop. |

## Defence in depth used by the range

| Layer | Where |
|---|---|
| One database and account per lab instance | `nexamart2_validator/provision.py` |
| `$jsonSchema` validators on business collections | `nexamart2_validator/schemas.py` |
| `maxTimeMS` 4000 ms on every lab query but SOAP-02's UsernameToken lookup, two JavaScript queries per session, watchdog at 10 s | `src/config.js`, `src/jslimit.js`, `watchdog.py` |
| Redis ACLs per lab namespace; `-@admin -@dangerous` | `provision.py` |
| CouchDB member-only databases, Fauxton removed | `provision.py`, `services/couchdb/Dockerfile` |
| Generic error pages; no database error text reaches the browser. The APIs answer a failed query with a fixed message; only the returns and seller sync SOAP services put CouchDB's `reason` (or `error`) in their Client fault | `src/server.js`, `features/*.js` |
| SOAP: the XML parser refuses any document type declaration, so no DTD or external entity is read; bodies of at most 64 kB, 2000 elements and 32 levels | `src/soap/xml.js`, `features/soap.js`, `features/soap-returns.js` |
| GraphQL: a token limit on every document, batches of at most 40 operations (`/graphql`, `/graphql/hub`) or none (`/graphql/app`, `/graphql/stores`), at most 8 levels on the hub and store endpoints | `features/graphql.js`, `features/graphql-hub.js` |
| REST: one route table for single calls and `/api/v2/batch` (at most 50 sub-requests, no nested batches); a body that is not JSON needs `X-Requested-With`, which a cross-site form cannot send | `features/api.js` |
