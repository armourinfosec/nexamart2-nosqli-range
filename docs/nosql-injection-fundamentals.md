# NoSQL injection fundamentals

NoSQL injection (CWE-943, *Improper Neutralization of Special Elements in Data Query Logic*) happens when input
changes the **structure** of a database query instead of being treated as a value. The idea is the same as SQL
injection (CWE-89), but the query languages are different, and so are the ways input gets into them. This page
explains the families of NoSQL injection that NexaMart2 contains and how each one is built, detected and fixed.
None of the 22 labs involves SQL, so none of them uses CWE-89.

## How NoSQL queries differ from SQL

| | SQL | MongoDB | Redis Query Engine | CouchDB |
|---|---|---|---|---|
| A query is… | a text statement | a **document** (a JSON-like object) | a text query string for `FT.SEARCH` | an HTTP request: a JSON Mango selector, or view keys in the URL |
| Operators look like… | keywords (`AND`, `UNION`) | keys starting with `$` (`$ne`, `$regex`, `$where`) | syntax characters (`@field:{tag}`, `\|`, `-`, `*`) | `$`-keys in a selector; JSON values in query parameters |
| Server-side code | stored procedures | JavaScript in `$where`, `$function`, `$accumulator` (deprecated in 8.0) | Lua scripts (`EVAL`) and Functions | JavaScript view functions (design documents, admin only) |
| Parameterised form | bound parameters | values compared with `$eq`, server-built documents | `PARAMS` (DIALECT 2) | partition-scoped requests, URLs built with an encoder |

The consequence for MongoDB: input does not need quotes or comment characters to change a query. It is enough
for input to arrive as an **object** where the code expects a **string**.

## How input becomes an object

| Source | Parser | What `email[$ne]=x` or the equivalent becomes | Labs |
|---|---|---|---|
| Query string | Express 5 with `app.set('query parser', 'extended')` (the `qs` library) | `{ email: { $ne: 'x' } }` | OPR-01, OPR-03, BOOL-02 |
| Form body | `express.urlencoded({ extended: true })` | `{ code: { $ne: '000000' } }` | OPR-02, AUTH-01, BOOL-01 |
| JSON body | `express.json()` | any JSON type: `{"token": {"$ne": null}}` | AUTH-02, AUTH-03, BLIND-01, API-01, API-02, AGG-01, AGG-03, CDB-01 |
| Extended JSON | `BSON.EJSON.parse` | `{"$regularExpression": …}` becomes a `BSONRegExp` **value** | MDB-01 |

NexaMart2 turns the extended parsers on deliberately: its own catalogue uses nested parameters such as
`price[min]=10` and `filter[tier]=gold`. Express 5's defaults (the `simple` query parser and
`urlencoded({extended: false})`) would leave `email[$ne]` as a plain key named `email[$ne]`. The shop's unit tests
(`services/shop/test/parsing.test.js`) prove both behaviours on Express 5.3.0.

## The families in NexaMart2

### 1. Operator injection (spec 4.1, 4.2)

An operator object reaches a position where the code expected a value. The comparison then means something else:

```js
db.orders.findOne({ orderNumber: "NM2-118042", "billing.email": { $ne: "x" } })   // OPR-01: any email but "x"
db.login_codes.findOneAndUpdate({ email: "admin@nexamart2.example", code: { $ne: "000000" }, … })   // AUTH-01
db.coupons.findOne({ code: { $nin: ["WELCOME10", …] }, active: true, … })   // OPR-02: walk the coupons one by one
```

Authentication bypass is operator injection into the comparison that *is* the authentication: a one-time code
(AUTH-01), a password digest compared by the database (AUTH-02), or a reset token (AUTH-03).

### 2. Query-object injection (4.1, 4.5)

The client controls whole keys, not just values, because a client object is merged into the server's query:

```js
const scope = Object.assign({ region: staff.region }, req.query.filter);   // OPR-03: the client's region wins
const filter = { status: "published", audience: "consumer", ...body.filters };   // API-01: mass assignment
db.orders.find({ customerId: user._id, ...body.filter })   // API-02: the scope key is overwritten
```

APIs that accept "MongoDB-style" filters from the browser (API-02, CDB-01) are this family by design.

### 3. Server-side JavaScript injection (4.3, 4.4, 4.7)

`$where` evaluates a JavaScript expression for every candidate document. When the expression is built from input,
the input becomes code:

