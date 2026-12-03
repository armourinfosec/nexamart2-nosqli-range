"""Deterministic synthetic seed for NexaMart2 (PLAN.md §3.4).

Everything here comes from random.Random(SEED) and curated lists of invented names, brands and streets, so every
lab instance starts from exactly the same data. Per-reset secrets (admin password, staff coupon, corporate gift
card, target licence key, POS PIN, account number, seller API key) are NOT made here: provision.overlay() applies
them with the `secrets` module on every reset.

No real people, companies, addresses, card numbers or credentials appear. Emails use example.com/.net/.org and
nexamart2.example (RFC 2606); phone numbers use the fictional +1-555-01xx range.
"""
from __future__ import annotations

import functools
import hashlib
import pickle
import random
from datetime import datetime, timedelta, timezone

from bson import ObjectId

SEED = 20261201
EPOCH = datetime(2026, 3, 1, tzinfo=timezone.utc)
WINDOW_DAYS = 274  # 2026-03-01 .. 2026-11-30
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

LEARNER_PASSWORDS = {
    "jordan.blake@example.net": "Jordan-Shops-2026",
    "sam.ortiz": "Support-Desk-2026",
    "lee.nakamura": "Flagship-Store-2026",
    "noor.haddad": "Insights-2026",
    "partners@trailhead-media.example": "Trailhead-2026",
    "seller@copperleaf.example": "Copperleaf-2026",
}

CATEGORIES = [
    ("home", "Home & Living"), ("kitchen", "Kitchen"), ("audio", "Audio"), ("computing", "Computing"),
    ("cameras", "Cameras"), ("outdoors", "Outdoors"), ("fitness", "Fitness"), ("garden", "Garden"),
    ("toys", "Toys & Games"), ("office", "Office"), ("software", "Software"), ("gift-cards", "Gift Cards"),
]

BRANDS = {
    "home": ["Lumen & Oak", "Hearthline", "Copperleaf", "Nordhaus"],
    "kitchen": ["Aurion", "Kettle & Co", "Brightforge", "Saltmarsh"],
    "audio": ["Sonora", "Halo Audio", "Wavecrest"],
    "computing": ["Lapis", "Corewell", "Bitstream"],
    "cameras": ["Optiq", "Framewise", "Aurion"],
    "outdoors": ["Trailpeak", "Northridge", "Summit Supply"],
    "fitness": ["Pulse", "Ironleaf", "Stride"],
    "garden": ["Greenline", "Northwind Pottery", "Fernbrook"],
    "toys": ["Blockcraft", "Little Orbit", "Puzzlewood"],
    "office": ["Ergo Works", "Paperline", "Deskwell"],
    "software": ["Kestrel Soft", "Brightforge Digital"],
    "gift-cards": ["NexaMart2"],
}

NOUNS = {
    "home": ["Table Lamp", "Throw Blanket", "Floor Lamp", "Wall Mirror", "Linen Cushion", "Ceramic Vase", "Bookshelf", "Wool Rug", "Candle Set"],
    "kitchen": ["Chef Knife", "Dutch Oven", "Pour-Over Kettle", "Stand Mixer", "Cast Iron Skillet", "Burr Grinder", "Toaster", "Knife Block"],
    "audio": ["Wireless Headphones", "Bookshelf Speakers", "Soundbar", "Earbuds", "Turntable", "Portable Speaker"],
    "computing": ["Mechanical Keyboard", "27in Monitor", "USB-C Dock", "Wireless Mouse", "Laptop Stand", "External SSD 1TB"],
    "cameras": ["Mirrorless Camera", "Prime Lens 35mm", "Travel Tripod", "Camera Bag", "ND Filter Kit", "Action Camera"],
    "outdoors": ["Trail Backpack 30L", "Down Jacket", "2-Person Tent", "Camp Stove", "Headlamp", "Trekking Poles"],
    "fitness": ["Yoga Mat", "Adjustable Dumbbells", "Foam Roller", "Jump Rope", "Kettlebell 12kg", "Resistance Bands"],
    "garden": ["Planter Box", "Pruning Shears", "Hose Reel", "Terracotta Pot", "Garden Kneeler", "Watering Can"],
    "toys": ["Building Set", "Wooden Puzzle", "Plush Fox", "Marble Run", "Board Game", "Kite"],
    "office": ["Desk Organiser", "Ergonomic Chair", "Notebook A5", "Desk Lamp", "Monitor Arm", "Fountain Pen"],
    "software": ["Photo Editor", "Backup Suite", "Password Manager", "Video Studio"],
}
ADJECTIVES = ["Classic", "Studio", "Nordic", "Loft", "Coastal", "Heritage", "Modern", "Compact", "Everyday", "Pro", "Essential", "Signature"]
PRICE_RANGE = {
    "home": (1900, 34900), "kitchen": (1500, 49900), "audio": (2900, 59900), "computing": (1900, 69900),
    "cameras": (2500, 159900), "outdoors": (1500, 39900), "fitness": (900, 29900), "garden": (900, 14900),
    "toys": (900, 12900), "office": (500, 49900), "software": (2900, 19900), "gift-cards": (2500, 10000),
}

# Named products the labs and walkthroughs refer to.
SPECIAL_PRODUCTS = [
    # sku, name, category, brand, price, cost, status, audience, digital
    ("AX2-ESP", "Aurora X2 Espresso Machine", "kitchen", "Aurion", 64900, 31850, "published", "consumer", False),
    ("AX2-LTD", "Aurora X2 Limited Edition", "kitchen", "Aurion", 89900, 41200, "published", "consumer", False),
    ("AX2-MILK", "Aurora X2 Milk Frother", "kitchen", "Aurion", 8900, 3100, "published", "consumer", False),
    ("NXS-PRO", "NexaStudio Pro (1-year licence)", "software", "Kestrel Soft", 29900, 4200, "published", "consumer", True),
    ("UPC-LNT", "Lantern Lamp Pro", "home", "Lumen & Oak", 12900, 5100, "upcoming", "consumer", False),
    ("UPC-LAM", "Lamplight Reading Lamp", "home", "Hearthline", 7900, 2900, "upcoming", "consumer", False),
    ("UPC-LAP", "Lapis 14 Ultrabook", "computing", "Lapis", 129900, 81000, "upcoming", "consumer", False),
    ("UPC-SKY", "Skyline Drone X", "cameras", "Optiq", 89900, 52000, "upcoming", "consumer", False),
    ("UPC-HLO", "Halo Smart Speaker 2", "audio", "Halo Audio", 14900, 6200, "upcoming", "consumer", False),
    ("UPC-TRL", "Trailpeak 3P Tent", "outdoors", "Trailpeak", 34900, 15500, "upcoming", "consumer", False),
    ("UPC-PLS", "Pulse Rower S", "fitness", "Pulse", 79900, 41000, "upcoming", "consumer", False),
    ("UPC-KTL", "Kettle One Gooseneck", "kitchen", "Kettle & Co", 9900, 3600, "upcoming", "consumer", False),
    ("UPC-LNS", "Optiq 50mm f/1.4 Mk II", "cameras", "Optiq", 54900, 27000, "upcoming", "consumer", False),
    ("UPC-GRD", "Greenline Raised Bed XL", "garden", "Greenline", 18900, 7600, "upcoming", "consumer", False),
    ("UPC-BLD", "Blockcraft Castle Set", "toys", "Blockcraft", 11900, 4300, "upcoming", "consumer", False),
    ("UPC-DSK", "Ergo Desk Pro 2", "office", "Ergo Works", 64900, 30500, "upcoming", "consumer", False),
    ("TRD-CUP", "Espresso Cups, trade pack of 48", "kitchen", "Saltmarsh", 9600, 5400, "published", "trade", False),
    ("TRD-GRN", "Commercial Burr Grinder K10", "kitchen", "Brightforge", 119900, 74000, "published", "trade", False),
    ("TRD-LMP", "Table Lamp, trade pack of 24", "home", "Lumen & Oak", 69900, 41000, "published", "trade", False),
    ("TRD-CBL", "USB-C Cable Kit, 100 pieces", "computing", "Bitstream", 24900, 9800, "published", "trade", False),
    ("TRD-SHF", "Shelving Unit, trade set of 6", "office", "Deskwell", 89900, 51000, "published", "trade", False),
    ("TRD-TNT", "Event Shelter 6x6", "outdoors", "Summit Supply", 74900, 40100, "published", "trade", False),
    ("TRD-SPK", "Ceiling Speakers, 8-pack", "audio", "Wavecrest", 59900, 33200, "published", "trade", False),
    ("TRD-MAT", "Gym Mat Bundle of 20", "fitness", "Ironleaf", 49900, 26000, "published", "trade", False),
    ("TRD-POT", "Terracotta Pots, pallet of 50", "garden", "Northwind Pottery", 29900, 15200, "published", "trade", False),
    ("TRD-BLK", "Classroom Blocks Set", "toys", "Puzzlewood", 19900, 9100, "published", "trade", False),
]

