# Aggregation pipelines

An aggregation pipeline is a list of stages that MongoDB applies in order: `$match` filters, `$group` groups and
computes, `$lookup` and `$unionWith` bring in other collections, `$project` shapes the output, and `$out` and
`$merge` write results. NexaMart2's partner statement, sales report and analytics use pipelines. The three AGG labs
show three places where input can enter one. All behaviour below was measured on MongoDB 8.0.38
(`tools/probes/out/mongo.txt`) or by the end-to-end suite (`tests/e2e/test_labs.py`).

## Pipelines in NexaMart2

| Feature | Collection | Pipeline (secure build) | Lab |
|---|---|---|---|
| Affiliate commission statement | `commissions` | `$match {status, period: {$in}, affiliateId: {$eq}}` → `$group` by period → `$sort` | AGG-01 |
| Store sales report | `order_items` | `$match {storeId: {$eq}, placedAt}` → `$group {_id: <allowlisted expression>}` → `$project` → `$sort` → `$limit` | AGG-02 |
| Analytics | `orders` / `order_items` | `$match {placedAt}` → `$group` by day or department → server-built `$sort`/`$limit` | AGG-03 |
| Licences page | `licenses` | `$match {ownerId}` → `$sort` → `$lookup` products (fixed) | |
| Back-office inventory | `inventory` | `$match {storeId}` → `$sort` → `$limit` → `$lookup` products (fixed) | |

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
everything in that lab's copy of NexaMart2 and nothing else.

Secure version: no client stages at all. The request names a dataset, metric, period, sort (`date` or `value`)
and limit (1–365), all validated by a schema, and the server builds `$sort` and `$limit`. The query also runs as
`lab_agg03_analytics`, whose role can only `find` on `orders`, `order_items` and `products`: a smuggled
`$unionWith` into `users` would fail with `Unauthorized`.

## Rules for building pipelines

1. Build every stage in code. Accept options (enums, numbers, dates), not stages or operator documents.
2. Map user choices to field paths and expressions through an allowlist; never concatenate `"$" + input`.
3. Put scope conditions in the first `$match`, set by the server, compared with `$eq`.
4. End with a `$project` that names the fields the feature may show.
5. Run analytics under an account with collection-level `find` privileges only; never let report output feed
   money or permissions without recomputing from the source of truth.
6. Set `maxTimeMS` on every aggregation (NexaMart2 uses 4000 ms).
