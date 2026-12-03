"""$jsonSchema validators and indexes for every NexaMart2 collection (PLAN.md §3.2, §3.3).

validationLevel "strict", validationAction "error": the database refuses malformed documents from any code path,
including $out / $merge stages smuggled through an aggregation (aggregate honours validation unless
bypassDocumentValidation is set; proven on the real engine in tools/probes/out/mongo.txt).
"""
from __future__ import annotations

from pymongo import ASCENDING, DESCENDING, IndexModel, TEXT

INT = {"bsonType": ["int", "long"]}
NUM = {"bsonType": ["int", "long", "double"]}
STR = {"bsonType": "string"}
DATE = {"bsonType": "date"}
OID = {"bsonType": "objectId"}
BOOL = {"bsonType": "bool"}


def s(max_len: int, pattern: str | None = None) -> dict:
    d = {"bsonType": "string", "maxLength": max_len}
    if pattern:
        d["pattern"] = pattern
    return d


def obj(props: dict, required: list[str] | None = None, closed: bool = True) -> dict:
    d = {"bsonType": "object", "properties": props}
    if required:
        d["required"] = required
    if closed:
        d["additionalProperties"] = False
    return d


ROLE_IDS = ["customer", "seller", "affiliate", "support_agent", "store_manager", "store_associate", "analyst",
            "finance_manager", "catalog_manager", "inventory_manager", "marketing_manager", "administrator"]
REGIONS = ["NA-East", "NA-West", "EU", "APAC", "KEY"]

USERS = obj({
    "_id": OID, "type": {"enum": ["customer", "staff"]},
    "username": s(64, r"^[a-z]+(\.[a-z]+)*$"),
    "email": s(254), "emailLower": s(254),
    "passwordHash": s(200, r"^scrypt\$"),
    "legacy": obj({"passwordDigest": s(64, r"^[0-9a-f]{64}$")}),
    "name": obj({"first": s(60), "last": s(60)}, ["first", "last"]),
    "roles": {"bsonType": "array", "items": {"enum": ROLE_IDS}},
    "team": s(60), "region": {"enum": REGIONS}, "tier": {"enum": ["standard", "plus", "gold", "enterprise"]},
    "storeId": s(8, r"^S-[0-9]{2}$"), "status": {"enum": ["active", "locked", "closed"]},
    "customerRef": s(8, r"^C-[0-9]{6}$"), "accountNumber": s(9, r"^[0-9]{4}-[0-9]{4}$"),
    "phone": s(32), "city": s(80), "company": s(120),
    "createdAt": DATE, "lastLoginAt": DATE,
    "preferences": obj({"favouriteCategory": s(80), "favouriteBrand": s(80), "marketingOptIn": BOOL}),
    "loyalty": obj({"points": INT}),
    "recovery": obj({"token": s(64), "tokenHash": s(64, r"^[0-9a-f]{64}$"), "expiresAt": DATE, "requestedAt": DATE}),
    "pos": obj({"username": s(64), "pin": s(6, r"^[0-9]{6}$"), "pinHash": s(200), "failedAttempts": INT, "lockedUntil": DATE}),
    "apiKeys": {"bsonType": "array", "items": obj({"id": s(40), "prefix": s(20), "keyHash": s(64), "scopes": {"bsonType": "array", "items": s(40)}})},
    "sellerId": s(8, r"^S-[0-9]{4}$"), "affiliateId": OID,
}, ["_id", "type", "email", "emailLower", "passwordHash", "name", "roles", "status", "createdAt"])

PRODUCTS = obj({
    "_id": OID, "sku": s(16, r"^[A-Z0-9]{2,5}-[A-Z0-9]{2,8}$"), "slug": s(160), "name": s(120), "nameLower": s(120),
    "brand": s(60), "categoryId": s(40), "description": s(2000), "priceCents": INT, "currency": {"enum": ["USD"]},
    "status": {"enum": ["published", "upcoming", "archived"]}, "audience": {"enum": ["consumer", "trade"]},
    "launchAt": {"bsonType": ["date", "null"]}, "tags": {"bsonType": "array", "items": s(60)},
    "rating": obj({"avg": NUM, "count": INT}), "digital": BOOL,
    "supplier": obj({"name": s(120), "unitCostCents": INT, "terms": s(40)}, ["name", "unitCostCents"]),
    "art": obj({"seed": INT, "palette": INT}), "createdAt": DATE,
}, ["_id", "sku", "slug", "name", "nameLower", "brand", "categoryId", "priceCents", "status", "audience"])