FIRST = ["Avery", "Bianca", "Callum", "Delia", "Elias", "Farah", "Gideon", "Hana", "Isaac", "Joelle", "Kofi", "Lena",
         "Mateo", "Nadia", "Oskar", "Petra", "Quentin", "Rosa", "Silas", "Tamsin", "Umar", "Vera", "Wes", "Ximena",
         "Yusuf", "Zara", "Anouk", "Bram", "Cleo", "Dmitri", "Esme", "Finn", "Greta", "Hugo", "Ines", "Jonas", "Keira",
         "Leon", "Maren", "Nico", "Odette", "Pavel", "Rhea", "Soren", "Talia", "Viktor", "Willa", "Yara", "Zeno", "Amara"]
LAST = ["Ashdown", "Bellweather", "Carrow", "Delacroix", "Eastwood", "Fairley", "Garroway", "Holloway", "Ingram",
        "Jessop", "Kirkland", "Langford", "Marchetti", "Northcott", "Oyelaran", "Pemberton", "Quaile", "Rowntree",
        "Sallis", "Thackeray", "Underhill", "Varga", "Whitlock", "Yardley", "Zielinski", "Abernethy", "Brightwell",
        "Calloway", "Dunmore", "Eckhart", "Fenwick", "Galloway", "Hartigan", "Iverson", "Kettering", "Lindqvist",
        "Merriweather", "Nakashima", "Okonkwo", "Penhallow", "Radcliffe", "Stanhope", "Tremaine", "Vasquez"]
STREETS = ["Juniper Lane", "Harbour Row", "Maple Terrace", "Old Mill Road", "Quarry Street", "Lantern Way",
           "Kingfisher Close", "Orchard Rise", "Station Parade", "Willow Bank", "Copper Street", "Foundry Lane"]
REGION_CITIES = {
    "NA-East": [("Easton", "NY", "US"), ("Brookfield", "MA", "US"), ("Port Avery", "ME", "US")],
    "NA-West": [("Cedar Falls", "WA", "US"), ("San Lorenzo", "CA", "US"), ("Redrock", "AZ", "US")],
    "EU": [("Valden", "NL", "NL"), ("Mirecourt", "BE", "BE"), ("Halsted", "DK", "DK")],
    "APAC": [("Kowhai Bay", "AKL", "NZ"), ("Brightwater", "NSW", "AU"), ("Seaview", "SG", "SG")],
    "KEY": [("Easton", "NY", "US"), ("Valden", "NL", "NL")],
}
STORES = [
    ("S-01", "Downtown Flagship", "NA-East", "Easton", True),
    ("S-02", "Riverside", "NA-West", "Cedar Falls", True),
    ("S-03", "Harbourfront", "EU", "Valden", True),
    ("S-04", "Lakeside Outlet", "NA-East", "Brookfield", True),
    ("S-05", "Pacific Mall", "APAC", "Kowhai Bay", True),
    ("S-06", "Key Accounts Desk", "KEY", "Easton", False),
]
REGION_STORE = {"NA-East": "S-01", "NA-West": "S-02", "EU": "S-03", "APAC": "S-05", "KEY": "S-06"}

ROLES = [
    ("customer", "Customer", ["shop"]),
    ("seller", "Marketplace seller", ["seller.hub"]),
    ("affiliate", "Affiliate partner", ["partners.portal"]),
    ("support_agent", "Support agent", ["admin.customers", "admin.tickets"]),
    ("store_manager", "Store manager", ["admin.reports", "admin.inventory"]),
    ("store_associate", "Store associate", ["pos"]),
    ("analyst", "Analyst", ["admin.analytics"]),
    ("finance_manager", "Finance manager", ["admin.orders", "admin.payouts", "admin.reports"]),
    ("catalog_manager", "Catalogue manager", ["admin.products", "admin.inventory"]),
    ("inventory_manager", "Inventory manager", ["admin.inventory"]),
    ("marketing_manager", "Marketing manager", ["admin.coupons"]),
    ("administrator", "Administrator", ["*"]),
]

# username, first, last, roles, team, region, store, password(None = unknown random)
STAFF = [
    ("priya.raman", "Priya", "Raman", ["catalog_manager"], "Catalogue", None, None, None),
    ("aisha.khan", "Aisha", "Khan", ["catalog_manager"], "Catalogue", None, None, None),
    ("luis.ortega", "Luis", "Ortega", ["inventory_manager"], "Inventory", None, None, None),
    ("grace.lin", "Grace", "Lin", ["marketing_manager"], "Marketing", None, None, None),
    ("elena.voss", "Elena", "Voss", ["support_agent"], "Customer Support", "NA-East", None, None),
    ("sam.ortiz", "Sam", "Ortiz", ["support_agent"], "Customer Support", "EU", None, "Support-Desk-2026"),
    ("ben.adler", "Ben", "Adler", ["support_agent"], "Customer Support", "APAC", None, None),
    ("dana.okafor", "Dana", "Okafor", ["support_agent"], "Customer Support", "NA-West", None, None),
    ("tom.becker", "Tom", "Becker", ["store_manager"], "Retail", "NA-West", "S-02", None),
    ("lee.nakamura", "Lee", "Nakamura", ["store_manager"], "Retail", "NA-East", "S-01", "Flagship-Store-2026"),
    ("noor.haddad", "Noor", "Haddad", ["analyst"], "Insights", None, None, "Insights-2026"),
    ("mara.quinn", "Mara", "Quinn", ["store_associate"], "Retail", "NA-East", "S-01", None),
    ("rohan.mehta", "Rohan", "Mehta", ["finance_manager"], "Finance", None, None, None),
    ("administrator", "Morgan", "Hale", ["administrator"], "Leadership", None, None, None),
]

PUBLIC_COUPONS = [
    ("WELCOME10", "10% off your first order", "percent", 10, "public"),
    ("FREESHIP26", "Free standard shipping", "shipping", 0, "public"),
    ("HOME15", "15% off home and living", "percent", 15, "public"),
    ("AUDIO20", "20% off audio", "percent", 20, "public"),
    ("AUTUMN25", "$25 off orders over $150", "fixed", 2500, "public"),
]


