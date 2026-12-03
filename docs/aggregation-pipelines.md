# Aggregation pipelines

An aggregation pipeline is a list of stages that MongoDB applies in order: `$match` filters, `$group` groups and
computes, `$lookup` and `$unionWith` bring in other collections, `$project` shapes the output, and `$out` and
`$merge` write results. NexaMart2's partner statement, sales report and analytics use pipelines, and so do the app
API's product fields, the partner SOAP services' carrier and returns reports, the payroll report and the campaign
report.
Nine labs put input into a pipeline: the three AGG labs show three places where input can enter one, REST-04,
SOAP-06 and GQL-07 do the same through the REST, SOAP and GraphQL APIs, and three Insane chains (REST-INS-01,
SOAP-INS-02, GQL-INS-01) end in a pipeline step. All behaviour below was measured on MongoDB 8.0.38
(`tools/probes/out/mongo.txt`) or by the end-to-end suite (`tests/e2e/test_labs.py`).

## Pipelines in NexaMart2

| Feature | Collection | Pipeline (secure build) | Lab |
|---|---|---|---|
| Affiliate commission statement | `commissions` | `$match {status, period: {$in}, affiliateId: {$eq}}` → `$group` by period → `$sort` | AGG-01 |
| Store sales report | `order_items` | `$match {storeId: {$eq}, placedAt}` → `$group {_id: <allowlisted expression>}` → `$project` → `$sort` → `$limit` | AGG-02 |
| Analytics | `orders` / `order_items` | `$match {placedAt}` → `$group` by day or department → server-built `$sort`/`$limit` | AGG-03 |
| Licences page | `licenses` | `$match {ownerId}` → `$sort` → `$lookup` products (fixed) | |
| Back-office inventory | `inventory` | `$match {storeId}` → `$sort` → `$limit` → `$lookup` products (fixed) | |
| Product details with field selection (app API) | `products` | `$match {sku: {$eq}, status, audience}` → `$project` of fixed expressions → `$limit 1` | REST-04 |
| Carrier report (SOAP `RunCarrierReport`) | `shipments` | `$match {carrier: {$eq}}` → `$unset delivery` → `$group`/`$sort`/`$limit` from fixed fields → `$limit 200` | SOAP-06 |
| Related products (GraphQL `Product.related`) | `products` | none: a `find` with `$eq` on the category or brand (the vulnerable build runs `$match` → `$lookup` → `$unwind` → `$replaceRoot` → `$match` → `$limit`) | GQL-07 |
| Payroll report (app API) | `payroll_runs` | `$match {period: {$eq}}` → `$project` → `$unionWith` one of two named collections, sub-pipeline built by the server → `$sort` → `$limit 100` | REST-INS-01 |
| Returns analytics (SOAP `RunReturnsAnalytics`) | `return_auths` | one to six stages built from attributes (`$match {status: {$eq}}`, `$group` by partner, status or reason, `$limit` up to 50, `$lookup` from `carriers` with fixed fields) → `$limit 50` | SOAP-INS-02 |
| Campaign report (hub GraphQL `campaignReport`) | `campaign_sales` | `$match {campaign: {$eq}}` → `$project` report fields → up to five checked `$group`/`$sort`/`$limit` stages → `$limit 100` | GQL-INS-01 |

## 1. Injection into `$match` (AGG-01)

```js
{ $match: { affiliateId: partner._id, ...body.filter } }     // vulnerable: the client's keys win
```

`{"filter": {"affiliateId": {"$exists": true}, "status": "approved"}}` turns one partner's statement into every
partner's. The business logic then trusts the report: the payout request pays the statement's total. The fix has
two parts: build `$match` from validated fields with the scope key set last, and recompute money from the ledger,
never from a report the client parameterised.

## 2. Field-path injection (AGG-02)

```js
{ $group: { _id: "$" + req.query.groupBy, … } }              // vulnerable
```

