# Redis and CouchDB: their own query languages

MongoDB is the main engine, but NoSQL is not one language. Four labs use Redis and CouchDB with their real
semantics. **None of them simulates MongoDB operators**, because these engines do not understand them. This page
explains what each engine's queries look like, what the injection changes, and what the M1 probe measured on the
pinned versions (`tools/probes/run_redis.sh`, `run_couch.sh`; output in `tools/probes/out/`).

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

### Bounds

`busy-reply-threshold 1000` makes Redis answer `BUSY` to other clients after one second of script time. The
validator's watchdog then sends `SCRIPT KILL`, or `SHUTDOWN NOSAVE` if the script has already written. In that case
the container restarts with no data, and the validator rebuilds every namespace.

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

### Access control

Each CDB lab database has one member account in `_security`. In the probe, a member could read its own database
but not another (`You are not allowed to access this db`), and could not write design documents
(`You are not a db or server admin`), so it cannot add JavaScript views.

## MongoDB, Redis and CouchDB side by side

| | MongoDB 8.0 | Redis 8.2 | CouchDB 3.5 |
|---|---|---|---|
| Data model | documents in collections | keys (strings, hashes, …) plus a search index | JSON documents, optionally partitioned |
| Query | filter documents, pipelines | `FT.SEARCH` strings, commands, Lua | Mango selectors, views with JSON keys over HTTP |
| Injection in NexaMart2 | operators, objects, `$where` JavaScript, pipeline stages, BSON types | tag/union syntax, Lua source | selector keys, duplicate URL parameters |
| Parameterised form | values compared with `$eq` in server-built documents | `PARAMS`, `FCALL` with `KEYS`/`ARGV` | partition-scoped requests, encoded URLs |
| Tenant boundary used | one database and account per lab | one key namespace and ACL user per lab | one database and member per lab, partitions per seller |