def _oid(rng: random.Random) -> ObjectId:
    return ObjectId(rng.getrandbits(96).to_bytes(12, "big"))


def _code(rng: random.Random, n: int) -> str:
    return "".join(rng.choice(CODE_ALPHABET) for _ in range(n))


def scrypt_hash(password: str, salt: bytes | None = None) -> str:
    """scrypt$N$r$p$salt$hash, the format the shop verifies with crypto.scrypt."""
    import base64
    import os
    salt = salt or os.urandom(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1, dklen=32)
    return "scrypt$16384$8$1$%s$%s" % (base64.b64encode(salt).decode(), base64.b64encode(dk).decode())


def digest(username: str, password: str) -> str:
    """The legacy back office's client-side digest: SHA-256 of 'username:password' (AUTH-02)."""
    return hashlib.sha256(f"{username}:{password}".encode()).hexdigest()


def _day(rng: random.Random) -> datetime:
    return EPOCH + timedelta(days=rng.randrange(WINDOW_DAYS), minutes=rng.randrange(24 * 60))


@functools.lru_cache(maxsize=1)
def _base() -> dict:
    """Build the whole dataset once; base() hands out deep copies."""
    rng = random.Random(SEED)
    d: dict[str, list] = {k: [] for k in (
        "roles", "categories", "stores", "products", "users", "addresses", "inventory", "orders", "order_items",
        "reviews", "coupons", "gift_cards", "licenses", "support_tickets", "saved_searches", "report_configs",
        "audit_logs", "affiliates", "commissions", "payouts", "notifications")}
    named: dict[str, object] = {}

    for rid, name, perms in ROLES:
        d["roles"].append({"_id": rid, "name": name, "permissions": perms})
    for i, (cid, name) in enumerate(CATEGORIES):
        d["categories"].append({"_id": cid, "name": name, "parentId": None, "sort": i + 1, "active": True})
    for sid, name, region, city, public in STORES:
        d["stores"].append({"_id": sid, "name": name, "region": region, "city": city, "public": public})

    # ---------------------------------------------------------------- products
    def product(sku, name, cat, brand, price, cost, status, audience, digital_):
        launch = None
        if status == "upcoming":
            launch = datetime(2027, 1, 1, tzinfo=timezone.utc) + timedelta(days=rng.randrange(150))
        doc = {
            "_id": _oid(rng), "sku": sku, "slug": "".join(c if c.isalnum() else "-" for c in name.lower()).strip("-").replace("--", "-") + "-" + sku.lower(),
            "name": name, "nameLower": name.lower(), "brand": brand, "categoryId": cat,
            "description": f"{name} by {brand}. Designed for everyday use and backed by the NexaMart2 two-year warranty.",
            "priceCents": int(price), "currency": "USD", "status": status, "audience": audience, "launchAt": launch,
            "tags": [cat, brand.lower().replace(" ", "-")] + (["digital"] if digital_ else []),
            "rating": {"avg": round(rng.uniform(3.4, 4.9), 1), "count": rng.randrange(4, 220)},
            "digital": bool(digital_),
            "supplier": {"name": f"{brand} Supply Ltd", "unitCostCents": int(cost),
                         "terms": rng.choice(["Net 30", "Net 45", "Net 60", "2/10 Net 30"])},
            "art": {"seed": rng.randrange(1, 10**6), "palette": rng.randrange(0, 8)},
            "createdAt": EPOCH - timedelta(days=rng.randrange(30, 400)),
        }
        d["products"].append(doc)
        return doc

    for spec in SPECIAL_PRODUCTS:
        named["product:" + spec[0]] = product(*spec)
    used = {p["name"] for p in d["products"]}
    counters: dict[str, int] = {}
    cats = [c for c, _ in CATEGORIES if c != "gift-cards"]
    while sum(1 for p in d["products"] if p["status"] == "published" and p["audience"] == "consumer") < 146:
        cat = cats[len(d["products"]) % len(cats)]
        brand = rng.choice(BRANDS[cat])
        name = f"{brand} {rng.choice(ADJECTIVES)} {rng.choice(NOUNS[cat])}"
        if name in used:
            continue
        used.add(name)
        counters[cat] = counters.get(cat, 0) + 1
        lo, hi = PRICE_RANGE[cat]
        price = rng.randrange(lo, hi) // 100 * 100 + 99
        product(f"{cat[:3].upper()}-{counters[cat]:03d}", name, cat, brand, price, int(price * rng.uniform(0.38, 0.62)),
                "published", "consumer", cat == "software")
    for amount in (2500, 5000, 10000):
        product(f"GFT-{amount // 100:03d}", f"NexaMart2 Gift Card ${amount // 100}", "gift-cards", "NexaMart2", amount, amount,
                "published", "consumer", True)
    archived = 0
    while archived < 8:
        cat = rng.choice(cats)
        name = f"{rng.choice(BRANDS[cat])} {rng.choice(NOUNS[cat])} (previous model)"
        if name in used:
            continue
        used.add(name)
        archived += 1
        lo, hi = PRICE_RANGE[cat]
        price = rng.randrange(lo, hi) // 100 * 100 + 99
        product(f"ARC-{archived:03d}", name, cat, rng.choice(BRANDS[cat]), price, int(price * 0.5), "archived", "consumer", False)

    sellable = [p for p in d["products"] if p["status"] == "published" and p["audience"] == "consumer" and p["categoryId"] != "gift-cards"]

    # ---------------------------------------------------------------- users
    pool = [scrypt_hash("unknown-" + _code(rng, 16), salt=rng.getrandbits(128).to_bytes(16, "big")) for _ in range(16)]

    def customer(first, last, email, region, tier="standard", company=None, roles=("customer",), password=None, **extra):
        uid = _oid(rng)
        city, state, country = rng.choice(REGION_CITIES[region])
        doc = {
            "_id": uid, "type": "customer", "email": email, "emailLower": email.lower(),
            "passwordHash": scrypt_hash(password, salt=rng.getrandbits(128).to_bytes(16, "big")) if password else rng.choice(pool),
            "name": {"first": first, "last": last}, "roles": list(roles), "region": region, "tier": tier,
            "status": "active", "customerRef": f"C-{100000 + len(d['users']) + rng.randrange(1, 9):06d}",
            "accountNumber": f"{rng.randrange(1000, 9999)}-{rng.randrange(1000, 9999)}",
            "phone": f"+1-555-01{rng.randrange(10, 99)}", "city": city,
            "createdAt": EPOCH - timedelta(days=rng.randrange(20, 900)), "lastLoginAt": _day(rng),
            "preferences": {"favouriteCategory": "", "favouriteBrand": "", "marketingOptIn": rng.random() < 0.4},
            "loyalty": {"points": rng.randrange(0, 5000)},
        }
        if company:
            doc["company"] = company
        doc.update(extra)
        d["users"].append(doc)
        lines = 2 if rng.random() < 0.4 else 1
        for n in range(lines):
            d["addresses"].append({
                "_id": _oid(rng), "userId": uid, "label": "Home" if n == 0 else "Work",
                "line1": f"{rng.randrange(2, 240)} {rng.choice(STREETS)}", "city": city, "region": state,
                "postalCode": f"{rng.randrange(10000, 99999)}", "country": country, "phone": doc["phone"], "isDefault": n == 0,
            })
        return doc

    named["jordan"] = customer("Jordan", "Blake", "jordan.blake@example.net", "EU", tier="plus",
                               password=LEARNER_PASSWORDS["jordan.blake@example.net"], customerRef="C-104233")
    named["dalia"] = customer("Dalia", "Ferreira", "dalia.ferreira@example.org", "NA-West", tier="gold")
    named["margaret"] = customer("Margaret", "Ellison-Vance", "margaret.ellison-vance@example.org", "KEY",
                                 tier="enterprise", company="Ellison-Vance Holdings")
    named["harbor"] = customer("Nadia", "Harbor", "nadia.harbor@example.com", "NA-East", tier="enterprise",
                               company="Harbor & Finch Events")
    named["kestrel"] = customer("Owen", "Hart", "owen.hart@example.com", "EU", tier="enterprise", company="Kestrel Analytics")
    named["seller"] = customer("Ruth", "Calder", "seller@copperleaf.example", "NA-East", tier="plus", company="Copperleaf Home",
                               roles=("customer", "seller"), password=LEARNER_PASSWORDS["seller@copperleaf.example"],
                               sellerId="S-1043")
    named["affiliate"] = customer("Ivo", "Marsh", "partners@trailhead-media.example", "NA-West", company="Trailhead Media",
                                  roles=("customer", "affiliate"), password=LEARNER_PASSWORDS["partners@trailhead-media.example"])
    key_companies = ["Northgate Logistics", "Bramble & Co Interiors", "Solent Hospitality", "Meridian Clinics", "Arcadia Schools"]
    for company in key_companies:
        first, last = rng.choice(FIRST), rng.choice(LAST)
        customer(first, last, f"{first.lower()}.{last.lower()}@example.org", "KEY", tier="enterprise", company=company)
    regions = ["NA-East", "NA-West", "EU", "APAC"]
    seen = {u["emailLower"] for u in d["users"]}
    while len(d["users"]) < 320:
        first, last = rng.choice(FIRST), rng.choice(LAST)
        email = f"{first.lower()}.{last.lower()}{rng.randrange(1, 99)}@example.{rng.choice(['com', 'net', 'org'])}"
        if email in seen:
            continue
        seen.add(email)
        customer(first, last, email, rng.choice(regions), tier=rng.choice(["standard"] * 6 + ["plus"] * 3 + ["gold"]))
    refs = set()
    for u in d["users"]:  # keep customer refs unique
        while u["customerRef"] in refs:
            u["customerRef"] = f"C-{100000 + rng.randrange(1, 899999):06d}"
        refs.add(u["customerRef"])

    for username, first, last, roles, team, region, store, password in STAFF:
        email = "admin@nexamart2.example" if username == "administrator" else f"{username}@nexamart2.example"
        pw = password or ("unknown-" + _code(rng, 18))
        doc = {
            "_id": _oid(rng), "type": "staff", "username": username, "email": email, "emailLower": email,
            "passwordHash": scrypt_hash(pw, salt=rng.getrandbits(128).to_bytes(16, "big")) if password else rng.choice(pool),
            "legacy": {"passwordDigest": digest(username, pw)},
            "name": {"first": first, "last": last}, "roles": roles, "team": team, "status": "active",
            "createdAt": EPOCH - timedelta(days=rng.randrange(200, 1500)), "lastLoginAt": _day(rng),
        }
        if region:
            doc["region"] = region
        if store:
            doc["storeId"] = store
        if username == "mara.quinn":
            doc["pos"] = {"username": "mara.quinn", "pin": "000000", "pinHash": "", "failedAttempts": 0}
        if username == "administrator":
            doc["apiKeys"] = [{"id": "key_ops_1", "prefix": "nm2_live_", "keyHash": "", "scopes": ["orders:read", "catalog:write"]}]
        d["users"].append(doc)
        named["staff:" + username] = doc
    named["admin"] = named["staff:administrator"]
    named["mara"] = named["staff:mara.quinn"]

    customers = [u for u in d["users"] if u["type"] == "customer"]

    # ---------------------------------------------------------------- affiliates
    aff_names = ["Trailhead Media", "Kitchen Table Reviews", "Gearlist Weekly", "The Lamp Post", "Pixel & Pine",
                 "Homebody Journal", "Fit at Forty", "Garden Notes", "Tiny Builders", "Desk Setup Daily",
                 "Coffee Sketches", "Audio Bench", "Shutter Lane", "Outdoor Ledger", "Byte Sized Tech",
                 "Toybox Picks", "Office Hours Blog", "Green Thumb Digest", "Brew Theory", "Sound Notes"]
    for i, name in enumerate(aff_names):
        user_id = named["affiliate"]["_id"] if i == 0 else None
        a = {"_id": _oid(rng), "name": name, "userId": user_id, "rate": 0.05 if i else 0.06, "code": f"AFF{100 + i}"}
        d["affiliates"].append(a)
    named["trailhead"] = d["affiliates"][0]
    named["affiliate"]["affiliateId"] = named["trailhead"]["_id"]

    # ---------------------------------------------------------------- orders and items
    def order(cust, placed, items, store=None, channel=None, number=None, affiliate=None, licence_keys=None):
        oid = _oid(rng)
        channel = channel or rng.choices(["web", "mobile", "store", "marketplace"], [55, 25, 15, 5])[0]
        store = store or (rng.choice(["S-01", "S-02", "S-03", "S-04", "S-05"]) if channel == "store" else REGION_STORE[cust["region"]])
        subtotal = sum(p["priceCents"] * q for p, q in items)
        shipping = 0 if subtotal > 5000 or channel == "store" else 599
        tax = int(subtotal * 0.08)
        number = number or f"NM2-{118001 + len(d['orders']):06d}"
        keys = list(licence_keys or [])
        for p, q in items:
            if p["digital"] and p["categoryId"] == "software" and not licence_keys:
                keys += [f"NXS-{_code(rng, 4)}-{_code(rng, 4)}-{_code(rng, 4)}" for _ in range(q)]
        names = [p["name"] for p, _ in items]
        doc = {
            "_id": oid, "orderNumber": number, "customerId": cust["_id"], "customerRef": cust["customerRef"],
            "billing": {"name": f"{cust['name']['first']} {cust['name']['last']}", "email": cust["email"], "emailLower": cust["emailLower"]},
            "status": rng.choices(["delivered", "shipped", "processing", "cancelled"], [70, 15, 10, 5])[0],
            "placedAt": placed,
            "totals": {"subtotalCents": subtotal, "discountCents": 0, "shippingCents": shipping, "taxCents": tax,
                       "totalCents": subtotal + shipping + tax},
            "payment": {"method": "card", "last4": f"{rng.randrange(0, 9999):04d}"},
            "storeId": store, "channel": channel, "itemNames": names,
            "searchText": (number + " " + " ".join(names)).lower(),
            "fulfilment": {"tracking": f"1Z{_code(rng, 10)}", "licenseKeys": keys},
        }
        if affiliate:
            doc["affiliateId"] = affiliate["_id"]
        d["orders"].append(doc)
        for p, q in items:
            d["order_items"].append({
                "_id": _oid(rng), "orderId": oid, "productId": p["_id"], "sku": p["sku"], "name": p["name"],
                "categoryId": p["categoryId"], "brand": p["brand"], "channel": channel, "storeId": store, "qty": q,
                "unitPriceCents": p["priceCents"], "unitCostCents": p["supplier"]["unitCostCents"],
                "lineTotalCents": p["priceCents"] * q, "placedAt": placed,
            })
        for k in keys:
            lic_product = next(p for p, _ in items if p["digital"] and p["categoryId"] == "software")
            d["licenses"].append({"_id": _oid(rng), "key": k, "productId": lic_product["_id"], "orderId": oid,
                                  "ownerId": cust["_id"], "activatedAt": placed})
        if affiliate:
            d["commissions"].append({
                "_id": _oid(rng), "affiliateId": affiliate["_id"], "orderId": oid, "period": placed.strftime("%Y-%m"),
                "amountCents": int(doc["totals"]["subtotalCents"] * affiliate["rate"]),
                "status": rng.choices(["approved", "paid", "pending"], [55, 35, 10])[0],
            })
        return doc

    dates = sorted(_day(rng) for _ in range(1380))
    weights = [8 if c is named["jordan"] or c is named["dalia"] else (3 if c.get("company") else 1) for c in customers]
    for placed in dates:
        cust = rng.choices(customers, weights)[0]
        items = [(p, rng.choice([1, 1, 1, 2])) for p in rng.sample(sellable, rng.choice([1, 1, 2, 2, 3, 4]))]
        aff = rng.choice(d["affiliates"]) if rng.random() < 0.27 else None
        if aff is None and rng.random() < 0.05:
            aff = named["trailhead"]
        order(cust, placed, items, affiliate=aff)
    esp = named["product:AX2-ESP"]
    for k in range(8):  # the AGG-02 target sells at the flagship store
        cust = rng.choice(customers)
        order(cust, datetime(2026, 6, 3, tzinfo=timezone.utc) + timedelta(days=19 * k, hours=k), [(esp, 1)], store="S-01", channel="store")
    named["kestrel_order"] = order(named["kestrel"], datetime(2026, 10, 14, 15, 2, tzinfo=timezone.utc),
                                   [(named["product:NXS-PRO"], 1)], channel="web", number="NM2-120117",
                                   licence_keys=["NXS-0000-0000-0000"])
    named["kestrel_licence"] = d["licenses"][-1]
    for o in d["orders"]:
        o["status"] = o["status"] if o["placedAt"] < datetime(2026, 11, 20, tzinfo=timezone.utc) else "processing"

    # ---------------------------------------------------------------- payouts (history)
    for a in d["affiliates"]:
        paid = [c for c in d["commissions"] if c["affiliateId"] == a["_id"] and c["status"] == "paid"]
        periods = sorted({c["period"] for c in paid})
        for per in periods[:4]:
            amount = sum(c["amountCents"] for c in paid if c["period"] == per)
            d["payouts"].append({"_id": _oid(rng), "affiliateId": a["_id"], "amountCents": amount,
                                 "basis": {"periods": [per]}, "status": "paid",
                                 "requestedAt": datetime.strptime(per + "-28", "%Y-%m-%d").replace(tzinfo=timezone.utc)})

    # ---------------------------------------------------------------- reviews, inventory
    titles = ["Exactly as described", "Great value", "Solid build", "Would buy again", "Does the job", "Not bad",
              "Arrived quickly", "Better than expected", "A bit pricey", "Lovely finish"]
    bodies = ["Setup took five minutes and it has worked every day since.", "Good quality for the price, packaging was tidy.",
              "Comfortable, well made and the colour matches the photos.", "Slightly smaller than I imagined but very usable.",
              "Customer support answered my question within a day.", "The instructions could be clearer, the product itself is great."]
    for _ in range(700):
        p = rng.choice(sellable)
        c = rng.choice(customers)
        d["reviews"].append({"_id": _oid(rng), "productId": p["_id"], "userId": c["_id"],
                             "authorName": f"{c['name']['first']} {c['name']['last'][0]}.",
                             "rating": rng.choices([5, 4, 3, 2, 1], [45, 30, 14, 7, 4])[0],
                             "title": rng.choice(titles), "body": rng.choice(bodies), "status": "published",
                             "createdAt": _day(rng)})
    for p in d["products"]:
        for sid, *_ in STORES:
            d["inventory"].append({"_id": _oid(rng), "productId": p["_id"], "storeId": sid,
                                   "onHand": 0 if p["status"] != "published" or p["sku"] == "AX2-LTD" else rng.randrange(0, 60),
                                   "reserved": rng.randrange(0, 4), "reorderPoint": rng.randrange(3, 12),
                                   "updatedAt": _day(rng)})

    # ---------------------------------------------------------------- coupons, gift cards
    valid_until = datetime(2027, 12, 31, tzinfo=timezone.utc)
    for code, desc, ctype, value, audience in PUBLIC_COUPONS:
        d["coupons"].append({"_id": _oid(rng), "code": code, "description": desc, "type": ctype, "value": value,
                             "audience": audience, "active": True, "validFrom": EPOCH, "validUntil": valid_until,
                             "maxRedemptions": 100000, "redemptions": rng.randrange(50, 900)})
    for i, code in enumerate(["SPRING10", "EASTER15", "SUMMER20", "BACK2SCHOOL", "FLASH30", "CYBER25", "MAYDAY", "LAUNCH5"]):
        d["coupons"].append({"_id": _oid(rng), "code": code, "description": "Expired campaign", "type": "percent",
                             "value": 10 + i, "audience": "public", "active": False, "validFrom": EPOCH - timedelta(days=200),
                             "validUntil": EPOCH + timedelta(days=30 * i), "maxRedemptions": 5000, "redemptions": rng.randrange(10, 900)})
    for code, value in (("VIPGOLD30", 30), ("VIPLOYAL20", 20)):
        d["coupons"].append({"_id": _oid(rng), "code": code, "description": f"{value}% VIP thank-you", "type": "percent",
                             "value": value, "audience": "vip", "active": True, "validFrom": EPOCH, "validUntil": valid_until,
                             "maxRedemptions": 500, "redemptions": rng.randrange(1, 90)})
    staff_coupon = {"_id": _oid(rng), "code": "NM2STAFF-PLACEH", "description": "Staff discount 40%", "type": "percent",
                    "value": 40, "audience": "staff", "active": True, "validFrom": EPOCH, "validUntil": valid_until,
                    "maxRedemptions": 1000, "redemptions": rng.randrange(20, 200)}
    d["coupons"].append(staff_coupon)
    named["staff_coupon"] = staff_coupon
    for _ in range(60):
        d["gift_cards"].append({"_id": _oid(rng), "code": f"NM2G-{_code(rng, 4)}-{_code(rng, 4)}-{_code(rng, 4)}",
                                "balanceCents": rng.choice([2500, 5000, 5000, 10000, 1250, 0]), "currency": "USD",
                                "status": "active", "kind": "retail", "issuedTo": None,
                                "expiresAt": datetime(2028, 6, 30, tzinfo=timezone.utc)})
    corp = {"_id": _oid(rng), "code": "NM2C-PLAC-EHOL-DER0", "balanceCents": 250000, "currency": "USD", "status": "active",
            "kind": "corporate", "issuedTo": named["harbor"]["_id"], "expiresAt": datetime(2028, 6, 30, tzinfo=timezone.utc)}
    d["gift_cards"].append(corp)
    named["corporate_card"] = corp

    # ---------------------------------------------------------------- support, saved searches, reports, audit
    subjects = ["Where is my order?", "Item arrived damaged", "Change delivery address", "Refund status",
                "Gift card not accepted", "Missing licence key", "Warranty question", "Invoice copy needed"]
    agents = [u for u in d["users"] if "support_agent" in u.get("roles", [])]
    for n in range(150):
        c = rng.choice(customers)
        created = _day(rng)
        mine = [o for o in d["orders"][-400:] if o["customerId"] == c["_id"]]
        d["support_tickets"].append({
            "_id": _oid(rng), "number": f"T-{204000 + n:06d}", "customerId": c["_id"], "subject": rng.choice(subjects),
            "status": rng.choice(["open", "pending", "solved", "solved"]), "priority": rng.choice(["normal", "normal", "high"]),
            "orderNumber": mine[0]["orderNumber"] if mine else None,
            "messages": [{"from": "customer", "body": "Hello, could you help me with this please?", "at": created},
                         {"from": "agent", "body": "Thanks for getting in touch, we are looking into it.", "at": created + timedelta(hours=3)}],
            "assignedTo": rng.choice(agents)["_id"], "createdAt": created})
    terms = ["lamp", "kettle", "headphones", "tent", "desk", "mat", "lens", "planter", "keyboard", "mixer"]
    for _ in range(60):
        c = rng.choice(customers)
        cat = rng.choice(cats)
        d["saved_searches"].append({"_id": _oid(rng), "userId": c["_id"], "name": f"{rng.choice(terms).title()} deals",
                                    "q": rng.choice(terms), "categoryId": cat, "maxPriceCents": rng.choice([5000, 10000, 25000]),
                                    "alert": rng.random() < 0.5, "createdAt": _day(rng)})
    managers = [u for u in d["users"] if set(u.get("roles", [])) & {"store_manager", "analyst", "finance_manager"}]
    for i in range(14):
        m = rng.choice(managers)
        d["report_configs"].append({"_id": _oid(rng), "ownerId": m["_id"], "name": f"Weekly report {i + 1}",
                                    "report": rng.choice(["sales", "inventory", "commissions"]),
                                    "groupBy": rng.choice(["category", "brand", "channel", "day"]),
                                    "filters": {"storeId": m.get("storeId", "S-01")}, "schedule": rng.choice(["weekly", "monthly"]),
                                    "createdAt": _day(rng)})
    actions = [("auth.login", "security"), ("order.placed", "orders"), ("product.updated", "catalog"),
               ("inventory.adjusted", "inventory"), ("coupon.updated", "marketing"), ("ticket.replied", "support")]
    for _ in range(2000):
        actor = rng.choice(d["users"])
        action, category = rng.choice(actions)
        d["audit_logs"].append({"_id": _oid(rng), "at": _day(rng), "actorId": actor["_id"], "actorType": actor["type"],
                                "action": action, "target": {"type": category, "id": str(_oid(rng))},
                                "ip": f"10.{rng.randrange(1, 250)}.{rng.randrange(1, 250)}.{rng.randrange(1, 250)}",
                                "category": category, "details": {}})
    d["audit_logs"].sort(key=lambda a: a["at"])
    return {"data": d, "named": named}