COUPONS = obj({
    "_id": OID, "code": s(32, r"^[A-Z0-9-]{4,32}$"), "description": s(200),
    "type": {"enum": ["percent", "fixed", "shipping"]}, "value": INT, "audience": {"enum": ["public", "staff", "vip"]},
    "active": BOOL, "validFrom": DATE, "validUntil": DATE, "maxRedemptions": INT, "redemptions": INT,
}, ["_id", "code", "type", "value", "audience", "active", "validUntil"])

SAVED_SEARCHES = obj({
    "_id": OID, "userId": OID, "name": s(60), "q": s(80), "categoryId": s(40), "maxPriceCents": INT,
    "alert": BOOL, "createdAt": DATE, "lastRunAt": DATE,
}, ["_id", "userId", "name", "q", "alert", "createdAt"])

GIFT_CARDS = obj({
    "_id": OID, "code": s(19, r"^NM2[GC]-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$"), "balanceCents": INT,
    "currency": {"enum": ["USD"]}, "status": {"enum": ["active", "redeemed", "expired"]},
    "kind": {"enum": ["retail", "corporate"]}, "issuedTo": {"bsonType": ["objectId", "null"]}, "expiresAt": DATE,
    "lastUsedAt": DATE,
}, ["_id", "code", "balanceCents", "status", "kind"])

ORDERS = obj({
    "_id": OID, "orderNumber": s(12, r"^NM2-[0-9]{6}$"), "customerId": OID, "customerRef": s(8),
    "billing": obj({"name": s(120), "email": s(254), "emailLower": s(254)}, ["email"], closed=False),
    "status": {"enum": ["processing", "shipped", "delivered", "cancelled"]}, "placedAt": DATE,
    "totals": obj({k: INT for k in ("subtotalCents", "discountCents", "shippingCents", "taxCents", "totalCents")}, closed=False),
    "couponId": OID, "payment": obj({"method": {"enum": ["card", "giftcard"]}}, ["method"], closed=False),
    "storeId": s(8), "channel": {"enum": ["web", "mobile", "store", "marketplace"]}, "affiliateId": OID,
    "itemNames": {"bsonType": "array", "items": STR}, "searchText": s(2000),
}, ["_id", "orderNumber", "customerId", "status", "placedAt", "totals"], closed=False)

ORDER_ITEMS = obj({"orderId": OID, "productId": OID, "qty": INT, "unitPriceCents": INT, "unitCostCents": INT,
                   "lineTotalCents": INT, "placedAt": DATE}, ["orderId", "productId", "qty", "lineTotalCents"], closed=False)
REVIEWS = obj({"productId": OID, "userId": OID, "rating": {"bsonType": ["int", "long"], "minimum": 1, "maximum": 5},
               "title": s(120), "body": s(2000)}, ["productId", "rating"], closed=False)
LICENSES = obj({"key": s(19, r"^NXS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$"), "productId": OID, "ownerId": OID},
               ["key", "productId", "ownerId"], closed=False)
COMMISSIONS = obj({"affiliateId": OID, "period": s(7, r"^[0-9]{4}-[0-9]{2}$"), "amountCents": INT,
                   "status": {"enum": ["approved", "paid", "pending", "reversed"]}}, ["affiliateId", "period", "amountCents", "status"], closed=False)
PAYOUTS = obj({"affiliateId": OID, "amountCents": INT, "status": {"enum": ["requested", "paid", "rejected"]}, "requestedAt": DATE},
              ["affiliateId", "amountCents", "status"], closed=False)
SIMPLE = {
    "roles": obj({"_id": STR, "name": STR}, ["_id", "name"], closed=False),
    "categories": obj({"_id": STR, "name": STR, "active": BOOL}, ["_id", "name"], closed=False),
    "stores": obj({"_id": STR, "name": STR, "region": {"enum": REGIONS}}, ["_id", "name"], closed=False),
    "addresses": obj({"userId": OID, "line1": s(200), "city": s(80)}, ["userId", "line1"], closed=False),
    "inventory": obj({"productId": OID, "storeId": STR, "onHand": INT}, ["productId", "storeId", "onHand"], closed=False),
    "support_tickets": obj({"number": s(12, r"^T-[0-9]{6}$"), "customerId": OID, "subject": s(200)}, ["number", "customerId", "subject"], closed=False),
    "report_configs": obj({"ownerId": OID, "name": s(80), "report": {"enum": ["sales", "inventory", "commissions"]}}, ["ownerId", "name", "report"], closed=False),
    "audit_logs": obj({"at": DATE, "action": s(80)}, ["at", "action"], closed=False),
    "affiliates": obj({"name": s(120), "rate": NUM}, ["name", "rate"], closed=False),
}

