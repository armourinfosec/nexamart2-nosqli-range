# NoSQL injection fundamentals

NoSQL injection (CWE-943, *Improper Neutralization of Special Elements in Data Query Logic*) happens when input
changes the **structure** of a database query instead of being treated as a value. The idea is the same as SQL
injection (CWE-89), but the query languages are different, and so are the ways input gets into them. This page
explains the families of NoSQL injection that NexaMart2 contains and how each one is built, detected and fixed.
None of the 71 labs involves SQL, so none of them uses CWE-89.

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
| Query string | Express 5 with `app.set('query parser', 'extended')` (the `qs` library) | `{ email: { $ne: 'x' } }` | OPR-01, OPR-03, BOOL-02, REST-04 |
| Form body | `express.urlencoded({ extended: true })` | `{ code: { $ne: '000000' } }` | OPR-02, AUTH-01, BOOL-01, REST-03 |
| JSON body | `express.json()` | any JSON type: `{"token": {"$ne": null}}` | AUTH-02, AUTH-03, BLIND-01, API-01, API-02, AGG-01, AGG-03, CDB-01, REST-01, REST-05, REST-07, REST-09, REST-VH-01, REST-VH-04, REST-INS-01, REST-INS-02, REST-INS-04, the app API step of SOAP-INS-04 |
| JSON text inside another value | `JSON.parse` of a query parameter (REST-02), a base64url pagination cursor (REST-08) or an `X-Api-Key` header that starts with `{` (REST-VH-02) | any JSON type | REST-02, REST-08, REST-VH-02 |
| Extended JSON | `BSON.EJSON.parse` | `{"$regularExpression": …}` becomes a `BSONRegExp` **value** | MDB-01 |
| SOAP XML | `saxes`, then the partner kit's mapper (`toValue`, `toObject` in `src/soap/xml.js`) | `<email op="ne">x</email>` becomes `{ email: { $ne: 'x' } }` | SOAP-01, SOAP-02, SOAP-03, SOAP-05, SOAP-06, SOAP-07, SOAP-08, SOAP-VH-01, SOAP-VH-03, SOAP-VH-04, SOAP-INS-01, SOAP-INS-02, SOAP-INS-04 |
| GraphQL | `graphql-js`; `JSON` and `DeviceToken` are custom scalars declared without parsing rules | a `JSON` variable `{"email": {"$ne": "x"}}` reaches the resolver as that object | GQL-01, GQL-02, GQL-03, GQL-05, GQL-06, GQL-07, GQL-VH-01, GQL-VH-02 (`SafeFilter`, sent as a variable), GQL-INS-01, GQL-INS-02, GQL-INS-03, GQL-INS-04 |

NexaMart2 turns the extended parsers on deliberately: its own catalogue uses nested parameters such as
`price[min]=10` and `filter[tier]=gold`. Express 5's defaults (the `simple` query parser and
`urlencoded({extended: false})`) would leave `email[$ne]` as a plain key named `email[$ne]`. The shop's unit tests
(`services/shop/test/parsing.test.js`) prove both behaviours on Express 5.3.0.

The same endpoint can take more than one of these. REST-03's repair lookup checks a JSON body against its schema,
but also accepts a form body, which it does not check. `JSON.parse` decodes `\u0024` to `$` in keys and values, so
REST-VH-01's edge rules, which read the raw bytes, never see the `$` that reaches the query.

**SOAP.** The partner kit's mapper turns an element into a value: child elements make an object (a repeated name
makes an array, children that are all `<item>` make a list), `xsi:nil="true"` makes `null`, `xsi:type` int, decimal
or boolean types the text, and an `op="x"` attribute wraps the value as `{"$x": value}`. The kit documents `eq`,
`gte`, `lte` and `in`, but any name passes. Elements and attributes are keyed by their local name, so a namespace
prefix does not change the key (SOAP-VH-01). The XML parser refuses any document type declaration; character
references and CDATA sections decode as XML defines them, after any filter that read the raw text (SOAP-04).