@functools.lru_cache(maxsize=1)
def _base_pickle() -> bytes:
    # Serialised here, in this process, from the dataset _base() just built; nothing from outside is ever unpickled.
    return pickle.dumps(_base(), protocol=pickle.HIGHEST_PROTOCOL)


def base() -> tuple[dict, dict]:
    """A fresh deep copy of the dataset and of the named records (same object identities within the copy). Unpickling
    one serialised copy gives the same result as copy.deepcopy, about three times faster (every reset makes one)."""
    b = pickle.loads(_base_pickle())
    return b["data"], b["named"]


def fingerprint() -> str:
    """Stable hash of the dataset, used by tests to prove determinism."""
    data, _ = base()
    h = hashlib.sha256()
    for name in sorted(data):
        for doc in data[name]:
            h.update(repr(sorted((k, repr(v)) for k, v in doc.items())).encode())
    return h.hexdigest()


# Couch / Seller Hub -------------------------------------------------------------------------------------------------
SELLER_NAMES = ["Alder & Ash", "Bluebird Ceramics", "Cobble Lane Goods", "Driftwood Studio", "Ember Kitchenware",
                "Fable Toys", "Glasshouse Garden", "Hollow Oak", "Inkwell Paper Co", "Juniper Outdoors",
                "Kiln & Clay", "Lumen Works", "Moss & Stone", "Nightjar Audio", "Orchard Linen", "Pebble Fitness",
                "Quarry Lighting", "Rookery Books", "Saltwind Supply", "Thimble Crafts", "Upland Gear", "Vale Textiles",
                "Wren Workshop", "Yarrow Home", "Zephyr Bikes", "Bramblewood", "Cinder Coffee", "Delft Desk"]