VALIDATORS = {
    "users": USERS, "products": PRODUCTS, "coupons": COUPONS, "saved_searches": SAVED_SEARCHES,
    "gift_cards": GIFT_CARDS, "orders": ORDERS, "order_items": ORDER_ITEMS, "reviews": REVIEWS,
    "licenses": LICENSES, "commissions": COMMISSIONS, "payouts": PAYOUTS, **SIMPLE,
}
# Collections without a strict validator: written by the application's own machinery.
PLAIN = ["sessions", "login_codes", "notifications", "outbound_mail"]

INDEXES = {
    "users": [IndexModel([("emailLower", ASCENDING)], unique=True),
              IndexModel([("username", ASCENDING)], unique=True, partialFilterExpression={"username": {"$type": "string"}}),
              IndexModel([("type", ASCENDING), ("region", ASCENDING), ("name.last", ASCENDING)]),
              IndexModel([("customerRef", ASCENDING)])],
    "products": [IndexModel([("sku", ASCENDING)], unique=True), IndexModel([("slug", ASCENDING)], unique=True),
                 IndexModel([("status", ASCENDING), ("audience", ASCENDING), ("categoryId", ASCENDING)]),
                 IndexModel([("name", TEXT), ("description", TEXT)], name="product_text")],
    "orders": [IndexModel([("orderNumber", ASCENDING)], unique=True),
               IndexModel([("customerId", ASCENDING), ("placedAt", DESCENDING)]),
               IndexModel([("storeId", ASCENDING), ("placedAt", DESCENDING)])],
    "order_items": [IndexModel([("storeId", ASCENDING), ("placedAt", ASCENDING)]), IndexModel([("productId", ASCENDING)])],
    "reviews": [IndexModel([("productId", ASCENDING), ("status", ASCENDING), ("createdAt", DESCENDING)])],
    "inventory": [IndexModel([("productId", ASCENDING), ("storeId", ASCENDING)], unique=True)],
    "coupons": [IndexModel([("code", ASCENDING)], unique=True)],
    "gift_cards": [IndexModel([("code", ASCENDING)], unique=True)],
    "licenses": [IndexModel([("key", ASCENDING)], unique=True)],
    "support_tickets": [IndexModel([("number", ASCENDING)], unique=True), IndexModel([("customerId", ASCENDING)])],
    "saved_searches": [IndexModel([("userId", ASCENDING)])],
    "commissions": [IndexModel([("affiliateId", ASCENDING), ("period", ASCENDING)])],
    "audit_logs": [IndexModel([("at", DESCENDING)]), IndexModel([("action", ASCENDING), ("at", DESCENDING)])],
    "sessions": [IndexModel([("expiresAt", ASCENDING)], expireAfterSeconds=0)],
    "login_codes": [IndexModel([("expiresAt", ASCENDING)], expireAfterSeconds=0), IndexModel([("email", ASCENDING), ("used", ASCENDING)])],
    "notifications": [IndexModel([("userId", ASCENDING), ("createdAt", DESCENDING)])],
    "outbound_mail": [IndexModel([("to", ASCENDING), ("sentAt", DESCENDING)])],
    "shipments": [IndexModel([("trackingNumber", ASCENDING)], unique=True), IndexModel([("carrier", ASCENDING)])],
    "partners": [IndexModel([("username", ASCENDING)], unique=True)],
    "devices": [IndexModel([("userId", ASCENDING)])],
    "price_lists": [IndexModel([("code", ASCENDING)], unique=True)],
}


def create_collections(db) -> None:
    for name, schema in VALIDATORS.items():
        db.create_collection(name, validator={"$jsonSchema": schema}, validationLevel="strict", validationAction="error")
    for name in PLAIN:
        db.create_collection(name)
    for name, models in INDEXES.items():
        db[name].create_indexes(models)
