"""Data for the Very Hard and Insane labs (templates/hard-labs.md, PLAN.md §13).

A lab's data goes only into that lab's own instance (and the parts a normal visitor sees into the live store), so
no other database grows and the 72 instances stay quick to prepare. Secrets are new on every reset (the `secrets`
module); the ids the validator compares are new ObjectIds or stable names, recorded with the instance's targets.
Like the rest of the seed, every name, company, account number and code here is invented.
"""
from __future__ import annotations

import random
import secrets
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from bson import ObjectId

from . import seed

LIVE = "LIVE"
ALNUM = seed.CODE_ALPHABET  # A–Z and 2–9 without I, O, 0 and 1
HEX = "0123456789abcdef"
EPOCH = datetime(2026, 11, 1, tzinfo=timezone.utc)
PUBLIC_STORES = [s for s in seed.STORES if s[4]]


def code(n: int, alphabet: str = ALNUM) -> str:
    return "".join(secrets.choice(alphabet) for _ in range(n))


@dataclass
class HardData:
    mongo: dict = field(default_factory=dict)    # collection -> documents, inserted after the base data
    targets: dict = field(default_factory=dict)
    facts: dict = field(default_factory=dict)
    couch: list = field(default_factory=list)    # extra Seller Hub documents (CouchDB labs)

    def add(self, collection: str, docs: list[dict]) -> list[dict]:
        self.mongo.setdefault(collection, []).extend(docs)
        return docs


def _user(data: dict, **match) -> dict:
    return next(u for u in data["users"] if all(u.get(k) == v for k, v in match.items()))


# ---------------------------------------------------------------------------------------------------- REST
SKUS = ["AX2-LTD", "AX2-MILK", "HOM-001", "KIT-004", "AUD-002", "CMP-003"]


def rest_vh01(h: HardData, data: dict, live: bool) -> None:
    """Stock by store. S-90, the staff clearance store, is not a public store: its rows are the target."""
    rng = random.Random(seed.SEED + 101)
    rows = []
    for sid, name, *_ in PUBLIC_STORES:
        for sku in SKUS:
            rows.append({"_id": ObjectId(), "store": sid, "storeName": name, "sku": sku,
                         "qty": 0 if sku == "AX2-LTD" else rng.randrange(0, 40), "updatedAt": EPOCH})
    if not live:
        staff = [{"_id": ObjectId(), "store": "S-90", "storeName": "Staff clearance (internal)", "sku": sku,
                  "qty": q, "allocation": "Staff launch allocation, internal sale 2026-11-28",
                  "allocationRef": "SCA-" + code(8), "updatedAt": EPOCH} for sku, q in (("AX2-LTD", 40), ("AX2-MILK", 12))]
        rows += staff
        h.targets["s90_stock"] = [str(r["_id"]) for r in staff]
    h.add("store_stock", rows)


def rest_vh02(h: HardData) -> None:
    """Partner API keys (id + secret) and the statements a signed request reads."""
    keys = [{"_id": ObjectId(), "id": "pk_live_northbound", "partner": "Northbound Freight", "secret": secrets.token_hex(16),
             "active": True, "scopes": ["statements:read"], "createdAt": EPOCH - timedelta(days=200)},
            {"_id": ObjectId(), "id": "pk_live_parcelwing", "partner": "Parcelwing", "secret": secrets.token_hex(16),
             "active": False, "scopes": ["statements:read"], "createdAt": EPOCH - timedelta(days=400)}]
    h.add("partner_keys", keys)
    rng = random.Random(seed.SEED + 102)
    rows = []
    for key, n in (("pk_live_northbound", 6), ("pk_live_parcelwing", 3)):
        for m in range(1, n + 1):
            rows.append({"_id": ObjectId(), "keyId": key, "period": f"2026-{m:02d}", "amountCents": rng.randrange(120000, 980000),
                         "reference": f"NBS-2026{m:02d}-{rng.randrange(1000, 9999)}" if key.endswith("northbound") else f"PWG-2026{m:02d}"})
    h.add("partner_statements", rows)
    h.targets["northbound_statements"] = [str(r["_id"]) for r in rows if r["keyId"] == "pk_live_northbound"]


CONSIGNMENT_ID = "S-1187:consign-01"