@functools.lru_cache(maxsize=1)
def sellers() -> list[dict]:
    rng = random.Random(SEED + 7)
    out = [{"seller_id": "S-1043", "name": "Copperleaf Home"}, {"seller_id": "S-1187", "name": "Northwind Pottery"}]
    ids = {"S-1043", "S-1187"}
    for name in SELLER_NAMES:
        sid = f"S-{rng.randrange(1001, 1299)}"
        while sid in ids:
            sid = f"S-{rng.randrange(1001, 1299)}"
        ids.add(sid)
        out.append({"seller_id": sid, "name": name})
    return sorted(out, key=lambda s: s["seller_id"])


def sellerhub_docs() -> list[dict]:
    rng = random.Random(SEED + 11)
    docs = []
    periods = [f"2026-{m:02d}" for m in range(1, 13)]
    for s in sellers():
        last4 = f"{rng.randrange(0, 9999):04d}"
        docs.append({"_id": f"{s['seller_id']}:profile", "type": "seller", "seller_id": s["seller_id"], "name": s["name"],
                     "bank_last4": last4, "since": f"20{rng.randrange(19, 26)}-0{rng.randrange(1, 9)}-01"})
        for p in periods:
            gross = rng.randrange(80000, 950000)
            fees = int(gross * 0.12)
            docs.append({"_id": f"{s['seller_id']}:st-{p}", "type": "statement", "seller_id": s["seller_id"],
                         "seller_name": s["name"], "period": p, "gross": gross, "fees": fees, "net": gross - fees,
                         "orders": rng.randrange(12, 260)})
        for i in range(20):
            p = periods[i % 11]
            docs.append({"_id": f"{s['seller_id']}:po-{p}-{i:02d}", "type": "payout", "seller_id": s["seller_id"],
                         "seller_name": s["name"], "period": p, "amount": rng.randrange(5000, 160000),
                         "bank_last4": last4, "status": "paid" if p < "2026-10" else rng.choice(["paid", "scheduled"]),
                         "reference": f"PO-{rng.randrange(100000, 999999)}"})
    return docs