**GraphQL.** A custom scalar without parsing rules takes any JSON value: from `variables` as it is (`parseValue`), and
from the query text as the literal's value (`parseLiteral`). Keys in a literal object are GraphQL names, which cannot
start with `$`, so the walkthroughs send operator objects in `variables`; keys without `$`, such as GQL-01's
`{status: "upcoming"}` or GQL-07's `{from: "users", …}`, work in the query text as well. GQL-VH-02's `SafeFilter`
scalar checks a literal in `parseLiteral` but passes a variable through `parseValue` unchecked. Arguments typed
`String` carry text instead, into Redis patterns and `$where` (GQL-04, GQL-08, GQL-VH-03, GQL-VH-04).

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

The API labs reach the same comparisons through their own parsers: `{"$gt": 0}` where the documentation promises an
integer (REST-01), a form body on a JSON endpoint (REST-03), an `op` attribute in SOAP (SOAP-01, SOAP-03, and SOAP-02
on the WS-Security password), and a GraphQL `DeviceToken` scalar that takes any JSON (GQL-05). At the harder levels a
filter stands in front: REST-VH-01 and SOAP-VH-01 get past rules that read the raw request, and SOAP-VH-03 past a
pattern check that runs only on strings.

### 2. Query-object injection (4.1, 4.5)

The client controls whole keys, not just values, because a client object is merged into the server's query:

```js
const scope = Object.assign({ region: staff.region }, req.query.filter);   // OPR-03: the client's region wins
const filter = { status: "published", audience: "consumer", ...body.filters };   // API-01: mass assignment
db.orders.find({ customerId: user._id, ...body.filter })   // API-02: the scope key is overwritten
```

APIs that accept "MongoDB-style" filters from the browser (API-02, CDB-01) are this family by design.

The API labs add the retired v1 catalogue's JSON `filter` (REST-02), `Object.assign(filter, where)` behind a GraphQL
argument the page never sends (GQL-01), and SOAP criteria assigned after the carrier scope (SOAP-01). At the harder
levels the same merge sits behind a scalar that checks only literals (GQL-VH-02, where `{"visibility": "private"}`
replaces the public scope without any operator) or forms one step of a chain (REST-INS-02, SOAP-INS-04, GQL-INS-02,
GQL-INS-04).

### 3. Server-side JavaScript injection (4.3, 4.4, 4.7)

`$where` evaluates a JavaScript expression for every candidate document. When the expression is built from input,
the input becomes code:

```js
{ $where: `this.email.toLowerCase() == '${email}'.toLowerCase()` }   // BOOL-02
```