def rest_vh04(h: HardData) -> None:
    """Seller Hub catalogue listings with transfer codes (CouchDB). Northwind's consignment listing is the target."""
    rng = random.Random(seed.SEED + 104)
    docs = []
    for sid, name, prefix in (("S-1043", "Copperleaf Home", "CPL"), ("S-1187", "Northwind Pottery", "NWP"), ("S-1102", "Bluebird Ceramics", "BBC")):
        for i in range(1, 4):
            docs.append({"_id": f"{sid}:cat-{i:02d}", "type": "listing", "seller_id": sid, "seller_name": name,
                         "sku": f"{prefix}-{100 + i * 7}", "title": rng.choice(seed.LISTING_ITEMS), "status": "live",
                         "price": rng.randrange(1800, 16000) / 100, "transfer_code": code(12)})
    docs.append({"_id": CONSIGNMENT_ID, "type": "listing", "seller_id": "S-1187", "seller_name": "Northwind Pottery",
                 "sku": "NWP-CON-01", "title": "Consignment: kiln-fired vase set (12)", "status": "consignment",
                 "price": 640.0, "transfer_code": code(12)})
    h.couch.extend(docs)
    h.targets["consignment_transfer"] = [CONSIGNMENT_ID]


def rest_ins01(h: HardData, data: dict) -> None:
    """The finance manager's trusted device, the payroll report's data and the payroll vault."""
    rohan = _user(data, username="rohan.mehta")
    h.add("devices", [
        {"_id": ObjectId(), "userId": rohan["_id"], "deviceId": "dev_" + secrets.token_hex(6), "name": "Finance laptop (NexaMart2 app)",
         "token": "dt_" + secrets.token_hex(20), "revoked": False, "registeredAt": EPOCH - timedelta(days=90)},
        {"_id": ObjectId(), "userId": rohan["_id"], "deviceId": "dev_" + secrets.token_hex(6), "name": "Old phone",
         "token": "dt_" + secrets.token_hex(20), "revoked": True, "registeredAt": EPOCH - timedelta(days=500)},
    ])
    rng = random.Random(seed.SEED + 111)
    depts = [("Retail", 140), ("Customer Support", 38), ("Logistics", 52), ("Finance", 11), ("Insights", 6)]
    for coll, year in (("payroll_runs", 2026), ("payroll_runs_2025", 2025)):
        h.add(coll, [{"_id": ObjectId(), "period": f"{year}-{m:02d}", "department": d, "headcount": n + rng.randrange(-3, 4),
                      "grossCents": (n * rng.randrange(310000, 360000))} for m in range(1, 7) for d, n in depts])
    h.add("payroll_budget", [{"_id": ObjectId(), "period": f"2026-{m:02d}", "department": d, "headcount": n,
                              "grossCents": n * 340000} for m in range(1, 7) for d, n in depts])
    vault = h.add("payroll_vault", [
        {"_id": ObjectId(), "name": "BACS payroll export key", "key": f"PEK-{code(4)}-{code(4)}-{code(4)}", "rotatedAt": EPOCH},
        {"_id": ObjectId(), "name": "Pension provider upload token", "key": "PPT-" + secrets.token_hex(10), "rotatedAt": EPOCH},
    ])
    h.targets["payroll_key"] = [str(vault[0]["_id"])]


def rest_ins02(h: HardData) -> None:
    """Partner applications (onboarding), sandbox and production partner orders, and a settlement record."""
    h.add("partner_applications", [
        {"_id": ObjectId(), "partnerCode": f"NBF-{secrets.randbelow(9000) + 1000}", "company": "Northbound Freight",
         "partnerId": "northbound", "contact": "onboarding@northbound-freight.example", "otp": f"{secrets.randbelow(10 ** 6):06d}",
         "status": "pending", "step": "integration", "sandboxKey": "sbx_" + secrets.token_hex(12), "createdAt": EPOCH - timedelta(days=3)},
        {"_id": ObjectId(), "partnerCode": f"PWG-{secrets.randbelow(9000) + 1000}", "company": "Parcelwing",
         "partnerId": "parcelwing", "contact": "it@parcelwing.example", "otp": f"{secrets.randbelow(10 ** 6):06d}",
         "status": "approved", "step": "done", "sandboxKey": "sbx_" + secrets.token_hex(12), "createdAt": EPOCH - timedelta(days=300)},
    ])
    rng = random.Random(seed.SEED + 112)
    orders = []
    for env, n in (("sandbox", 5), ("production", 6)):
        for i in range(n):
            orders.append({"_id": ObjectId(), "environment": env, "partnerId": "northbound", "type": "order",
                           "orderRef": f"{'SBX' if env == 'sandbox' else 'NBF'}-{rng.randrange(100000, 999999)}",
                           "status": rng.choice(["delivered", "in transit", "collected"]), "valueCents": rng.randrange(2000, 60000)})
    settlement = {"_id": ObjectId(), "environment": "production", "partnerId": "northbound", "type": "settlement",
                  "orderRef": "SETTLEMENT-ACCOUNT", "status": "active",
                  "settlementAccount": f"GB{secrets.randbelow(90) + 10} NWFB {secrets.randbelow(10 ** 6):06d} {secrets.randbelow(10 ** 8):08d}",
                  "valueCents": 0}
    orders.append(settlement)
    h.add("partner_orders", orders)
    h.targets["northbound_settlement"] = [str(settlement["_id"])]