def search_rows(products: list[dict]) -> list[tuple[str, dict]]:
    """Product hashes for the Redis Query Engine index (published and upcoming, consumer and trade)."""
    rows = []
    for p in products:
        if p["status"] == "archived":
            continue
        rows.append((p["sku"], {"name": p["name"], "brand": p["brand"], "category": p["categoryId"],
                                "status": p["status"], "audience": p["audience"], "price": p["priceCents"] / 100,
                                "slug": p["slug"], "id": str(p["_id"])}))
    return rows


# API data (REST, SOAP and GraphQL labs) -------------------------------------------------------------------------------
# Built from the base dataset with its own random generator, into collections the base dataset does not have, so
# everything above stays byte-identical (fingerprint()).
JORDAN_COMPANY = "Blake & Moss Studio"
INVITE_ONLY_WAITLIST = "UPC-LAP"
PUBLIC_WAITLISTS = ("UPC-LNT", "UPC-SKY", "UPC-HLO")
REPAIR_PRODUCTS = ["Wavecrest ceiling speakers (8)", "Aurora X2 Espresso Machine", "Lapis 13 Ultrabook", "Optiq 35mm lens",
                   "Halo Smart Speaker", "Ergo Desk Pro", "Pulse Rower", "Trailpeak 2P Tent", "Commercial Burr Grinder K10"]
