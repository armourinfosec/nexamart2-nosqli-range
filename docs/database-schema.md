# Database schema and seed data

Every lab instance and the live store get the same NexaMart2 data, generated deterministically by
`services/validator/nexamart2_validator/seed.py` (`random.Random(20261201)`) and loaded by
`provision.py`. Validators and indexes are defined in `schemas.py`. The Very Hard and Insane labs add their own data
to their own instance (`seed_hard.py`, below).

## MongoDB databases

| Database | Account | Contents |
|---|---|---|
| `nm2_live` | `shop_live` (`readWrite` on it) | The live store (no lab bound), with the public rows of `store_stock`, `delivery_zones` and `depots` |
| `nm2_lab_<lab>` × 71 (for example `nm2_lab_opr01`) | `lab_<lab>` (`readWrite` on it), new password per reset | One full copy of NexaMart2 per lab instance; a Very Hard or Insane lab's database also holds that lab's own data (below) |
| `nm2_lab_agg03` | also `lab_agg03_analytics` (custom role: `find` on `orders`, `order_items`, `products`) | Used by the patched build's analytics |
| `nm2_training` | validator only | `lab_state`, `progress`, `activity` (capped), `observations` (capped), `tickets` (TTL), `meta` |

## Collections

| Collection | Key fields | Validator | Indexes |
|---|---|---|---|
| `users` | `type` (`customer`\|`staff`), `username`, `email`, `emailLower`, `passwordHash` (`scrypt$…`), `legacy.passwordDigest`, `name{first,last}`, `roles[]`, `region` (`NA-East`, `NA-West`, `EU`, `APAC`, `KEY`), `tier`, `storeId`, `status`, `customerRef` (`C-######`), `accountNumber` (`####-####`), `company`, `recovery{token\|tokenHash, expiresAt}`, `preferences{favouriteCategory, favouriteBrand, marketingOptIn}`, `pos{username, pin, pinHash, failedAttempts, lockedUntil}`, `apiKeys[]`, `sellerId`, `affiliateId` | strict, closed (`additionalProperties: false`) | unique `emailLower`; unique `username` (partial); `{type, region, name.last}`; `customerRef` |
| `roles` | `_id` (12 roles), `name`, `permissions[]` | required fields | |
| `products` | `sku`, `slug`, `name`, `nameLower`, `brand`, `categoryId`, `priceCents`, `status` (`published`\|`upcoming`\|`archived`), `audience` (`consumer`\|`trade`), `launchAt`, `rating`, `digital`, `supplier{name, unitCostCents, terms}`, `art{seed, palette}` | strict, closed | unique `sku`, unique `slug`; `{status, audience, categoryId}`; text index on `name` and `description` |
| `categories` | `_id` (slug), `name`, `sort`, `active` | required fields | |
| `stores` | `_id` (`S-01`…`S-06`), `name`, `region`, `public` | required fields | |
| `reviews` | `productId`, `userId`, `rating` 1–5, `title`, `body`, `status` | typed | `{productId, status, createdAt}` |
| `orders` | `orderNumber` (`NM2-######`), `customerId`, `customerRef`, `billing{name, email, emailLower}`, `status`, `placedAt`, `totals{…Cents}`, `couponId`, `payment{method, giftCardId, last4}`, `storeId`, `channel`, `affiliateId`, `itemNames[]`, `searchText`, `fulfilment{tracking, licenseKeys[]}` | typed | unique `orderNumber`; `{customerId, placedAt}`; `{storeId, placedAt}` |
| `order_items` | `orderId`, `productId`, `sku`, `categoryId`, `brand`, `channel`, `storeId`, `qty`, `unitPriceCents`, `unitCostCents`, `lineTotalCents`, `placedAt` | typed | `{storeId, placedAt}`; `productId` |
| `addresses` | `userId`, `label`, `line1`, `city`, `region`, `postalCode`, `country` | typed | `userId` |
| `inventory` | `productId`, `storeId`, `onHand`, `reserved`, `reorderPoint` | typed | unique `{productId, storeId}` |
| `coupons` | `code`, `description`, `type`, `value`, `audience` (`public`\|`staff`\|`vip`), `active`, `validFrom`, `validUntil`, `redemptions` | strict, closed | unique `code` |
| `gift_cards` | `code` (`NM2G-…` retail, `NM2C-…` corporate), `balanceCents`, `status`, `kind`, `issuedTo`, `expiresAt` | strict, closed | unique `code` |
| `licenses` | `key` (`NXS-XXXX-XXXX-XXXX`), `productId`, `orderId`, `ownerId`, `activatedAt` | typed | unique `key` |
| `support_tickets` | `number` (`T-######`), `customerId`, `subject`, `status`, `messages[]` | typed | unique `number`; `customerId` |
| `saved_searches` | `userId`, `name`, `q` (≤ 80 characters of free text), `categoryId`, `maxPriceCents`, `alert` | strict, closed | `userId` |
| `report_configs` | `ownerId`, `name`, `report`, `groupBy`, `filters`, `schedule` | typed | |
| `audit_logs` | `at`, `actorId`, `actorType`, `action`, `target{type, id}`, `ip`, `category`, `details` | typed | `{at: -1}`; `{action, at}` |
| `affiliates`, `commissions`, `payouts` | affiliate `rate`; commission `affiliateId`, `period` (`YYYY-MM`), `amountCents`, `status`; payout `affiliateId`, `amountCents`, `status`, `requestedAt` | typed | `{affiliateId, period}` |
| `sessions` | `userId`, `kind`, `createdVia`, `generation`, `csrf`, `cart`, `data`, `expiresAt` | none (written by the shop's own machinery) | TTL on `expiresAt` |
| `login_codes` | `email`, `userId`, `code` (shipped build) or `codeHash` (patched build), `attempts`, `used`, `expiresAt` | none | TTL; `{email, used}` |
| `notifications`, `outbound_mail` | saved-search alerts; mail sent by the shop | none | `{userId, createdAt}`; `{to, sentAt}` |
| `pickups` (API labs) | click & collect: `code` (six-digit integer), `storeId`, `orderNumber`, `customerId`, `customerName`, `items`, `status` | none | none |
| `repair_cases` (API labs) | `caseNumber` (`RC-` + 6 digits), `customerId`, `emailLower`, `customerName`, `company`, `product`, `status`, `notes` | none | none |
| `billing_profiles`, `invoices` (API labs) | business billing: `userId`, `company`, `vatId`, `invoiceEmail`; invoices `number`, `company`, `orderNumber`, `totalCents` | none (REST-05 stores what its old handler is sent) | none |
| `partners` (SOAP labs) | partner accounts of the SOAP service: `username`, `name`, `carrierCode` (`SWIFT`, `PWING`, `NBF`, `KAD`, `OPS`), `role` (`carrier`\|`ops`\|`seller`), `wsPassword` (UsernameToken PasswordText), `active`, `sellerId` | none | unique `username` |
| `shipments` (SOAP labs) | `trackingNumber` (`1Z` + 10), `orderNumber`, `carrier`, `status`, `recipient{name, region, city}`, `shippedOn` (`YYYY-MM-DD`), `valueCents`, `delivery{pin}` (six digits) | none | unique `trackingNumber`; `carrier` |
| `devices` (GraphQL labs) | registered app devices: `userId`, `deviceId`, `name`, `token` (`dt_` + 40 hex), `revoked`, `registeredAt` | none | `userId` |
| `price_lists` (GraphQL labs) | trade price lists: `name`, `code` (`TPL-` + 6), `audience`, `discountPct`, `active` | none | unique `code` |
| `statement_views` (GraphQL labs) | Seller Hub saved statement views: `userId`, `name`, `filter`, `createdAt` | none (GQL-06 stores what its old resolver is sent) | none |
| `fulfilment_queue`, `routing_rules` (SOAP labs) | orders waiting at the warehouse: `orderNumber`, `carrier`, `region`, `dock`, `customerName`, `company`, `items`, `valueCents`, `priority`; rules `partnerId`, `name`, `match`, `dock`, `createdAt` | none (SOAP-05 stores what its old handler is sent) | none |
| `address_zones` (REST-INS-04) | `_id` (the address id), `userId`, `zone`, `updatedAt` | none (REST-INS-04 stores the zone object as sent; the patched build keeps `postcodePrefix` and `district` only) | none |
| `notification_rules` (SOAP-INS-01) | one per partner: `partner`, `name`, `match`, `updatedAt` | none (SOAP-INS-01 stores the match as the partner kit's mapper reads it, operators included) | none |
| `ops_tickets` (SOAP-INS-02) | `_id` (`ot_` + 32 hex), `username`, `issuedTo`, `expiresAt` (one hour) | none | none |
| `dashboard_widgets` (GQL-INS-03) | `userId`, `sellerId`, `config{title, metric, range{from, to}}`, `createdAt`; the five newest per seller are kept | none (GQL-INS-03 stores a `range.to` that is not a string as sent) | none |

"Strict, closed" means every field is typed and any unknown field is refused. "Typed" means required fields and
types, with extra fields allowed. All validators use `validationLevel: "strict"` and `validationAction: "error"`.
The probe shows that an aggregation `$out` into a validated collection is refused when documents do not match.

The collections marked API, SOAP or GraphQL labs are seeded into every instance and the live store
(`seed.api_data()`, `soap_data()`, `graphql_data()`). `statement_views`, `address_zones`, `notification_rules`,
`ops_tickets` and `dashboard_widgets` are not seeded: the shop creates them when the lab's feature first stores
something, and a reset drops them with the rest of the database.

## Seed sizes (measured)

| Data | Count |
|---|---|
| Products | 179: 149 published consumer (incl. 3 gift-card products), 10 trade-only, 12 upcoming, 8 archived |
| Users | 334: 320 customers (5 key accounts plus Margaret Ellison-Vance in `KEY`), 14 staff |
| Orders / order items | 1,389 / 2,982 |
| Reviews | 700 |
| Addresses / inventory rows | 452 / 1,074 |
| Coupons | 16: 5 public, 8 expired, 2 VIP, 1 staff |
| Gift cards | 61: 60 retail, 1 corporate |
| Licences | 335 |
| Support tickets / saved searches / report configs | 150 / 60 / 14 |
| Audit log entries | 2,000 |
| Affiliates / commissions / payouts | 20 / 398 / 70 |
| Pickups / repair cases / billing profiles / invoices | 37 / 31 / 11 / 133 |
| Partner accounts / shipments / fulfilment queue / routing rules | 6 / 154 / 40 (11 key-account orders for Swiftship) / 1 |
| Devices / trade price lists | 43 (Jordan's phone, the administrator's iPad and a revoked laptop) / 2 (one active) |

Dates fall between 2026-03-01 and 2026-11-30. Named records the labs use: Jordan Blake (the learner, `C-104233`),
Dalia Ferreira, Margaret Ellison-Vance (key account), Nadia Harbor of Harbor & Finch Events (corporate gift card),
Owen Hart of Kestrel Analytics (order `NM2-120117`, NexaStudio Pro licence), the seller Copperleaf Home (`S-1043`)
and the affiliate Trailhead Media.

## Very Hard and Insane lab data

`seed_hard.for_lab()` adds each Very Hard and Insane lab's data to that lab's own instance only, after the base
data, so no other database grows. The live store gets the parts a normal visitor sees: the public rows of
`store_stock`, `delivery_zones` and `depots`, and the public pickup lockers in Redis. The values in the last column
come from `secrets` and are new on every reset; the rest is written in `seed_hard.py` or drawn from
`random.Random(20261201 + n)`, and is the same every time. Documents without a named `_id` get a new ObjectId on
every reset, and the validator records the target ids with the instance. These collections have no validator and no
index (`devices` keeps its `userId` index). REST-VH-03 has no data of its own: it searches the shared Redis index.
The data of the other Redis and CouchDB labs is listed under Redis and CouchDB below.

| Collection | Lab | Key fields | New on every reset |
|---|---|---|---|
| `store_stock` | REST-VH-01 (public rows also in the live store) | `store`, `storeName`, `sku`, `qty`, `updatedAt`: S-01 … S-05 × six SKUs (30 rows, `AX2-LTD` at 0); the lab adds two rows of the staff clearance store `S-90` (`AX2-LTD` 40, `AX2-MILK` 12) with `allocation` and `allocationRef` | `allocationRef` (`SCA-` + 8) |
| `partner_keys`, `partner_statements` | REST-VH-02 | keys `id` (`pk_live_northbound` active, `pk_live_parcelwing` inactive), `partner`, `secret`, `active`, `scopes`; statements `keyId`, `period`, `amountCents`, `reference` (six for Northbound, three for Parcelwing) | both `secret`s (32 hex) |
| `devices` (two more) | REST-INS-01 | rohan.mehta's (finance manager) `Finance laptop (NexaMart2 app)` and a revoked `Old phone`: `deviceId`, `token` | `deviceId` (`dev_` + 12 hex), `token` (`dt_` + 40 hex) |
| `payroll_runs`, `payroll_runs_2025`, `payroll_budget` | REST-INS-01 | `period` (months 01 to 06 of 2026, of 2025 in `payroll_runs_2025`), `department` (five), `headcount`, `grossCents`; 30 rows each | none |
| `payroll_vault` | REST-INS-01 | `name`, `key`, `rotatedAt`: the BACS payroll export key (the target) and a pension provider upload token | both keys (`PEK-XXXX-XXXX-XXXX`, `PPT-` + 20 hex) |
| `partner_applications` | REST-INS-02 | `partnerCode`, `company`, `partnerId`, `contact`, `otp`, `status`, `step`, `sandboxKey`: Northbound Freight (`pending`) and Parcelwing (`approved`) | `partnerCode` (`NBF-####`, `PWG-####`), `otp` (6 digits), `sandboxKey` (`sbx_` + 24 hex) |
| `partner_orders` | REST-INS-02 | `environment`, `partnerId` (`northbound`), `type`, `orderRef`, `status`, `valueCents`: five `sandbox` orders (`SBX-######`), six `production` orders (`NBF-######`) and the production `settlement` record with `settlementAccount` | `settlementAccount` |
| `delivery_zones`, `depots` | REST-INS-04 (public rows also in the live store) | zones `postcodePrefix`, `district`, `depot`, `sameDay`, `active`, `public` (four public); depots `_id` (`D-01` … `D-03`), `name`, `public`; the lab adds zone `000` and the night depot `D-90` (`public: false`) with the same `gateCode`, and the depot's `nightPin` and `collectionWindow` | `gateCode` (6), `nightPin` (8) |
| `return_auths` | SOAP-VH-01, SOAP-VH-03, SOAP-INS-01, SOAP-INS-02 | `raNumber` (`RA-######`), `partner` (`swiftship` 5, `parcelwing` 4, `keydesk` 3), `status`, `reason`, `valueCents`, `createdOn`; in SOAP-INS-01 one open Key Accounts return also has `refundApproval`, `refundCents` and `settlementRef` | SOAP-INS-01: `refundApproval` (8), `settlementRef` |
| `return_labels` | SOAP-VH-02 | `raNumber`, `partner`, `labelCode`, `master`: three Swiftship labels and the Key Accounts master label `RA-KAD-0001` with `authCode` and `prepaidAccount` | every `labelCode` (8), `authCode` (10), `prepaidAccount` |
| `console_sessions` | SOAP-VH-03 | `user` (`nm2-ops`), `token`, `expiresAt` | `token` (`cs_` + 32 hex) |
| `ops_pins`, `carriers`, `refund_accounts` | SOAP-INS-02 | the `nm2-ops` PIN (`username`, `pin`); three carriers (`partner`, `name`); refund accounts of `keydesk` (the target) and `parcelwing` (`partner`, `holder`, `account`) | `pin` (6 digits), both `account`s |
| `registries` | GQL-VH-01, GQL-INS-02 | `id`, `couple`, `event`, `visibility`, `date`, `items`, `passcode`: `REG-3141`, `REG-3307` and `REG-4420` are public; the private one (`REG-5208` in GQL-VH-01, `REG-7731` in GQL-INS-02) has a `passcode` and a `fund{name, balanceCents, redeemCode}` | `passcode` (8), `fund.redeemCode` (`NM2F-` + 12) |
| `wishlists` | GQL-VH-02 | `ownerId`, `ownerName`, `ownerCity`, `name`, `visibility` (`public`\|`private`), `items`: two for each of the first 12 customers (24) | none |
| `reviewers` | GQL-VH-04 | `userId`, `name`, `nickname`, `reviews`, `helpfulVotes`, `points`, `transferPin`: Dalia Ferreira (`dalia.f`, the target), Jordan Blake (`jordanb`) and six other members | every `transferPin` (6 digits) |
| `staff_digests` | GQL-INS-01 | `username` (`priya.raman`, `aisha.khan`, `grace.lin`), `digest` | every `digest` (40 hex) |
| `campaign_sales` | GQL-INS-01 | `campaign` (`autumn-2026`, `black-friday-2026`), `week` (`2026-W36` … `2026-W45`), `channel`, `region`, `orders`, `revenueCents`, `sheet`; 20 rows | none |
| `price_sheets` | GQL-INS-01, GQL-INS-04 | GQL-INS-01: `_id` `PS-AUT26` (`released`) and `PS-BF26` (`embargoed`, with `releaseCode`), `name`, `status`, `lines`; GQL-INS-04: one per trade account, `_id` (`PS-` + 6), `accountNo`, `company`, `accessCode`, `discountPct`, `contractRef`, `lines` | GQL-INS-01: `releaseCode` (`BF26-` + 10); GQL-INS-04: `_id`, `accessCode` (10), `contractRef` |
| `trade_accounts` | GQL-INS-04 | `accountNo`, `userId`, `company`, `tier`, `priceSheet`: `TA-1001` (Jordan's Blake & Moss Studio) and three other companies, Harbour Hotels Group (the target) among them | `priceSheet` |

## Per-reset secrets

Applied by `provision.build_instance()` with Python's `secrets` module on every reset: the administrator's password
and API key hash, the staff coupon code (`NM2STAFF-` + 6), the corporate gift card number, the target licence key,
mara.quinn's till PIN (6 digits, stored in plain text in the shipped data and as scrypt in `pinHash`), Margaret's
account number, the seller API key (`nm2_sk_` + 32 hex, stored as SHA-256), the OPR-01 target order and every lab
account password, the passwords of the partner accounts the learner does not own (`parcelwing`, `northbound`,
`keydesk`, `nm2-ops`), the delivery PIN of the parcel out for delivery (SOAP-07), the administrator's device token
(GQL-05), the trade price list code (GQL-03) and the launch early-access code (GQL-08, in Redis). The academy shows the learner
only their own values (for example the seller API key).

The Very Hard and Insane labs' values are made in the same reset by `seed_hard.for_lab()` (MongoDB and CouchDB) and
`seed_hard.redis_for()` (Redis), also with `secrets`: the last column of the table above and of the Redis and
CouchDB tables below. Their targets are recorded with the instance: new ObjectIds, stable names (for example
`night-collection:D-90`, `parcel:P-90-07`, `label:KAD-PRIORITY:01`, `restock:S-03`, `S-1187:consign-01`, `PS-BF26`)
or, in GQL-INS-04, the Harbour Hotels Group price sheet's new `_id`.

## Redis

| Server | Keys | Users |
|---|---|---|
| `redis-search` | `nm2:prod:<sku>` hashes (`name`, `brand`, `category`, `status`, `audience`, `price`, `slug`, `id`) for 171 non-archived products; index `nm2:idx:catalog` (`name TEXT WEIGHT 5`, `brand`/`category`/`status`/`audience TAG`, `price NUMERIC SORTABLE`); `nm2:seeded`. One index shared by every instance, searched by RED-01, SOAP-04, GQL-04 and REST-VH-03 | `validator` (admin), `shop_search` (read and search only) |
| `redis-drops` | per instance `nm2:<lab>:drop:aurora-x2-launch:` `stock:AX2-LTD` (0, sold out), `stock:AX2-MILK` (25), `reservations:<sku>` hashes (40 seeded customers), `meta`; product waitlists `nm2:<lab>:wl:<sku>:<nnn>` hashes (live store and REST-06 only; `UPC-LAP` is invitation-only); the launch early-access invitation `nm2:<lab>:ea:<code>` (live store and GQL-08 only, a random six-character code per rebuild); the keys of REST-INS-03, SOAP-INS-03 and GQL-VH-03 (below); function library `nm2drops`; `nm2:drops:seeded` | `validator` (admin), `drops_<lab>` (shipped build), `drops_<lab>_s` (patched build, `FCALL` only) |

The ACL users of an instance may only use keys matching `nm2:<lab>:*`. Three Very Hard and Insane labs keep their
data as hashes in that namespace. Each keeps a code in a key name, so a SCAN MATCH pattern on the name tests the
code (see [Redis and CouchDB](redis-and-couchdb.md)):

| Lab | Keys under `nm2:<lab>:` | New on every rebuild |
|---|---|---|
| REST-INS-03 | `locker:<store>:<nn>` (`store`, `locker`, `size`, `status`): S-01 (6), S-02 (4), S-03 (4) and the staff store S-90 (8), 22 lockers of which 10 are occupied (5 at S-90); for each occupied locker `lockerpin:<store>:<nn>:<code>` (field `parcel`) and `parcel:<id>` (`id`, `store`, `locker`, `contents`, `handoverPin`). The staff parcel is `P-90-07`. The live store gets the 14 public lockers (5 occupied) | each locker's six-character open code (in the key name), the staff parcel's `handoverPin` (8) |
| SOAP-INS-03 | `labelq:<queue>:<nn>` (`queue`, `position`, `ra`, `status`), `labelck:<queue>:<nn>:<code>` (field `label`) and `label:<queue>:<nn>` (`id`, `queue`, `position`, `prepaidAccount`) for the queues `SWIFT` (4, the learner's), `PWING` (3) and `KAD-PRIORITY` (2) | each label's eight-character reprint code (in the key name), every `prepaidAccount` |
| GQL-VH-03 | `restock:<store>:<code>` (`id` `restock:<store>`, `store`) for S-01 … S-05; the target is Harbourfront's, `restock:S-03` | each store's six-character override code (in the key name) |

Neither Redis server persists data; the validator rebuilds both after a restart. A rebuild of redis-drops makes
new codes, so the codes above and GQL-08's invitation code also change when that container restarts.

## CouchDB (Seller Hub)

Partitioned databases `nm2_sellerhub_live` and one per CouchDB lab (`nm2_sellerhub_cdb01`, `_cdb02`, `_rest08`,
`_soap08`, `_gql02`, `_gql06`, `_restvh04`, `_soapvh04`, `_soapins04`, `_gqlins03`), partitioned by seller id
(document ids `S-1043:…`). The other 61 labs use the live store's database. Each database holds 990 documents for
30 sellers: a `seller` profile, 12 monthly `statement` documents (`gross`, `fees`, `net`, `orders`) and 20 `payout`
documents (`amount`, `bank_last4`, `status`, `reference`) per seller; the live store's and GQL-02's databases also
hold 180 marketplace `listing` documents (`title`, `category`, `price`, `status` `live` or `draft`, six per seller).
Four Very Hard and Insane labs add documents to their own database only:

| Database | Documents added | New on every reset |
|---|---|---|
| `nm2_sellerhub_restvh04` (REST-VH-04) | nine `listing` documents `<seller>:cat-01` … `cat-03` of S-1043 (Copperleaf Home), S-1187 (Northwind Pottery) and S-1086 (Bluebird Ceramics) with `sku`, `title`, `status` `live`, `price` and `transfer_code`; Northwind's consignment listing `S-1187:consign-01` (`sku` `NWP-CON-01`, `status` `consignment`), the target | every `transfer_code` (12) |
| `nm2_sellerhub_soapvh04` (SOAP-VH-04) | nine `cat-` listings of the same three sellers, without transfer codes; Northwind's consignment `S-1187:consign-02` (`sku` `NWP-CON-02`, `status` `consignment`) with `release_code` and `warehouse_bay`, the target | `release_code` (10), `warehouse_bay` |
| `nm2_sellerhub_soapins04` (SOAP-INS-04) | for S-1043 and S-1187: an `integration` document `<seller>:int-<12 hex>`; three `listing` documents `<seller>:sync-01` … `sync-03` with its `integration_id`; three `integration_event` documents `<seller>:evt-01` … `evt-03` (`kind` `delivery`, `status`, `event`) and `<seller>:evt-signing` (`kind` `signing_key`, `secret`). The target is `S-1187:evt-signing` | both integration ids, both `secret`s (`whsec_` + 32 hex) |
| `nm2_sellerhub_gqlins03` (GQL-INS-03) | 18 `payout_statement` documents `<seller>:payacct-2026-01` … `-06` of S-1043, S-1086 and S-1187 (`period`, `amount`, `payout_account`; Northwind's six are the target) and `_design/dashboard` | each seller's `payout_account` |

Design documents:

* `_design/settlements` (global, `options.partitioned: false`): view `by_seller_period`, key `[seller_id, period]`,
  used by the shipped build (CDB-02).
* `_design/statements` (partitioned): view `by_period`, used by the patched build.
* `_design/dashboard` (global, `options.partitioned: false`; GQL-INS-03's database only): view
  `payouts_by_seller_period`, key `[seller_id, period]`, value `amount` of each `payout_statement`, read by the
  Seller Hub dashboard in both builds.

Each database's `_security` lists one member: `seller_<lab>` (for example `seller_cdb01` or `seller_restvh04`) or,
for the live store's database, `seller_live`. A reset of a CouchDB lab deletes and recreates its database, with its
design documents and a new member password; the other labs reuse the live store's database and member.
