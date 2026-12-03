# Database schema and seed data

Every lab instance and the live store get the same NexaMart2 data, generated deterministically by
`services/validator/nexamart2_validator/seed.py` (`random.Random(20261201)`) and loaded by
`provision.py`. Validators and indexes are defined in `schemas.py`.

## MongoDB databases

| Database | Account | Contents |
|---|---|---|
| `nm2_live` | `shop_live` (`readWrite` on it) | The live store (no lab bound) |
| `nm2_lab_<lab>` × 63 (for example `nm2_lab_opr01`) | `lab_<lab>` (`readWrite` on it), new password per reset | One full copy of NexaMart2 per lab instance |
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

"Strict, closed" means every field is typed and any unknown field is refused. "Typed" means required fields and
types, with extra fields allowed. All validators use `validationLevel: "strict"` and `validationAction: "error"`.
The probe shows that an aggregation `$out` into a validated collection is refused when documents do not match.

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
| Partner accounts / shipments / fulfilment queue / routing rules | 6 / 154 / 40 (11 key-account orders for Swiftship) / 1 |
| Devices / trade price lists | 43 (Jordan's phone, the administrator's iPad and a revoked laptop) / 2 (one active) |

Dates fall between 2026-03-01 and 2026-11-30. Named records the labs use: Jordan Blake (the learner, `C-104233`),
Dalia Ferreira, Margaret Ellison-Vance (key account), Nadia Harbor of Harbor & Finch Events (corporate gift card),
Owen Hart of Kestrel Analytics (order `NM2-120117`, NexaStudio Pro licence), the seller Copperleaf Home (`S-1043`)
and the affiliate Trailhead Media.

## Per-reset secrets

Applied by `provision.build_instance()` with Python's `secrets` module on every reset: the administrator's password
and API key hash, the staff coupon code (`NM2STAFF-` + 6), the corporate gift card number, the target licence key,
mara.quinn's till PIN (6 digits, stored in plain text in the shipped data and as scrypt in `pinHash`), Margaret's
account number, the seller API key (`nm2_sk_` + 32 hex, stored as SHA-256), the OPR-01 target order and every lab
account password, the passwords of the partner accounts the learner does not own (`parcelwing`, `northbound`,
`keydesk`, `nm2-ops`), the delivery PIN of the parcel out for delivery (SOAP-07), the administrator's device token
(GQL-05), the trade price list code (GQL-03) and the launch early-access code (GQL-08, in Redis). The academy shows the learner
only their own values (for example the seller API key).

## Redis

| Server | Keys | Users |
|---|---|---|
| `redis-search` | `nm2:prod:<sku>` hashes (`name`, `brand`, `category`, `status`, `audience`, `price`, `slug`, `id`) for 171 non-archived products; index `nm2:idx:catalog` (`name TEXT WEIGHT 5`, `brand`/`category`/`status`/`audience TAG`, `price NUMERIC SORTABLE`); `nm2:seeded` | `validator` (admin), `shop_search` (read and search only) |
| `redis-drops` | per instance `nm2:<lab>:drop:aurora-x2-launch:` `stock:AX2-LTD` (0, sold out), `stock:AX2-MILK` (25), `reservations:<sku>` hashes (40 seeded customers), `meta`; product waitlists `nm2:<lab>:wl:<sku>:<nnn>` hashes (live store and REST-06 only; `UPC-LAP` is invitation-only); the launch early-access invitation `nm2:<lab>:ea:<code>` (live store and GQL-08 only, a random six-character code per rebuild); function library `nm2drops`; `nm2:drops:seeded` | `validator` (admin), `drops_<lab>` (shipped build), `drops_<lab>_s` (patched build, `FCALL` only) |

Neither Redis server persists data; the validator rebuilds both after a restart.

## CouchDB (Seller Hub)

Partitioned databases `nm2_sellerhub_live` and one per CouchDB lab (`nm2_sellerhub_cdb01`, `_cdb02`, `_rest08`, `_soap08`, `_gql02`, `_gql06`), partitioned by seller
id (document ids `S-1043:…`). Each holds 990 documents for 30 sellers: a `seller` profile, 12 monthly `statement`
documents (`gross`, `fees`, `net`, `orders`) and 20 `payout` documents (`amount`, `bank_last4`, `status`,
`reference`) per seller; the live store's and GQL-02's databases also hold 180 marketplace `listing` documents
(`title`, `category`, `price`, `status` `live` or `draft`, six per seller). Design documents:

* `_design/settlements` (global, `options.partitioned: false`): view `by_seller_period`, key `[seller_id, period]`,
  used by the shipped build (CDB-02).
* `_design/statements` (partitioned): view `by_period`, used by the patched build.

Each database's `_security` lists one member: `seller_cdb01`, `seller_cdb02` or `seller_live`.