```js
{ $where: `this.email.toLowerCase() == '${email}'.toLowerCase()` }   // BOOL-02
```

Closing the string and adding `|| (…)` turns the endpoint into an oracle over any field of any document. MongoDB
8.0 deprecates `$where`, `$function` and `$accumulator` but still runs them. See
[mongodb-query-model.md](mongodb-query-model.md#server-side-javascript-in-mongodb-80).

### 4. Aggregation pipeline injection (4.6)

The client controls part of a pipeline: a `$match` object (AGG-01), a field path such as `"$" + groupBy` (AGG-02),
or whole stages (AGG-03). See [aggregation-pipelines.md](aggregation-pipelines.md).

### 5. Second-order injection (4.7)

The input is stored safely, as a valid string, and becomes part of a query later, in a different feature:

* SEC-01: a saved search's text is pasted into `$where` JavaScript when alerts run.
* SEC-02: a profile preference is pasted into a JSON text template that is parsed into a filter. `JSON.parse`
  keeps the **last** duplicate key, so a stored value can replace `audience`.

Validation at the point of entry cannot prevent this, because the entry point cannot know how a later feature will
use the value. Every sink must treat stored data as data.

### 6. Injection into other query languages (4.8)

| Lab | Engine | Language | What the injection changes |
|---|---|---|---|
| RED-01 | Redis 8.2 Query Engine | `FT.SEARCH` query syntax, DIALECT 2 | Closes a tag list and adds a union: `@category:{home} \| @status:{upcoming}` |
| RED-02 | Redis 8.2 | Lua passed to `EVAL` | Adds statements to an atomically executed script |
| CDB-01 | CouchDB 3.5 | Mango selector | Replaces the tenant key with `{"$gt": null}` (null sorts first in CouchDB collation) |
| CDB-02 | CouchDB 3.5 | view keys over HTTP | Adds duplicate `startkey`/`endkey` parameters; the last one wins |
| MDB-01 | MongoDB 8.0 | BSON types via Extended JSON | Sends a regular-expression value past a key-based sanitizer |

MongoDB operators are never simulated in Redis or CouchDB: each lab uses the engine's own language.
[redis-and-couchdb.md](redis-and-couchdb.md) explains them.

## Oracles: getting data out when results are hidden

| Oracle | How it answers | Labs |
|---|---|---|
| Visible data | The response shows the records the query returned | OPR-01, OPR-03, API-01, API-02, AGG-02, AGG-03, CDB-01, CDB-02, RED-01 |
| Boolean (page text) | "This card has a balance…" versus "We couldn't find…" | BOOL-01 |
| Boolean (JSON) | `{"available": false}` versus `true` | BOOL-02 |
| Status code | HTTP 204 versus 404, empty body | BLIND-01 |
| Timing | `sleep(700)` inside `$where` runs only when the condition is true | BLIND-02 |
| Error | A JavaScript exception makes the query fail, and the visible result changes | BLIND-02 (alternative) |

Extraction is fastest with **bisection**: ask whether the next character is in half of the alphabet (a regex
character class such as `^NM2C-[A-M]`, or `'ABCDEFGH'.indexOf(x.charAt(4)) >= 0` in JavaScript), then halve again.
A 32-symbol alphabet takes 5 requests per character.

## Detection checklist

1. Send a value of the wrong **type**: `param[$ne]=x` in a query string or form, `{"param": {"$ne": null}}` in JSON.
   A different response from the one for a plain wrong value means the type reached the query.
2. Send quotes and `||` into fields that might end up in JavaScript (`x' || 'a'=='a`).
3. Look at what the browser sends. APIs that already accept `$`-keys or database field names are injectable by
   design.
4. Look for features that store text and use it later (saved searches, preferences, report settings).
5. For Redis and CouchDB, use the engine's syntax (`}`, `|`, `@field:`; duplicate URL parameters, `{}` as a key).

## Remediation in one paragraph

Give every input a strict type and shape before it reaches a query, build every query in code from validated
values, set scope keys last with `$eq`, use allowlists for field names and dimensions, never build queries or
JavaScript from strings, and use each engine's parameterised forms. Least-privilege database accounts and schema
validation limit what is left. Filtering or stripping operators is not a fix (MDB-01 shows why).
[remediation.md](remediation.md) has the details, per lab family.