The UI sends `category`, `brand`, `channel` or `day`. A field path that starts with `$$` is a **variable**, so
`groupBy=$ROOT` becomes `$$ROOT`, the whole input document. The probe confirms the effect (`group_by_dollar_ROOT`
returned the full document as the group key). In NexaMart2 every sales line, including the confidential
`unitCostCents`, appears in the report. `groupBy=unitCostCents` alone shows costs without the product.

Secure version:

```js
const GROUPS = new Map([["category", "$categoryId"], ["brand", "$brand"], ["channel", "$channel"],
  ["day", { $dateToString: { format: "%Y-%m-%d", date: "$placedAt" } }]]);
const key = GROUPS.get(oneOf(req.query.groupBy, [...GROUPS.keys()]));
```

A `Map` (or `Object.hasOwn`) matters: with a plain object, `GROUPS["constructor"]` or `GROUPS["__proto__"]`
resolve to inherited values. The shop's unit tests check `$ROOT`, `__proto__`, `constructor` and `toString`.

## 3. Stage injection (AGG-03)

```js
const ok = body.stages.every(s => Object.keys(s).length === 1 && Object.keys(s)[0].startsWith("$"));
const pipeline = [...base, ...body.stages];                  // vulnerable: shape checked, stage type not
```

Appending `$unionWith` reads another collection of the same database:

```json
{"$unionWith": {"coll": "users", "pipeline": [{"$match": {"roles": "administrator"}},
                                              {"$project": {"username": 1, "email": 1, "apiKeys": 1}}]}}
```

`$lookup` with a pipeline works the same way. What the engine itself limits (probe, as a lab account):

| Attempt | Result on 8.0.38 |
|---|---|
| `$unionWith` a collection in the same database | works (`unionWith_users_same_db`) |
| `$unionWith: { db: "nm2_other", coll: … }` | `BSON field '$unionWith.db' is an unknown field` |
| `$lookup: { from: { db: "nm2_other", coll: … } }` | `$lookup with syntax {from: {db:<>, coll:<>},..} is not supported for db: nm2_other` |
| `$out` / `$merge` into another database | `Unauthorized` |
| `$out` into a validated collection with bad documents | `DocumentValidationFailure` |
| `$where` inside `$match` | `$where is not allowed in this context` |
| `$expr: { $function: … }`, `$accumulator` | run, but deprecated |

So the boundary is the database. Because every lab has its own database and account, stage injection reaches
everything in that lab's copy of NexaMart2 and nothing else. The API labs below stay inside the same boundary:
SOAP-06, GQL-07, REST-INS-01, SOAP-INS-02 and GQL-INS-01 each read another collection of their own lab database.

Secure version: no client stages at all. The request names a dataset, metric, period, sort (`date` or `value`)
and limit (1–365), all validated by a schema, and the server builds `$sort` and `$limit`. The query also runs as
`lab_agg03_analytics`, whose role can only `find` on `orders`, `order_items` and `products`: a smuggled
`$unionWith` into `users` would fail with `Unauthorized`.

## 4. Expressions in `$project` (REST-04)

```js
project[name] = value === '1' ? (map[name] ?? 1) : value === '0' ? 0 : value;   // vulnerable: other values pass
```

`GET /api/v2/products/{sku}` takes `fields=name,price`. The check refuses output names that start with `supplier`,
but with the extended query parser `fields[cost]=…` is an object, and its values become `$project` expressions. In
`$project` a string that starts with `$` is a field path and any expression is accepted, so an output name says
nothing about what the expression reads: `fields[cost]=$supplier.unitCostCents` returns the supplier's unit cost.

Secure version: `fields` must be a string, and each name must be a key (`Object.hasOwn`) of a fixed map from
documented names to server expressions (`price` is `{ $divide: ["$priceCents", 100] }`).

## 5. Stage types passed through (SOAP-06)

```js
else pipeline.push({ [`$${s.type}`]: s.value });   // vulnerable: "other stage types pass through for the BI team"
```