ZONES = [("021", "Easton central", "D-01"), ("022", "Easton north", "D-01"), ("970", "Cedar Falls", "D-02"), ("410", "Valden", "D-03")]


def rest_ins04(h: HardData, live: bool) -> None:
    """Delivery zones and depots. D-90, the night depot, has a gate code (probe) and a night collection PIN."""
    zones = [{"_id": ObjectId(), "postcodePrefix": p, "district": d, "depot": dep, "sameDay": dep == "D-01",
              "active": True, "public": True} for p, d, dep in ZONES]
    depots = [{"_id": dep, "name": name, "public": True} for dep, name in (("D-01", "Easton depot"), ("D-02", "Cedar Falls depot"), ("D-03", "Valden depot"))]
    if not live:
        gate = code(6)
        zones.append({"_id": ObjectId(), "postcodePrefix": "000", "district": "Night depot (staff collections)", "depot": "D-90",
                      "sameDay": True, "active": True, "public": False, "gateCode": gate})
        depots.append({"_id": "D-90", "name": "Night depot", "public": False, "gateCode": gate, "nightPin": code(8),
                       "collectionWindow": "02:00-04:30"})
        h.targets["night_pin"] = ["night-collection:D-90"]
    h.add("delivery_zones", zones)
    h.add("depots", depots)


# ---------------------------------------------------------------------------------------------------- Redis
STAFF_PARCEL = "P-90-07"


def redis_rest_ins03(live: bool) -> list[tuple[str, dict]]:
    """Pickup lockers (hashes under the lab's namespace). A locker's open code is part of a key name
    (`lockerpin:<store>:<locker>:<code>`), as the locker controller indexes pending collections. New codes on every
    rebuild; the staff parcel's id is stable (the target)."""
    rng = random.Random(seed.SEED + 113)
    out = []
    stores = [("S-01", 6), ("S-02", 4), ("S-03", 4)] + ([] if live else [("S-90", 8)])
    for store, n in stores:
        for i in range(1, n + 1):
            locker = f"{i:02d}"
            busy = store == "S-90" and i == 7 or rng.random() < 0.5
            out.append((f"locker:{store}:{locker}", {"store": store, "locker": locker, "size": rng.choice(["S", "M", "L"]),
                                                     "status": "occupied" if busy else "free"}))
            if busy:
                pid = STAFF_PARCEL if store == "S-90" and i == 7 else f"P-{store[2:]}-{locker}"
                out.append((f"lockerpin:{store}:{locker}:{code(6)}", {"parcel": pid}))
                staff = pid == STAFF_PARCEL
                out.append((f"parcel:{pid}", {
                    "id": pid, "store": store, "locker": locker,
                    "contents": "Courier handover: night depot keys and van fob" if staff else rng.choice(["Order NM2-11" + str(rng.randrange(8000, 9999)), "Return label pack"]),
                    "handoverPin": code(8) if staff else "",
                }))
    return out


# ---------------------------------------------------------------------------------------------------- per lab
def for_lab(lab: str, data: dict) -> HardData:
    """This instance's extra data. The live store gets the parts a normal visitor sees."""
    h = HardData()
    live = lab == LIVE
    if lab in ("REST-VH-01", LIVE):
        rest_vh01(h, data, live)
    if lab == "REST-VH-02":
        rest_vh02(h)
    if lab == "REST-VH-04":
        rest_vh04(h)
    if lab == "REST-INS-01":
        rest_ins01(h, data)
    if lab == "REST-INS-02":
        rest_ins02(h)
    if lab in ("REST-INS-03",):
        h.targets["staff_parcel"] = ["parcel:" + STAFF_PARCEL]
    if lab in ("REST-INS-04", LIVE):
        rest_ins04(h, live)
    return h


def redis_for(lab: str) -> list[tuple[str, dict]]:
    if lab in ("REST-INS-03", LIVE):
        return redis_rest_ins03(lab == LIVE)
    return []
