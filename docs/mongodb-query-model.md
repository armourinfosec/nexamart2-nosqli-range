# The MongoDB query model (as NexaMart2 uses it)

NexaMart2 runs **MongoDB 8.0.38** (`mongo:8.0.38`). The facts below were measured on that engine by the M1 probe
(`tools/probes/run_mongo.sh`, output in `tools/probes/out/mongo.txt`, which `.gitignore` excludes), unless stated otherwise.

## Filters are documents

A `find()` filter is a document. Each key is a field path; each value is either a **literal** (implicit equality)
or an **operator document** whose keys start with `$`:

```js
{ status: "published" }                       // equality
{ priceCents: { $gte: 1000, $lte: 5000 } }    // operators
{ "billing.email": "a@example.com" }          // dotted path into an embedded document
{ $or: [ { a: 1 }, { b: 2 } ], $where: "…" }  // top-level operators
```

This is why operator injection needs no special characters: if a value arrives as `{ $ne: "x" }` instead of
`"x"`, MongoDB reads it as an operator.

## Comparison semantics that matter for the labs

| Probe | Query | Result | Meaning |
|---|---|---|---|
| `ne_null_excludes_missing` | `{ "recovery.token": { $ne: null } }` | only the document that has a token | A missing field compares equal to `null`, so `$ne: null` means "exists and is not null" (AUTH-03). |
| `ne_empty_includes_missing` | `{ "recovery.token": { $ne: "" } }` | all three documents | `$ne: ""` also matches documents without the field. |
| `implicit_regex_value_matches` | `{ username: /^adm/ }` | the administrator | A **regular-expression value** in an equality position matches as a pattern (MDB-01). |
| `eq_regex_value_is_literal` | `{ username: { $eq: /^adm/ } }` | nothing | With `$eq`, a regex value is compared literally. `$eq` is a cheap second line of defence. |
| `exists_string_true` | `{ digest: { $exists: "true" } }` | matches | Operators coerce some argument types, so string values from a form can still be meaningful. |

Other rules used in the labs:

* **Arrays.** `{ roles: "administrator" }` matches when the array contains the value.
* **Duplicate keys.** A filter cannot hold the same key twice. In JavaScript the last key in an object literal,
  `Object.assign` or `JSON.parse` wins *before* the driver sees the filter (OPR-03, API-01, API-02, SEC-02).
* **Ordering.** `findOne()` returns the first match in plan order: insertion order for a collection scan, index
  order when an index is used. With the username index, `administrator` comes first (AUTH-02).
* **`$regex`.** PCRE syntax; `^` anchors make prefix oracles (BOOL-01, BLIND-01).

## Server-side JavaScript in MongoDB 8.0

| Feature | Status in 8.0.38 | Probe evidence | Used by |
|---|---|---|---|
| `$where` | Runs; **deprecated** (each use logs "$where is deprecated") | `where_works` returned the match; `deprecation_log_lines`: 2 × "$where is deprecated" | BOOL-02, BLIND-02, SEC-01 |
| `$function` (in `$expr` or aggregation) | Runs; **deprecated** | `expr_function` returned a match; 1 × "$function is deprecated" | not a lab sink (an alternative AGG-03 payload) |
| `$accumulator` | Runs; **deprecated** | `accumulator` summed 109; 1 × "$accumulator is deprecated" | not used |
| `sleep(ms)` inside `$where` | Available; interrupted by a kill | `where_sleep_1500_one_doc`: 1509 ms; `where_sleep_10000_maxTimeMS_2000`: stopped at **2002 ms** with `MaxTimeMSExpired` | BLIND-02 |
| `db` inside `$where` | Not available | `ReferenceError: db is not defined` | so `$where` can read only the scanned documents |
| `$where` inside an aggregation `$match` | Refused | `BadValue: $where is not allowed in this context` | |
| Unguarded property access | Throws, and the query fails | `TypeError: can't access property "pin", this.pos is undefined` | the error-based oracle in BLIND-02 |
| `--noscripting` | `$where` refused (`Location6108304`) | `noscripting_where` | what production should do |

NexaMart2 keeps server-side JavaScript enabled because three labs need it, and disables the JavaScript JIT
(`--setParameter disableJavaScriptJIT=true`). The secure build never uses server-side JavaScript, so it would run
unchanged with `security.javascriptEnabled: false`. A future MongoDB major version may remove these operators;
the range pins 8.0.38 for that reason.

### Bounding JavaScript

* Every query the shop sends to a lab database carries `maxTimeMS: 4000` (`LAB_MAX_QUERY_MS`). The probe shows
  that `maxTimeMS` also stops a `sleep()` and a query that sleeps on every document (`where_sleep_every_doc…`:
  2001 ms).
* At most two `$where` queries per session run at once (`LAB_MAX_JS_QUERIES`); extras get HTTP 429.
* The validator's watchdog kills any lab operation that runs for 10 s or more.

## Schema validation

Every business collection has a `$jsonSchema` validator with `validationLevel: "strict"` and
`validationAction: "error"` (`services/validator/nexamart2_validator/schemas.py`). The probe shows that an insert
with an object where a string is required fails (`Document failed validation`). It also shows that an aggregation
`$out` into a validated collection fails (`DocumentValidationFailure`). Validation is the database-level backstop:
it does not stop a read from being widened, but it stops malformed writes from any code path.

## Accounts and privileges

| Account | Roles | Probe evidence |
|---|---|---|
| `lab_<lab>` (one per lab database) | `readWrite` on its own database | `reads_other_db`: **Unauthorized**; `$out`/`$merge` into another database: **Unauthorized**; `$unionWith` with a `db` field: unknown field; `$lookup` from another database: not supported |
| `lab_agg03_analytics` (secure build, AGG-03) | custom role: `find` on `orders`, `order_items`, `products` | `$unionWith` into `users`: **Unauthorized**; `$where` find on `users`: **Unauthorized** |
| `shop_live` | `readWrite` on `nm2_live` | |
| `nm2_provisioner` (validator only) | `userAdminAnyDatabase`, `readWriteAnyDatabase`, `dbAdminAnyDatabase`, `clusterMonitor`, kill operations | |

So even a fully injected pipeline in one lab can read and write only that lab's database. Ground truth (targets
and secrets) lives in `nm2_training`, which no lab account can read.

## Extended JSON

The driver's `BSON.EJSON.parse` turns type wrappers into BSON values: `{"$oid": …}` into an `ObjectId`,
`{"$date": …}` into a `Date`, and `{"$regularExpression": {"pattern": ".*", "options": ""}}` into a `BSONRegExp`.
A sanitizer that deletes `$`-prefixed keys from plain objects never sees the wrapper, because parsing has already
replaced it with a value that is not a plain object (MDB-01; proven in `services/shop/test/parsing.test.js`).
Plain `JSON.parse` plus a schema that requires strings closes this path.