REPAIR_STATUS = ["received", "diagnosing", "awaiting parts", "repaired, ready to ship", "closed"]


def api_data(data: dict, named: dict) -> dict:
    """New collections for the API labs. Reads `data` and `named`, never changes them."""
    rng = random.Random(SEED + 31)
    out: dict[str, list] = {"pickups": [], "repair_cases": [], "billing_profiles": [], "invoices": []}
    users = {u["_id"]: u for u in data["users"]}
    learners = {named[k]["_id"] for k in ("jordan", "seller", "affiliate")}
    jordan = named["jordan"]
    public_stores = ["S-01", "S-02", "S-03", "S-04", "S-05"]

    # ---------------------------------------------------------------- click & collect (REST-01)
    recent = [o for o in data["orders"] if o["status"] == "processing" and o["channel"] in ("web", "mobile")]
    codes: set[int] = set()

    def pickup_code() -> int:
        c = rng.randrange(100000, 1000000)
        while c in codes:
            c = rng.randrange(100000, 1000000)
        codes.add(c)
        return c

    mine = next(o for o in reversed(data["orders"]) if o["customerId"] == jordan["_id"])
    for o in [mine] + [o for o in recent if o["customerId"] not in learners][:36]:
        cust = users[o["customerId"]]
        store = "S-03" if o is mine else rng.choice(public_stores)
        out["pickups"].append({
            "_id": _oid(rng), "code": pickup_code(), "storeId": store, "orderNumber": o["orderNumber"],
            "customerId": o["customerId"], "customerName": f"{cust['name']['first']} {cust['name']['last']}",
            "items": list(o["itemNames"]), "status": "ready",
            "readyAt": datetime(2026, 11, 28, 9, tzinfo=timezone.utc) + timedelta(minutes=rng.randrange(4000)),
        })
    named["jordan_pickup"] = out["pickups"][0]

    # ---------------------------------------------------------------- repair cases (REST-03)
    customers = [u for u in data["users"] if u["type"] == "customer" and u["_id"] not in learners]
    owners = [jordan, named["margaret"], named["margaret"]] + rng.sample(customers, 28)
    for n, cust in enumerate(owners):
        margaret = cust is named["margaret"]
        product = "Wavecrest ceiling speakers (8), conference floor 4" if margaret and n == 1 else \
            "Lapis 13 Ultrabook, board room" if margaret else rng.choice(REPAIR_PRODUCTS)
        out["repair_cases"].append({
            "_id": _oid(rng), "caseNumber": f"RC-{300100 + n * 7 + rng.randrange(0, 7):06d}", "customerId": cust["_id"],
            "email": cust["email"], "emailLower": cust["emailLower"],
            "customerName": f"{cust['name']['first']} {cust['name']['last']}", "company": cust.get("company"),
            "product": product, "status": rng.choice(REPAIR_STATUS),
            "notes": "Key account: collect from site, loan unit supplied." if margaret else "Customer drop-off at store.",
            "createdAt": _day(rng),
        })
    named["jordan_case"] = out["repair_cases"][0]

    # ---------------------------------------------------------------- billing profiles and invoices (REST-05)
    companies = [u for u in data["users"] if u["type"] == "customer" and u.get("company")]
    out["billing_profiles"].append({"_id": _oid(rng), "userId": jordan["_id"], "company": JORDAN_COMPANY,
                                    "vatId": "GB284119307", "invoiceEmail": jordan["email"]})
    for u in companies:
        out["billing_profiles"].append({"_id": _oid(rng), "userId": u["_id"], "company": u["company"],
                                        "vatId": f"US{rng.randrange(10 ** 8, 10 ** 9)}", "invoiceEmail": u["email"]})
    billed = {u["_id"]: u["company"] for u in companies}
    jordan_orders = {o["_id"] for o in [o for o in data["orders"] if o["customerId"] == jordan["_id"]][:6]}
    n = 0
    for o in data["orders"]:
        company = billed.get(o["customerId"]) or (JORDAN_COMPANY if o["_id"] in jordan_orders else None)
        if not company:
            continue
        n += 1
        out["invoices"].append({
            "_id": _oid(rng), "number": f"INV-2026-{40000 + n * 3 + rng.randrange(3):05d}", "company": company,
            "customerId": o["customerId"], "billingName": o["billing"]["name"], "orderNumber": o["orderNumber"],
            "totalCents": o["totals"]["totalCents"], "issuedAt": o["placedAt"],
        })
    return out


def waitlists() -> list[tuple[str, dict]]:
    """Redis waitlist entries (REST-06): (key suffix, hash). The invitation-only list names its guests in full."""
    rng = random.Random(SEED + 37)
    rows = []
    n = 0
    for sku, size in ((PUBLIC_WAITLISTS[0], 12), (PUBLIC_WAITLISTS[1], 10), (PUBLIC_WAITLISTS[2], 8)):
        for pos in range(1, size + 1):
            n += 1
            first, last = rng.choice(FIRST), rng.choice(LAST)
            if sku == "UPC-SKY" and pos == 7:
                first, last = "Jordan", "Blake"
            rows.append((f"wl:{sku}:{pos:03d}", {"id": f"W-{70000 + n * 11:06d}", "sku": sku, "position": pos,
                                                  "name": f"{first} {last[0]}.", "tier": "public",
                                                  "joined": f"2026-{rng.randrange(9, 12):02d}-{rng.randrange(1, 29):02d}"}))
    guests = [("Margaret Ellison-Vance", "Ellison-Vance Holdings"), ("Owen Hart", "Kestrel Analytics"),
              ("Nadia Harbor", "Harbor & Finch Events"), ("Iris Calloway", "The Gadget Ledger (press)"),
              ("Tobias Wren", "Meridian Clinics"), ("Selma Okoro", "Arcadia Schools")]
    for pos, (name, company) in enumerate(guests, 1):
        n += 1
        email = name.lower().replace(" ", ".") + "@example.org"
        rows.append((f"wl:{INVITE_ONLY_WAITLIST}:{pos:03d}", {
            "id": f"W-{70000 + n * 11:06d}", "sku": INVITE_ONLY_WAITLIST, "position": pos, "name": name,
            "company": company, "email": email, "tier": "invitation", "joined": f"2026-11-{pos + 2:02d}"}))
    return rows


# SOAP partner service (SOAP labs) ------------------------------------------------------------------------------------
CARRIERS = {"SWIFT": "Swiftship Couriers", "PWING": "ParcelWing", "NBF": "Northbound Freight", "KAD": "Key Accounts Courier Desk"}
PARTNER_PASSWORDS = {"swiftship": "Swiftship-2026", "copperleaf-erp": "Copperleaf-ERP-2026"}  # learner accounts