Closing the string and adding `|| (…)` turns the endpoint into an oracle over any field of any document. SOAP-VH-02
puts a SOAP label code into `this.labelCode == '…'`, and GQL-VH-04 a stored nickname into `this.nickname == '…'`.
Neither answer depends on the match, so the result has to come from a SOAP fault (a thrown error) or a count of
reviews. MongoDB 8.0 deprecates `$where`, `$function` and `$accumulator` but still runs them. See
[mongodb-query-model.md](mongodb-query-model.md#server-side-javascript-in-mongodb-80).

### 4. Aggregation pipeline injection (4.6)

The client controls part of a pipeline: a `$match` object (AGG-01), a field path such as `"$" + groupBy` (AGG-02),
or whole stages (AGG-03). The API labs add `$project` expressions from a `fields[name]=…` object (REST-04), SOAP
report stages whose unknown types pass through (SOAP-06) and GraphQL options spread into a `$lookup` (GQL-07); three
Insane chains end in a pipeline step (REST-INS-01, SOAP-INS-02, GQL-INS-01). See
[aggregation-pipelines.md](aggregation-pipelines.md).

### 5. Second-order injection (4.7)

The input is stored (as a valid string in SEC-01, SEC-02 and GQL-VH-04, as an object that the write's checks let
through in the others) and becomes part of a query later, in a different feature:

* SEC-01: a saved search's text is pasted into `$where` JavaScript when alerts run.
* SEC-02: a profile preference is pasted into a JSON text template that is parsed into a filter. `JSON.parse`
  keeps the **last** duplicate key, so a stored value can replace `audience`.
* REST-05: a billing company sent as an object, through a PATCH that only a method override reaches, is stored and
  later becomes the invoices filter value.
* SOAP-05: a routing rule's match, `op` attributes included, is stored and later spread over the pick list's
  key-account guard.
* GQL-06: a saved statements view's JSON filter is stored and later spread into a CouchDB Mango selector.
* GQL-VH-04: a nickname is stored as text and later pasted into `$where`.
* REST-INS-04, SOAP-INS-01, GQL-INS-03: a stored delivery zone, notification rule or dashboard widget range is used
  later by a page (the Delivery options page, the partner portal, the Seller Hub dashboard).

MongoDB 5.0 and later store field names that start with `$` inside an embedded document, so a stored operator object
comes back as one ([mongodb-query-model.md](mongodb-query-model.md#comparison-semantics-that-matter-for-the-labs)).

Validation at the point of entry cannot prevent this, because the entry point cannot know how a later feature will
use the value. Every sink must treat stored data as data. The secure builds do both: they store only values of the
documented type and shape, and the later query uses them only as values, never as query structure or code.

### 6. Injection into other query languages (4.8)

| Lab | Engine | Language | What the injection changes |
|---|---|---|---|
| RED-01 | Redis 8.2 Query Engine | `FT.SEARCH` query syntax, DIALECT 2 | Closes a tag list and adds a union: `@category:{home} \| @status:{upcoming}` |
| RED-02 | Redis 8.2 | Lua passed to `EVAL` | Adds statements to an atomically executed script |
| CDB-01 | CouchDB 3.5 | Mango selector | Replaces the tenant key with `{"$gt": null}` (null sorts first in CouchDB collation) |
| CDB-02 | CouchDB 3.5 | view keys over HTTP | Adds duplicate `startkey`/`endkey` parameters; the last one wins |
| MDB-01 | MongoDB 8.0 | BSON types via Extended JSON | Sends a regular-expression value past a key-based sanitizer |

The API labs on Redis and CouchDB:

| Lab | Engine | Language | What the injection changes |
|---|---|---|---|
| REST-06 | Redis 8.2 | `SCAN MATCH` glob | A wildcard in the path segment matches an invitation-only waitlist's keys |
| SOAP-04 | Redis 8.2 Query Engine | `FT.SEARCH` tag clause, DIALECT 2 | Character references and CDATA decode to `}` and `\|` after a filter on the raw XML, and add a union |
| GQL-04 | Redis 8.2 Query Engine | `FT.SEARCH` numeric range, DIALECT 2 | `priceRange` text closes the range and adds a union with trade products |
| GQL-08 | Redis 8.2 | `SCAN MATCH` glob | `K*` asks whether the code starts with K |
| REST-VH-03 | Redis 8.2 Query Engine | `FT.SEARCH`, DIALECT 2 | NFKC normalisation turns full-width `｜ ＠ ： ｛ ｝` into syntax after the filter has run |
| REST-INS-03 | Redis 8.2 | `SCAN MATCH` glob | `*` lists every store's lockers; with `*` removed, `?` and `[..]` still ask about one character of a code |
| SOAP-INS-03 | Redis 8.2 | `SCAN MATCH` glob | The same through SOAP: `*` lists every label queue, `[..]` classes read a checksum |
| GQL-VH-03 | Redis 8.2 | `SCAN MATCH` glob | `*` and `?` are removed, but `[..]` classes keep their meaning |
| REST-08 | CouchDB 3.5 | Mango selector in a pagination cursor | The cursor carries the whole selector, and the API trusts it when it comes back |
| SOAP-08 | CouchDB 3.5 | Mango selector | `xsi:nil` with `op="gt"` makes `{"$gt": null}` for the seller id |
| GQL-02 | CouchDB 3.5 | Mango selector | A JSON variable replaces `status: "live"` with `{"$ne": "live"}` |
| GQL-06 | CouchDB 3.5 | Mango selector, stored | A saved filter replaces the seller id with `{"$gt": null}` when the view is read |
| REST-VH-04 | CouchDB 3.5 | Mango comparisons | `$gte` on a secret field, compared with ICU collation, answers one bit per question |
| SOAP-VH-04 | CouchDB 3.5 | Mango selector | `$beginsWith` (CouchDB 3.4 and later) is missing from the operator denylist |
| SOAP-INS-04 | CouchDB 3.5 | Mango selector | `op="ne"` on `seller_id` in SOAP, then a JSON filter after `kind` and `seller_id` in the app API |
| GQL-INS-03 | CouchDB 3.5 | view keys over HTTP | A stored `{}` as `endkey` sorts after every `[seller, period]` key |

MongoDB operators are never simulated in Redis or CouchDB: each lab uses the engine's own language.
[redis-and-couchdb.md](redis-and-couchdb.md) explains them.

## The eight categories and the 71 labs

Every lab belongs to one of eight categories. The 22 core labs carry it as their `category`; the 25 API labs and
the 24 Very Hard and Insane labs have the `category` of their API (`rest-api`, `soap-api` or `graphql-api`) and
carry it as their `technique`. An Insane lab also lists `chain_techniques`, its own technique among them; the last
column names the Insane labs whose chain uses a category that is not their own technique.

| Category (`technique`) | Explained above | Core labs | API labs | Very Hard and Insane | Also a step in |
|---|---|---|---|---|---|
| Operator injection (`operator`) | family 1 | OPR-01, OPR-02, OPR-03 | REST-01, REST-03, SOAP-01, SOAP-03, GQL-02 | REST-VH-01, SOAP-VH-01, SOAP-INS-04 | GQL-INS-02 |
| Authentication bypass (`auth`) | family 1 | AUTH-01, AUTH-02, AUTH-03 | SOAP-02, GQL-05 | SOAP-VH-03, GQL-INS-01 | REST-INS-02, SOAP-INS-02 |
| Boolean-based (`boolean`) | oracles; family 3 for BOOL-02 | BOOL-01, BOOL-02 | REST-07, GQL-03 | REST-VH-02, GQL-VH-01 | REST-INS-03, SOAP-INS-01 |
| Blind (`blind`) | oracles; family 3 for BLIND-02 | BLIND-01, BLIND-02 | REST-09, SOAP-07, GQL-08 | REST-VH-04, SOAP-VH-02, GQL-INS-02 | REST-INS-01, REST-INS-04, SOAP-INS-03, GQL-INS-04 |
| JSON APIs (`json-api`) | family 2 | API-01, API-02 | REST-02, GQL-01 | GQL-VH-02, REST-INS-02, GQL-INS-04 | SOAP-INS-04 |
| Aggregation (`aggregation`) | family 4 | AGG-01, AGG-02, AGG-03 | REST-04, SOAP-06, GQL-07 | REST-INS-01, SOAP-INS-02 | GQL-INS-01 |
| Second-order (`second-order`) | family 5 | SEC-01, SEC-02 | REST-05, SOAP-05, GQL-06 | GQL-VH-04, REST-INS-04, SOAP-INS-01, GQL-INS-03 | |
| Database-specific (`engine`) | family 6 | MDB-01, RED-01, RED-02, CDB-01, CDB-02 | REST-06, REST-08, SOAP-04, SOAP-08, GQL-04 | REST-VH-03, SOAP-VH-04, GQL-VH-03, REST-INS-03, SOAP-INS-03 | GQL-INS-03 |

A category names a lab's main lesson; the injection underneath can belong to another family. GQL-02 is operator
injection into a CouchDB Mango selector, SOAP-07 reads a PIN through failing `$expr` expressions, and REST-VH-04
extracts a code through CouchDB comparisons.

## Oracles: getting data out when results are hidden

| Oracle | How it answers | Labs |
|---|---|---|
| Visible data | The response shows the records the query returned | OPR-01, OPR-03, API-01, API-02, AGG-02, AGG-03, CDB-01, CDB-02, RED-01, and the API labs that return records (for example REST-02, SOAP-06, GQL-07) |
| Boolean (page text) | "This card has a balance…" versus "We couldn't find…" | BOOL-01; at the end of a chain SOAP-INS-01 (the partner portal's yes or no) and REST-INS-04 (same-day or standard delivery) |
| Boolean (JSON or XML) | `{"available": false}` versus `true`; in the APIs `valid`, `trusted`, `exists`, `<available>` or a GraphQL `Boolean` | BOOL-02, REST-07, GQL-03, GQL-08, REST-VH-04, SOAP-VH-04, GQL-VH-01, GQL-VH-03, REST-INS-01, REST-INS-03, GQL-INS-02, GQL-INS-04 |
| Status code | HTTP 204 versus 404, empty body | BLIND-01, REST-09; 204 versus 401 in REST-VH-02 |
| Timing | `sleep(700)` inside `$where` runs only when the condition is true | BLIND-02 |
| Error | A JavaScript exception makes the query fail, and the visible result changes | BLIND-02 (alternative); a SOAP fault in SOAP-07 (a failing `$expr`), SOAP-VH-02 (a throwing `$where`) and SOAP-INS-03 (no matching key) |
| Count | A total over the records the query matched | GQL-VH-04 (the number of reviews) |

Extraction is fastest with **bisection**: ask whether the next character is in half of the alphabet (a regex
character class such as `^NM2C-[A-M]`, or `'ABCDEFGH'.indexOf(x.charAt(4)) >= 0` in JavaScript), then halve again.
A 32-symbol alphabet takes 5 requests per character. Redis glob patterns have classes too (`[..]`, such as `[A-M]`,
in REST-INS-03, SOAP-INS-03 and GQL-VH-03), and CouchDB comparisons do the same job with `$gte` (REST-VH-04).

Several API labs answer many questions in one HTTP request: GraphQL aliases (GQL-03, GQL-VH-01, GQL-INS-02),
batches of GraphQL operations (GQL-08, GQL-INS-04) and the REST batch endpoint (REST-07). An allowance that counts
HTTP requests instead of checks (GQL-03, GQL-08), or a counter that does not visit named fragments (GQL-VH-01), then
lets one request settle a whole character.

## What the Very Hard and Insane levels add

The injections at these levels are the families above. A **Very Hard** lab combines at least two of: layered
defences (a filter plus normalisation plus a length or character-set limit, or a rule set in front of the API), a
weak one-bit oracle that needs a script, an engine or parser quirk to fingerprint first, and an unusual way in (a
header, a stored value, an undocumented method). In the twelve Very Hard labs these are:

* **A check on a different form of the input than the query receives.** Edge rules on the raw bytes before
  `express.json()` decodes `\u0024` (REST-VH-01); a filter on the raw XML before the mapper reads local names
  (SOAP-VH-01); a filter that strips Redis syntax before NFKC normalisation (REST-VH-03); a scalar that checks
  literals but not variables (GQL-VH-02); a pattern check that runs only on strings (SOAP-VH-03).
* **Denylists and limits with a gap.** `$beginsWith` is not on SOAP-VH-04's operator list; REST-VH-04 refuses `$`-keys at the
  top, `$regex` and `$beginsWith`, but not comparisons; GQL-VH-03 removes `*` and `?` but not `[..]` classes;
  GQL-VH-01 counts checks only in the operation's own selections, not in named fragments.
* **One-bit oracles that need a script.** 204 or 401 (REST-VH-02), `exists` (REST-VH-04), `<available>`
  (SOAP-VH-04), a SOAP fault or not (SOAP-VH-02), `true` or `false` (GQL-VH-01, GQL-VH-03), a count of reviews
  (GQL-VH-04).
* **Unusual ways in.** The SDK 1.x credentials object in `X-Api-Key` (REST-VH-02), a `ConsoleSession` SOAP header
  documented only in the WSDL's schema (SOAP-VH-03), a nickname stored now and used later (GQL-VH-04), the store
  tablets' endpoint with introspection off but field suggestions on (GQL-VH-03).

An **Insane** lab is a chain of at least three steps using two or more techniques: the lab's own API carries the key
step, a page or another API carries another, finding the way in is part of it, and only the last step reveals the
secret.

| Lab | `chain_techniques` | Chain |
|---|---|---|
| REST-INS-01 | blind, aggregation | `robots.txt` → a `$regex` device token check answers `trusted` → the GraphQL device sign-in → the payroll page → `compareWith` as the `$unionWith` stage |
| REST-INS-02 | auth, json-api | footer link → `$ne` on the partner code and passcode opens onboarding → the integration kit page → the sandbox search's filter replaces `environment` |
| REST-INS-03 | engine, boolean | the Pickup lockers page → `*` in a `SCAN MATCH` store segment → `[..]` classes in the code check → opening the locker on the page |
| REST-INS-04 | second-order, blind | `OPTIONS` shows PATCH → a zone object stored through the method override → the Delivery options page answers per question → the depot's collection API |
| SOAP-INS-01 | second-order, boolean | the WSDL's SOAP 1.2 binding → `SetNotificationRule` stores a match with operators → the partner portal answers yes or no → `ApproveRefund` |
| SOAP-INS-02 | auth, aggregation | the WSDL's `?wsdl=ops` import → `op="ne"` on the PIN issues a ticket → the returns console page → a `<from>` child replaces the checked `from` of a `$lookup` |
| SOAP-INS-03 | engine, blind | `ListLabelQueues` with `*` → `PeekLabel`'s checksum by `[..]` classes, a fault on a miss → the reprint page |
| SOAP-INS-04 | operator, json-api | Seller Hub's Integrations page → `seller_id op="ne"` in `PullListings` → the app API's events search filter replaces `kind` and `seller_id` |
| GQL-INS-01 | auth, aggregation | introspection with `includeDeprecated` → `staffSignIn` with an operator digest → the merchandising page → `campaignReport` stages with a `$lookup` |
| GQL-INS-02 | operator, blind | the gift registry page → `registries(where:)` replaces `visibility` → `registryUnlock` with `$regex` in aliases → the registry page |
| GQL-INS-03 | second-order, engine | introspection shows `saveDashboardWidget` → a non-string `range.to` is stored → the dashboard uses it as the view's `endkey` |
| GQL-INS-04 | json-api, blind | `tradeQuote`'s `account.match` replaces `userId` → the app API asks for an access code → `priceSheetCodeCheck` with `$regex` in batches → the app API |

At both levels the lab page does not name the vulnerable input, and every walkthrough ends with a complete solution
script (Python 3 with `requests`) that the regression test runs as it is, in both builds.

## Detection checklist

1. Send a value of the wrong **type**: `param[$ne]=x` in a query string or form, `{"param": {"$ne": null}}` in JSON.
   A different response from the one for a plain wrong value means the type reached the query.
2. Send quotes and `||` into fields that might end up in JavaScript (`x' || 'a'=='a`).
3. Look at what the browser sends. APIs that already accept `$`-keys or database field names are injectable by
   design.
4. Look for features that store text and use it later (saved searches, preferences, report settings).
5. For Redis and CouchDB, use the engine's syntax (`}`, `|`, `@field:`; duplicate URL parameters, `{}` as a key).
6. In SOAP, try the partner kit's own encodings: an `op` attribute, `xsi:nil`, `xsi:type`, child elements where text
   was expected, and a namespace prefix on a name a filter looks for.
7. In GraphQL, read the schema (introspection, `includeDeprecated: true`, or field suggestions where introspection
   is off) for arguments typed `JSON` that the page never sends, and send objects as `variables`.
8. Look for a second way to say the same thing: a form body on a JSON endpoint, a retired API version or SOAP
   action, a method override, or an encoding that is decoded after a filter has looked (JSON `\u` escapes, XML
   character references, full-width characters).

## Remediation in one paragraph

Give every input a strict type and shape before it reaches a query, build every query in code from validated
values, set scope keys last with `$eq`, use allowlists for field names and dimensions, never build queries or
JavaScript from strings, and use each engine's parameterised forms. Least-privilege database accounts and schema
validation limit what is left. Filtering or stripping operators is not a fix (MDB-01 shows why, and so do the
filters of REST-VH-01, REST-VH-03, SOAP-VH-01, SOAP-VH-04 and GQL-VH-03). Check the value the query will use, after
every decoding step and in every form the endpoint accepts (JSON and form bodies, attributes and child elements,
GraphQL literals and variables), and compare secrets in the application, in constant time, instead of asking the
database whether a guess matches. [remediation.md](remediation.md) has the details, per lab family.