`RunCarrierReport` builds `group`, `sort` and `limit` stages after `$match` on the partner's carrier and
`$unset: "delivery"`. Any other `<type>` becomes a stage of that name with the mapped `<value>` as its argument.
`$unionWith` also takes a bare collection name, so `unionWith` with the value `partners` appends every partner
account to the report rows (the end-to-end test finds `nm2-ops` among them).

Secure version: only `group`, `sort` and `limit`. Group and sort fields go through `Object.hasOwn` maps, the limit
is an integer from 1 to 100, any other type is a Client fault, and the server adds a final `$limit: 200`.

## 6. Options spread into `$lookup` (GQL-07)

```js
const lookup = { from: 'products', localField: key, foreignField: key,
  pipeline: [{ $match: { status: 'published', audience: 'consumer' } }], as: 'related', ...o };   // vulnerable
```

`Product.related(options: JSON)` is documented for `{"sameBrand": true}`. Every other key of `options` is spread into
the `$lookup` after the server's own, so the client replaces `from`, the join fields and the published-only
sub-pipeline. With `from: "users"`, an empty `pipeline` and join fields that no document has, every user joins:
`$lookup` treats a missing `localField` as null and matches documents whose `foreignField` is missing too. `$unwind`
and `$replaceRoot` then return the joined documents in place of related products.

Secure version: no pipeline. `options` may hold only `sameBrand` (a boolean), and the server runs a `find` on
`products` with `$eq` on the category or the brand.

## 7. Pipeline steps in Insane chains (REST-INS-01, SOAP-INS-02, GQL-INS-01)

Each of these labs ends in a pipeline step that an earlier step (a session or a ticket) opens:

| Lab | How input reaches the pipeline | Secure build |
|---|---|---|
| REST-INS-01 | `compareWith` is checked against two collection names only when it is a string; an object becomes the `$unionWith` argument as it is, so it names any collection, and an empty sub-pipeline returns that collection's documents whole | `compareWith` must be one of the two names; the server builds `$unionWith` and its sub-pipeline (`$match` with `$eq`, `$project`) |
| SOAP-INS-02 | a lookup stage's `from` is checked against `carriers` only as an attribute, and only when the attribute is there; the stage is built from `{ ...attributes, ...child elements }`, so a `<from>` child replaces the checked value | a stage with child elements is refused; `from` must be `carriers`; `localField`, `foreignField` and `as` are fixed |
| GQL-INS-01 | `campaignReport` appends the client's stages after `$match` and refuses only `$out` and `$merge`, so a `$lookup` from `price_sheets` reads another collection | at most five stages, each rebuilt: `$group` by `$week`, `$channel` or `$region` with `$sum` of `1`, `$orders` or `$revenueCents`; `$sort` with 1 or -1; `$limit` from 1 to 100; all after the server's `$match` and `$project` |

The three share one mistake: the check looks at one form of the input (a string, an attribute, a list of write
stages) while the stage uses another.

## Rules for building pipelines

1. Build every stage in code. Accept options (enums, numbers, dates), not stages or operator documents.
2. Map user choices to field paths and expressions through an allowlist; never concatenate `"$" + input`.
3. Put scope conditions in the first `$match`, set by the server, compared with `$eq`.
4. End with a `$project` that names the fields the feature may show.
5. Run analytics under an account with collection-level `find` privileges only; never let report output feed
   money or permissions without recomputing from the source of truth.
6. Set `maxTimeMS` on every aggregation (NexaMart2 uses 4000 ms).
7. Never spread a client object into a stage or let a client value name a stage; refuse unknown stage types instead
   of passing them through (SOAP-06, GQL-07, GQL-INS-01).
8. Check the value the stage will use, in the form it will have. A check that runs only on strings (REST-INS-01) or
   reads an attribute while the stage reads a child element (SOAP-INS-02) leaves the other forms open, and a
   denylist of output names (REST-04) or of write stages (GQL-INS-01) does not stop a read.
