# Redis and CouchDB: their own query languages

MongoDB is the main engine, but NoSQL is not one language. Twenty of the 71 labs use Redis and CouchDB with their
real semantics:

| Engine | Labs |
|---|---|
| Redis (10) | RED-01, RED-02, REST-06, SOAP-04, GQL-04, GQL-08, REST-VH-03, REST-INS-03, SOAP-INS-03, GQL-VH-03 |
| CouchDB (10) | CDB-01, CDB-02, REST-08, SOAP-08, GQL-02, GQL-06, REST-VH-04, SOAP-VH-04, SOAP-INS-04, GQL-INS-03 |

**None of them simulates MongoDB operators**, because these engines do not understand them. This page
explains what each engine's queries look like, what the injection changes, and what the M1 probe measured on the
pinned versions (`tools/probes/run_redis.sh`, `run_couch.sh`; output in `tools/probes/out/`). The probe measured
what RED-01, RED-02, CDB-01 and CDB-02 rely on. The behaviours the later labs rely on are exercised by each lab's
regression test (`tests/e2e/test_labs.py::test_exploit`), which runs the exploit (for the Very Hard and Insane labs,
the walkthrough's own solution script) against the running engines in both builds.

## Redis 8.2.11

The range uses the official `redis:8.2.11-alpine` image. Its entrypoint loads every bundled module, including
the **Redis Query Engine** (`redisearch.so`, module version 80213 in the probe), JSON, Bloom and TimeSeries.
Redis 8 is licensed under RSALv2, SSPLv1 and AGPLv3. This repository references the image and does not
redistribute Redis.

### The Query Engine (RED-01)

`FT.SEARCH` takes a query **string** with its own syntax:

| Syntax | Meaning |
|---|---|
| `lamp*` | prefix match on TEXT fields |
| `@name:(lamp)` | match in one field |
| `@status:{published}` | TAG match (exact token) |
| `@price:[10 50]` | NUMERIC range |
| `a b` | intersection (AND) |
| `a \| b` | union (OR) |
| `-a` | negation |
| `$param` | a parameter from `PARAMS` (DIALECT 2 and later) |

NexaMart2's instant search builds the query by concatenation in the shipped build:

```text
@status:{published} @audience:{consumer} @category:{<category>} <q>*
```

With `category = home} | @status:{upcoming`, the query becomes
`@status:{published} @audience:{consumer} @category:{home} | @status:{upcoming} la*`. What the engine does with it
depends on the **dialect**:

| Probe | Dialect | Result |
|---|---|---|
| `d1_inject_union_after_tag` | 1 (the server default) | `Syntax error at offset 60 near status` |
| `d2_inject_union_after_tag` | 2 | 2 results: the published home lamp **and** the upcoming product |
| `d2_inject_union_no_term` | 2 | 3 results: every upcoming product joins the published one |

In DIALECT 2 intersection binds tighter than union, so the query is
`(published consumer home) | (upcoming la*)`. NexaMart2's search uses DIALECT 2, as new applications should.

**Fix:** pass values as parameters. `@category:{$cat}` with `PARAMS 2 cat home` matched normally, and the injected
string sent as a parameter matched nothing (`params_tag_injection_literal`: 0 results; same for prefixes with
`@name:$term*`). The patched build also checks the category against the list of known slugs, and its Redis user
`shop_search` can read and search but gets `NOPERM` for writes.

### The same union in the API labs (SOAP-04, GQL-04, REST-VH-03)

Three API labs search the same shared index `nm2:idx:catalog` with DIALECT 2. Each places request text in the query
string after `@status:{published} @audience:{consumer}`, and each payload adds `| @status:{upcoming}` or
`| @audience:{trade}` (after closing the tag or range it lands in), which DIALECT 2 reads as a union with the whole
query:

| Lab | Where the value goes (shipped build) | What the shipped build checks, and how the syntax gets through |
|---|---|---|
| SOAP-04 | `@brand:{<brand>}` | A filter refuses `{ } \| @` in the raw XML text, but the XML parser decodes character references (`&#x7D;`) and CDATA afterwards, so `Optiq} \| @status:{upcoming` reaches the query |
| GQL-04 | `@price:[<priceRange>]` | The search words travel as `PARAMS`, but `priceRange` is placed as text: `0 +inf] \| @audience:{trade} @price:[0 +inf` |
| REST-VH-03 | the words, after the two tag clauses | A filter replaces the query syntax characters with spaces, then the text is NFKC-normalised for full-width keyboards: U+FF5C, U+FF20, U+FF1A, U+FF5B and U+FF5D become `\| @ : { }` after the filter ran (48 characters at most) |

**Fix:** every value is a parameter. SOAP-04 sends `@brand:{$brand}` with `PARAMS 2 brand …`; GQL-04 requires
`priceRange` to be two whole numbers and sends `@price:[$pmin $pmax]`; REST-VH-03 normalises first, keeps only
letters and digits, and sends each word as `$t0`, `$t1`, … inside `@name:(…)`.

### Lua scripts and Functions (RED-02)

`EVAL <script> <numkeys> <keys…> <args…>` runs Lua atomically on the server with the caller's ACL permissions.
`redis.call()` inside the script can run any command the user may run, on any key the user's patterns allow.

The shipped build builds the reservation script with the quantity interpolated into the source:

```lua
local qty = <qty from the form>
local stockKey = 'nm2:red02:drop:aurora-x2-launch:stock:AX2-LTD'
...
if stock < qty then return {0, stock} end
```

The first chunk the plan proposed did **not** compile, because the quantity appeared in four places
(`lua_injected`: `user_script:4: ')' expected near 'then'`). The shipped script reads it once, so a payload can
finish the first statement and add its own. Lua allows `do return … end` in the middle of a block:

```text
qty = 1 do return {1, table.concat(redis.call('SCAN', '0', 'MATCH', 'nm2:red02:*', 'COUNT', '1000')[2], ' ')} end
qty = 1 redis.call('HSET', 'nm2:red02:drop:aurora-x2-launch:reservations:AX2-LTD', '<customer ref>', '1') do return {1, 0} end
```

The page shows the script's second return value ("Reserved! … left."), which is how the first payload lists the
key names.

**Fix:** a Redis Function loaded once by the validator, with keys and values passed separately:

```text
FCALL reserve 2 <stockKey> <reservationsKey> <customerRef> <qty>
```

The function reads `tonumber(ARGV[2])` and refuses anything but 1 or 2. In the probe, the injected quantity
passed to the function returned `{-2, 0}`, and the sold-out SKU returned `{0, 0}`. The patched build's ACL user may
call `FCALL` but gets `NOPERM` for `EVAL`. ACL key patterns also apply inside scripts: a script run by one lab's
user cannot touch another lab's namespace (`No permissions to access a key`).

### Key name patterns: SCAN MATCH (REST-06, GQL-08, REST-INS-03, SOAP-INS-03, GQL-VH-03)

`SCAN <cursor> MATCH <pattern> COUNT <n>` walks the key space and returns the names that match a glob-style
pattern. The pattern is not a regular expression, and it must match the whole name:

| Syntax | Matches |
|---|---|
| `*` | any run of characters, colons included (`labelq:*` matches `labelq:KAD-PRIORITY:01`) |
| `?` | exactly one character |
| `[abc]` | one character of the class |
| `[A-M]` | one character in the range, in byte order: `[2-H]` takes the digits 2 to 9, `:;<=>?@` and A to H |
| `\` | makes the next character literal (`\*`, `\?`, `\[`) |

Each lab places request text in a pattern that starts with its own namespace `nm2:<lab>:`. ACL key patterns do not
limit which key names SCAN reports, so that literal prefix is what keeps the scan inside the lab's keys. A pattern
with no trailing `*` must account for every character of the name, so the code checks below fill each remaining
position with `?` (in GQL-VH-03, which removes `?`, with a class).

| Lab | Pattern in the shipped build | What the shipped build removes or checks | Question the pattern asks |
|---|---|---|---|
| REST-06 | `nm2:rest06:wl:<sku>:*` | The invitation-only check compares the exact string `UPC-LAP` before the scan | `UPC-LA*` or `UPC-LA?` is not `UPC-LAP`, but matches its waitlist |
| GQL-08 | `nm2:gql08:ea:<code>` | Nothing; aliases are refused, but the allowance counts HTTP requests and a batch of 32 operations is one | `K*`: does the invitation code start with K? |
| REST-INS-03 | `nm2:restins03:locker:<store>:*`, then `nm2:restins03:lockerpin:<store>:<locker>:<code>` | `*` is removed from the code only | `*` as the store lists every store's lockers, the staff store S-90 among them; `[A-M]?????`: is the open code's first character between A and M? |
| SOAP-INS-03 | `nm2:soapins03:labelq:<pattern>`, then `nm2:soapins03:labelck:<queue>:<position>:<checksum>` | `*` is removed from the checksum only; a miss is a SOAP fault | `*` lists every queue, `KAD-PRIORITY` among them; `[A-M]???????` asks about the reprint code's first character |
| GQL-VH-03 | `nm2:gqlvh03:restock:<store>:<code>` | `*` and `?` are removed and the code is upper-cased | Six classes, for example `[2-H][2-Z][2-Z][2-Z][2-Z][2-Z]`; `[2-Z]` stands in for `?` |

The codes use 32 characters (A to Z without I and O, and 2 to 9). The REST-INS-03, SOAP-INS-03 and GQL-VH-03
solution scripts halve the remaining candidates with one class per request, five requests per character; GQL-08's
asks about all 32 at once, one operation each in one batch.

**Fix:** the patched build checks each value against its documented shape before it becomes part of a key name (a
SKU, a store `S-01` to `S-05`, a two-digit locker, the caller's own queue, a code of six or eight letters and
digits) and reads keys by their exact names: `HGETALL` by position for REST-06, `EXISTS` for the codes. The only
patterns left list a public store's lockers (`locker:<store>:*`, the store checked first) and the caller's own label
queue (`labelq:<carrier code>:*`).

### Bounds

`busy-reply-threshold 1000` makes Redis answer `BUSY` to other clients after one second of script time. The
validator's watchdog then sends `SCRIPT KILL`, or `SHUTDOWN NOSAVE` if the script has already written. In that case
the container restarts with no data, and the validator rebuilds every namespace. The rebuilt namespaces get new
codes: GQL-08's invitation, REST-INS-03's locker codes, SOAP-INS-03's reprint codes and GQL-VH-03's override codes.

## CouchDB 3.5.3

CouchDB's query interface **is** HTTP: JSON documents, JSON selectors, and JSON values in URL query parameters.
The range runs `couchdb:3.5.3` in single-node mode with `require_valid_user = true`. Fauxton is removed from the
image; the stock image served it at `/_utils` (HTTP 200 in the probe).

### Mango selectors (CDB-01)

`POST /{db}/_find` takes a selector. Mango has its own operators (`$eq`, `$ne`, `$gt`, `$in`, `$regex`,
`$beginsWith`, `$elemMatch`, `$allMatch`, `$keyMapMatch`, `$exists`, `$type`, …). They look like MongoDB's, but
they follow **CouchDB collation**:

```text
null < false < true < numbers < strings < arrays < objects
```

So `{"seller_id": {"$gt": null}}` matches every seller. The shipped Seller Hub merges the browser's selector over
the tenant key and lets the browser choose `fields`. The probe's `mango_override` returned every seller's payouts.
Mango also returns at most 25 documents unless a `limit` is given (`[mango] default_limit = 25`).

**Fix:** partitioned databases. `POST /{db}/_partition/S-1043/_find` cannot leave the partition, whatever the
selector says (`mango_partition_scope` returned only `S-1043` documents). The patched build validates the selector
shape with a schema and fixes `fields`.

### Mango in the API labs (REST-08, SOAP-08, GQL-02, GQL-06, REST-VH-04, SOAP-VH-04, SOAP-INS-04)

Each of these shipped builds sets request data into the selector after the server's own keys (a JavaScript spread or
assignment), so a key the request sends replaces the server's key of the same name: the last value wins. REST-08
goes further and takes the whole selector from the request. Mango then ANDs the selector's fields.

| Lab | How request data reaches the selector (shipped build) | Mango behaviour used |
|---|---|---|
| REST-08 | The "next page" cursor is base64url JSON holding the whole selector and CouchDB's `bookmark`; the server runs the selector it decodes | An edited `seller_id`, with the bookmark removed, selects another seller's payouts |
| SOAP-08 | The partner kit's mapper turns `op="gt"` into `$gt` and `xsi:nil="true"` into `null`, and the criteria are set after the seller scope; only a `sellerId` that is text must be the caller's own | `{"seller_id": {"$gt": null}}`: null sorts first |
| GQL-02 | The JSON `filter` variable is spread after `status: "live"`; only a `status` that is text must be `live` | `{"status": {"$ne": "live"}}` |
| GQL-06 | A saved view's filter, stored as sent, is spread after the seller id when the view is read | `{"seller_id": {"$gt": null}}` |
| REST-VH-04 | `match` (one to four keys, none starting with `$`) is spread before `type: "listing"`; `"$regex"` and `"$beginsWith"` anywhere in it are refused; the answer is `exists` true or false | Ordered comparison: `{"sku": "NWP-CON-01", "transfer_code": {"$gte": "M"}}` |
| SOAP-VH-04 | The mapped `<listing>` element is spread before `type: "listing"`; a denylist refuses 18 operator names (`regex`, `ne`, `gt`, `in`, `exists` …) and values over 32 characters; the answer is `available` true or false | `$beginsWith`, added in CouchDB 3.4, is not on the list: `<release_code op="beginsWith">K7</release_code>` |
| SOAP-INS-04 | PullListings spreads the mapped criteria after `seller_id`; the deliveries search spreads its JSON `filter` after `kind` and `seller_id` | `<seller_id op="ne">S-1043</seller_id>` lists other sellers' listings with their integration ids; `{"seller_id": "S-1187", "kind": "signing_key"}` replaces the scope |

**String order (REST-VH-04).** Mango compares strings with ICU collation. For upper-case letters and digits that is
digits first, then A to Z, and a shorter prefix sorts before every string that starts with it. The solution script
finds the 12-character transfer code by binary search on `{"$gte": <prefix> + <character>}`, one bit per request.

**Prefixes (SOAP-VH-04).** `$beginsWith` matches a string prefix. The script first finds the consignment listing's
SKU (`<status>consignment</status>` and a prefix on `sku`), then, with that `sku` in the same selector, its
10-character release code, one character at a time.

**Bookmarks (REST-08).** A `_find` response carries a `bookmark` that marks where the page ended for that one query.
The shipped cursor carries it next to the selector, so the client can edit both: the solution changes `seller_id`
and drops the bookmark. The patched build's cursor is opaque and signed (an HMAC of `<seller id>|<bookmark>`): the
selector is built on the server, the query runs in the seller's partition, and an edited cursor is refused.

### Views over HTTP (CDB-02)

A view is queried with JSON keys in the URL:

```text
GET /{db}/_design/settlements/_view/by_seller_period?startkey=["S-1043","2026-01"]&endkey=["S-1043","2026-06"]
```

The shipped build builds that URL as a string without encoding. A period containing `"]&startkey=["` closes the
JSON array and starts a **second** `startkey` parameter. The probe settled how CouchDB treats duplicates:

| Probe | Request | Result |
|---|---|---|
| `benign_range` | one `startkey`, one `endkey` | S-1043's statements only |
| `dup_startkey_last_wins` | `…startkey=["S-1043","2026-01"]&startkey=[""]…` | the **last** `startkey` wins: S-1001's statements appear too |
| `dup_both_injected` | plus `&endkey=[{},""]` | every seller's statements (objects sort after strings) |
| `raw_quotes_url` | the same with raw, unencoded quotes | the same result |
| `partition_view_extra_param` | extra parameters on a **partitioned** view | still only S-1043 |

**Fix:** build the URL with an encoder (`URLSearchParams` turns `&` into `%26`), validate `from` and `to` as
`YYYY-MM`, and query the partitioned view `/_partition/{seller}/_design/statements/_view/by_period`.

### Object and array keys (GQL-INS-03)

View keys collate like Mango values (null < false < true < numbers < strings < arrays < objects), and array keys
are compared element by element. CDB-02's `endkey=[{},""]` relies on that: its first element, an object, sorts after
every seller id.

GQL-INS-03's Seller Hub dashboard reads the global view `_design/dashboard/_view/payouts_by_seller_period`, whose
keys are `[seller_id, period]`. A stored widget reads it from `startkey=[<seller>, <from>]` to an end key taken from
the widget's `range.to`. The URL is built with `URLSearchParams`, so there are no duplicate parameters here; the flaw
is the type of the stored value, because the save check tests `range.to` only when it is a string:

| Build and stored `to` | `endkey` | Rows returned |
|---|---|---|
| shipped, a month | `[<seller>, <to>]` | the seller's months from `from` to `to` |
| shipped, `{}` (a value that is not a string is used as it is) | `{}` | an object sorts after every array, so the range runs to the end of the view: every seller whose id sorts after the caller's (S-1086 and S-1187 after S-1043) |
| patched | `[<seller>, <to>]`, both ends checked as months of 2026 | the seller's own rows; any other seller's row is dropped as well |

### Partitioned and global queries

A partitioned database still answers global requests, and which kind a request is decides what it can read:

| Request | Reads | Used by |
|---|---|---|
| `POST /{db}/_find` | every partition | the shipped builds of CDB-01, REST-08, SOAP-08 and GQL-06; both builds of GQL-02, REST-VH-04 (the existence check and the transfer), SOAP-VH-04 (the check and the release) and SOAP-INS-04's PullListings |
| `POST /{db}/_partition/{seller}/_find` | one seller's partition | the patched builds of CDB-01, REST-08, SOAP-08 and GQL-06; REST-VH-04's own-listings route; SOAP-INS-04's deliveries search and the Seller Hub integrations page |
| a view of a design document with `options.partitioned: false` | every partition | `_design/settlements` (CDB-02, shipped build), `_design/dashboard` (GQL-INS-03, both builds) |
| `GET /{db}/_partition/{seller}/_design/statements/_view/by_period` | one seller's partition | CDB-02, patched build |

Where the patched build stays global (GQL-02, REST-VH-04, SOAP-VH-04, PullListings, the dashboard view), it builds
the selector or key range itself from values compared with `$eq` or checked against their documented shape; where
there is a scope (`status: "live"`, the caller's `seller_id`), it is set last or checked on every row.

A partition request is only as narrow as the partition it names. SOAP-INS-04's deliveries search reads the
partition of the integration in its URL, in both builds, so with Northwind's integration id from PullListings it
reads Northwind's partition. The shipped build then lets the filter replace `kind` and `seller_id`; the patched build
sets `kind: "delivery"` and the caller's own `seller_id` after the filter, and finds nothing there.

### Access control

Each CouchDB lab's database (`nm2_sellerhub_<lab>`) has one member account in `_security`, `seller_<lab>`; the
other labs share the live store's database and its member `seller_live`. In the probe, a member could read its own
database but not another (`You are not allowed to access this db`), and could not write design documents
(`You are not a db or server admin`), so it cannot add JavaScript views.

## MongoDB, Redis and CouchDB side by side

| | MongoDB 8.0 | Redis 8.2 | CouchDB 3.5 |
|---|---|---|---|
| Data model | documents in collections | keys (strings, hashes, …) plus a search index | JSON documents, optionally partitioned |
| Query | filter documents, pipelines | `FT.SEARCH` strings, commands, Lua, `SCAN MATCH` globs | Mango selectors, views with JSON keys over HTTP |
| Injection in NexaMart2 | operators, objects, `$where` JavaScript, pipeline stages, BSON types | tag/union/range syntax, Lua source, glob patterns | selector keys and operators, cursors, duplicate URL parameters, view key values |
| Parameterised form | values compared with `$eq` in server-built documents | `PARAMS`, `FCALL` with `KEYS`/`ARGV`, exact key names (`EXISTS`) | partition-scoped requests, server-built selectors with `$eq`, encoded URLs, checked key ranges |
| Tenant boundary used | one database and account per lab | one key namespace and ACL user per lab | one database and member per lab, partitions per seller |