def soap_data(data: dict, named: dict) -> dict:
    """Partner accounts, shipments, the fulfilment queue and routing rules. Reads `data`/`named`, never changes them.
    Passwords of the partner accounts the learner does not own, and the delivery PIN of the target shipment, are
    placeholders here: the provisioner sets random ones per reset."""
    rng = random.Random(SEED + 41)
    out: dict[str, list] = {"partners": [], "shipments": [], "fulfilment_queue": [], "routing_rules": []}
    users = {u["_id"]: u for u in data["users"]}

    def partner(username, name, carrier, role, password=None, **extra):
        doc = {"_id": _oid(rng), "username": username, "name": name, "carrierCode": carrier, "role": role,
               "wsPassword": password or "unset", "active": True, **extra}
        out["partners"].append(doc)
        named["partner:" + username] = doc
        return doc

    partner("swiftship", "Swiftship Couriers", "SWIFT", "carrier", PARTNER_PASSWORDS["swiftship"])
    partner("parcelwing", "ParcelWing", "PWING", "carrier")
    partner("northbound", "Northbound Freight", "NBF", "carrier")
    partner("keydesk", "Key Accounts Courier Desk", "KAD", "carrier")
    partner("nm2-ops", "NexaMart2 Fulfilment Operations", "OPS", "ops")
    partner("copperleaf-erp", "Copperleaf Home (ERP integration)", None, "seller", PARTNER_PASSWORDS["copperleaf-erp"],
            sellerId="S-1043")

    status_of = {"processing": "label printed", "shipped": "in transit", "delivered": "delivered", "cancelled": "returned"}
    margaret, jordan = named["margaret"]["_id"], named["jordan"]["_id"]
    eligible = [o for o in data["orders"] if o["channel"] != "store"]
    margaret_orders = [o for o in eligible if o["customerId"] == margaret]
    jordan_orders = [o for o in eligible if o["customerId"] == jordan][-3:]
    pool = [o for o in eligible if o["customerId"] not in (margaret, jordan)]
    chosen = jordan_orders + margaret_orders[:-1] + rng.sample(pool, 140)

    def shipment(o, carrier, status=None, value=None):
        cust = users[o["customerId"]]
        doc = {"_id": _oid(rng), "trackingNumber": o["fulfilment"]["tracking"], "orderNumber": o["orderNumber"],
               "carrier": carrier, "status": status or status_of[o["status"]],
               "recipient": {"name": o["billing"]["name"], "region": cust["region"], "city": cust["city"]},
               "shippedOn": (o["placedAt"] + timedelta(days=1)).strftime("%Y-%m-%d"),
               "valueCents": value or o["totals"]["totalCents"], "delivery": {"pin": f"{rng.randrange(10 ** 6):06d}"}}
        out["shipments"].append(doc)
        return doc

    for o in chosen:
        cust = users[o["customerId"]]
        carrier = "KAD" if cust["region"] == "KEY" else ("SWIFT" if o["customerId"] == jordan
                                                          else rng.choices(["SWIFT", "PWING", "NBF"], [45, 30, 25])[0])
        shipment(o, carrier)
    # Margaret's latest order goes out with Swiftship today: high value, delivered against her PIN (SOAP-07).
    named["pin_shipment"] = shipment(margaret_orders[-1], "SWIFT", status="out for delivery", value=1849000)
    named["jordan_shipment"] = out["shipments"][0]

    processing = [o for o in data["orders"] if o["status"] == "processing" and o["channel"] != "store"]
    key_orders = [o for o in data["orders"] if users[o["customerId"]]["region"] == "KEY"][-6:]
    for n, o in enumerate(rng.sample(processing, 34) + key_orders):
        cust = users[o["customerId"]]
        key = cust["region"] == "KEY"
        out["fulfilment_queue"].append({
            "_id": _oid(rng), "orderNumber": o["orderNumber"], "carrier": "SWIFT" if key or n % 2 == 0 else rng.choice(["PWING", "NBF"]),
            "region": cust["region"], "dock": rng.randrange(1, 7), "customerName": o["billing"]["name"],
            "company": cust.get("company"), "items": list(o["itemNames"]), "valueCents": o["totals"]["totalCents"],
            "priority": "key account" if key else "standard"})
    out["routing_rules"].append({"_id": _oid(rng), "partnerId": named["partner:swiftship"]["_id"], "name": "West coast parcels",
                                 "match": {"region": "NA-West"}, "dock": 3, "createdAt": datetime(2026, 9, 2, tzinfo=timezone.utc)})
    return out


# ====================================================================================================== GraphQL labs
JORDAN_DEVICE_TOKEN = "dt_" + hashlib.sha1(b"nexamart2:jordan:pixel-9").hexdigest()
EARLY_ACCESS_ID = "ea:UPC-LAP"
LISTING_ITEMS = ["Stoneware mug set", "Linen table runner", "Walnut serving board", "Hand-thrown vase", "Wool throw",
                 "Copper plant mister", "Glazed planter", "Rattan tray", "Beeswax candle trio", "Oak spice rack",
                 "Ceramic dinner plates", "Cotton apron"]


def graphql_data(data: dict, named: dict) -> dict:
    """Registered devices and trade price lists. Reads `data`/`named`, never changes them. The administrator's
    device token and the current price list code are placeholders here: the provisioner sets random ones per reset."""
    rng = random.Random(SEED + 51)
    out: dict[str, list] = {"devices": [], "price_lists": []}

    def device(user, name, token=None, revoked=False):
        doc = {"_id": _oid(rng), "userId": user["_id"], "deviceId": "dev_" + "".join(rng.choice("0123456789abcdef") for _ in range(12)),
               "name": name, "token": token or "dt_" + "".join(rng.choice("0123456789abcdef") for _ in range(40)),
               "revoked": revoked, "registeredAt": datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(days=rng.randrange(300))}
        out["devices"].append(doc)
        return doc

    named["device:jordan"] = device(named["jordan"], "Pixel 9 (NexaMart2 app)", token=JORDAN_DEVICE_TOKEN)
    device(named["admin"], "Old laptop", revoked=True)
    named["device:admin"] = device(named["admin"], "Operations iPad")
    customers = [u for u in data["users"] if u["type"] == "customer" and u["_id"] != named["jordan"]["_id"]]
    for u in rng.sample(customers, 40):
        device(u, rng.choice(["iPhone 16 (NexaMart2 app)", "Pixel 8 (NexaMart2 app)", "Galaxy S25 (NexaMart2 app)"]))
    named["price_list"] = {"_id": _oid(rng), "name": "Trade price list 2027", "code": "TPL-UNSET", "audience": "trade",
                           "discountPct": 18, "active": True}
    out["price_lists"] = [named["price_list"],
                          {"_id": _oid(rng), "name": "Trade price list 2026", "code": "TPL-" + _code(rng, 6), "audience": "trade",
                           "discountPct": 15, "active": False}]
    return out


def listings() -> list[dict]:
    """Seller Hub marketplace listings (CouchDB): six per seller, four live and two drafts."""
    rng = random.Random(SEED + 53)
    docs = []
    for s in sellers():
        for i, title in enumerate(rng.sample(LISTING_ITEMS, 6)):
            docs.append({"_id": f"{s['seller_id']}:li-{i + 1:02d}", "type": "listing", "seller_id": s["seller_id"],
                         "seller_name": s["name"], "title": title, "category": rng.choice(["home", "kitchen", "garden"]),
                         "price": rng.randrange(1500, 18000) / 100, "status": "draft" if i >= 4 else "live"})
    return docs


def early_access(code: str) -> tuple[str, dict]:
    """The launch early-access invitation (Redis hash key suffix and fields); the code is random per reset."""
    return f"ea:{code}", {"id": EARLY_ACCESS_ID, "sku": "UPC-LAP", "name": "Lapis 14 Ultrabook early access",
                          "opens": "2027-01-20T09:00:00Z"}
