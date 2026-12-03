"""Provisioning and reset of lab instances across MongoDB, Redis and CouchDB (PLAN.md §3.1, §7.4).

Every lab has its own MongoDB database and least-privilege account, its own Redis key namespace on redis-drops
with its own ACL users, and (CDB labs) its own partitioned CouchDB database with a member-only account. The live
store ("LIVE") is provisioned the same way. Per-reset secrets come from the `secrets` module.
"""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import secrets
import threading
import urllib.error
import urllib.parse
import urllib.request

import redis as redislib
from pymongo import MongoClient

from . import schemas, seed, seed_hard
from .config import SETTINGS
from .labs import LABS
from .state import State

log = logging.getLogger("nexamart2.provision")

DROP_ID = "aurora-x2-launch"
LIVE = "LIVE"


def sha256(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def code(n: int) -> str:
    return "".join(secrets.choice(seed.CODE_ALPHABET) for _ in range(n))


def instance_key(lab: str) -> str:
    return "live" if lab == LIVE else LABS[lab].key


def mongo_db(lab: str) -> str:
    return "nm2_live" if lab == LIVE else LABS[lab].db


def couch_db(lab: str) -> str:
    return (LABS[lab].couch_db if lab != LIVE and LABS[lab].couch_db else None) or "nm2_sellerhub_live"


# ---------------------------------------------------------------------------------------------- CouchDB admin client
class Couch:
    def __init__(self, url: str, user: str, password: str):
        self.url = url.rstrip("/")
        self.auth = "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()

    def req(self, method: str, path: str, body=None, ok=(200, 201, 202), allow=()):
        data = json.dumps(body).encode() if body is not None else None
        r = urllib.request.Request(self.url + path, data=data, method=method,
                                   headers={"Authorization": self.auth, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(r, timeout=30) as resp:
                return json.loads(resp.read() or b"null")
        except urllib.error.HTTPError as e:
            if e.code in allow:
                return None
            raise RuntimeError(f"CouchDB {method} {path}: {e.code} {e.read()[:300]!r}") from None

    def version(self) -> str:
        return self.req("GET", "/").get("version", "?")

    def ensure_system(self) -> None:
        for db in ("_users", "_replicator"):
            self.req("PUT", "/" + db, ok=(201,), allow=(412,))

    def set_user(self, name: str, password: str) -> None:
        path = "/_users/" + urllib.parse.quote("org.couchdb.user:" + name, safe="")
        cur = self.req("GET", path, allow=(404,))
        doc = {"name": name, "password": password, "roles": [], "type": "user"}
        if cur:
            doc["_rev"] = cur["_rev"]
        self.req("PUT", path, doc)

    def recreate(self, db: str, member: str, password: str, docs: list[dict]) -> None:
        self.req("DELETE", "/" + db, allow=(404,))
        self.req("PUT", f"/{db}?partitioned=true")
        self.set_user(member, password)
        self.req("PUT", f"/{db}/_security", {"admins": {"names": [], "roles": []},
                                             "members": {"names": [member], "roles": []}})
        for i in range(0, len(docs), 500):
            self.req("POST", f"/{db}/_bulk_docs", {"docs": docs[i:i + 500]})
        self.req("PUT", f"/{db}/_design/settlements", {
            "options": {"partitioned": False},
            "views": {"by_seller_period": {"map": "function (doc) { if (doc.type === 'statement') { emit([doc.seller_id, doc.period], doc.net); } }"}}})
        self.req("PUT", f"/{db}/_design/statements", {
            "options": {"partitioned": True},
            "views": {"by_period": {"map": "function (doc) { if (doc.type === 'statement') { emit(doc.period, doc.net); } }"}}})


# ---------------------------------------------------------------------------------------------- the provisioner
class Provisioner:
    BOOT_WORKERS = 4  # labs prepared at once when the range starts (see startup)

    def __init__(self, settings=SETTINGS):
        self.s = settings
        self.mongo = MongoClient(settings.mongo_uri, serverSelectionTimeoutMS=8000, tz_aware=True)
        self.state = State(self.mongo)
        self.search = redislib.Redis.from_url(settings.redis_search_url, decode_responses=True, socket_timeout=10) if settings.redis_search_url else None
        self.drops = redislib.Redis.from_url(settings.redis_drops_url, decode_responses=True, socket_timeout=10) if settings.redis_drops_url else None
        self.couch = Couch(settings.couch_url, settings.couch_admin_user, settings.couch_admin_password)
        self.locks: dict[str, threading.Lock] = {}
        self.global_lock = threading.Lock()

    def lock(self, lab: str) -> threading.Lock:
        with self.global_lock:
            return self.locks.setdefault(lab, threading.Lock())

    # ------------------------------------------------------------------ data for one instance
    def build_instance(self) -> tuple[dict, dict, dict, dict]:
        data, named = seed.base()
        admin = named["admin"]
        admin_pw = secrets.token_urlsafe(18)
        admin["passwordHash"] = seed.scrypt_hash(admin_pw)
        admin["legacy"]["passwordDigest"] = seed.digest("administrator", admin_pw)
        admin_key = "nm2_live_" + secrets.token_hex(16)
        admin["apiKeys"][0]["keyHash"] = sha256(admin_key)
        named["staff_coupon"]["code"] = "NM2STAFF-" + code(6)
        named["corporate_card"]["code"] = f"NM2C-{code(4)}-{code(4)}-{code(4)}"
        licence = f"NXS-{code(4)}-{code(4)}-{code(4)}"
        named["kestrel_licence"]["key"] = licence
        named["kestrel_order"]["fulfilment"]["licenseKeys"] = [licence]
        pin = f"{secrets.randbelow(10 ** 6):06d}"
        named["mara"]["pos"]["pin"] = pin
        named["mara"]["pos"]["pinHash"] = seed.scrypt_hash(pin)
        named["margaret"]["accountNumber"] = f"{secrets.randbelow(9000) + 1000}-{secrets.randbelow(9000) + 1000}"
        seller_key = "nm2_sk_" + secrets.token_hex(16)
        named["seller"]["apiKeys"] = [{"id": "key_seller_1", "prefix": seller_key[:11], "keyHash": sha256(seller_key),
                                       "scopes": ["buyers:verify"]}]
        corporate = [o for o in data["orders"] if o["customerId"] in {u["_id"] for u in data["users"] if u.get("company")}
                     and o["orderNumber"] != "NM2-120117" and o["customerId"] != named["seller"]["_id"]]
        target_order = secrets.choice(corporate)
        products = data["products"]
        users = data["users"]
        esp = named["product:AX2-ESP"]
        sellers = seed.sellers()
        north = "S-1187"
        couch_docs = seed.sellerhub_docs()
        api = seed.api_data(data, named)  # new collections only; the base data above is not changed
        data.update(api)
        waitlists = seed.waitlists()
        soap = seed.soap_data(data, named)
        data.update(soap)
        for username in ("parcelwing", "northbound", "keydesk", "nm2-ops"):
            named["partner:" + username]["wsPassword"] = secrets.token_urlsafe(15)
        named["pin_shipment"]["delivery"]["pin"] = f"{secrets.randbelow(10 ** 6):06d}"
        gql = seed.graphql_data(data, named)
        data.update(gql)
        named["device:admin"]["token"] = "dt_" + secrets.token_hex(20)
        named["price_list"]["code"] = "TPL-" + "".join(secrets.choice(seed.CODE_ALPHABET) for _ in range(6))
        targets = {
            "admin": str(admin["_id"]), "admin_hash": admin["passwordHash"],
            "target_order": str(target_order["_id"]), "target_order_owner": str(target_order["customerId"]),
            "staff_coupon": str(named["staff_coupon"]["_id"]),
            "key_accounts": [str(u["_id"]) for u in users if u.get("region") == "KEY" and u["type"] == "customer"],
            "margaret": str(named["margaret"]["_id"]),
            "finance": [str(u["_id"]) for u in users if "finance_manager" in u.get("roles", [])],
            "mara": str(named["mara"]["_id"]),
            "corporate_card": str(named["corporate_card"]["_id"]), "harbor": str(named["harbor"]["_id"]),
            "licence": str(named["kestrel_licence"]["_id"]), "kestrel": str(named["kestrel"]["_id"]),
            "upcoming": [str(p["_id"]) for p in products if p["status"] == "upcoming"],
            "trade": [str(p["_id"]) for p in products if p["audience"] == "trade"],
            "dalia": str(named["dalia"]["_id"]),
            "dalia_orders": [str(o["_id"]) for o in data["orders"] if o["customerId"] == named["dalia"]["_id"]],
            "trailhead": str(named["trailhead"]["_id"]),
            "esp_items": [str(i["_id"]) for i in data["order_items"] if i["productId"] == esp["_id"]],
            "northwind_docs": [d["_id"] for d in couch_docs if d["seller_id"] == north and d["type"] in ("payout", "statement")],
            "learner": str(named["jordan"]["_id"]), "learner_ref": named["jordan"]["customerRef"],
            "seller_user": str(named["seller"]["_id"]),
            # API labs
            "foreign_pickups": [str(p["_id"]) for p in api["pickups"] if p["_id"] != named["jordan_pickup"]["_id"]],
            "margaret_cases": [str(c["_id"]) for c in api["repair_cases"] if c["customerId"] == named["margaret"]["_id"]],
            "foreign_invoices": [str(i["_id"]) for i in api["invoices"] if i["company"] != seed.JORDAN_COMPANY],
            "invitation_waitlist": [w["id"] for _, w in waitlists if w["tier"] == "invitation"],
            "products": [str(p["_id"]) for p in products],
            "foreign_shipments": [str(x["_id"]) for x in soap["shipments"] if x["carrier"] != "SWIFT"],
            "margaret_shipments": [str(x["_id"]) for x in soap["shipments"] if x["recipient"]["name"] == "Margaret Ellison-Vance"],
            # SOAP-07's target is the delivery confirmation, not the shipment record Swiftship may read anyway.
            "pin_delivery": "delivery:" + str(named["pin_shipment"]["_id"]),
            "ops_partner": str(named["partner:nm2-ops"]["_id"]),
            "key_queue": [str(q["_id"]) for q in soap["fulfilment_queue"] if q["region"] == "KEY"],
            "draft_listings": [d["_id"] for d in seed.listings() if d["status"] == "draft"],
            "price_list": str(named["price_list"]["_id"]),
            "users_all": [str(u["_id"]) for u in users],
            "early_access": [seed.EARLY_ACCESS_ID],
        }
        secrets_ = {"admin_password_hash_prefix": admin["passwordHash"][:20], "seller_api_key": seller_key}
        facts = {
            "target_order": target_order["orderNumber"],
            "licence_order": "NM2-120117",
            "seller_api_key": seller_key,
            "admin_email": "admin@nexamart2.example",
            "learner_ref": named["jordan"]["customerRef"],
            "northwind": f"Northwind Pottery ({north})",
            "sellers": len(sellers),
            "pin_tracking": named["pin_shipment"]["trackingNumber"],
        }
        return data, targets, secrets_, {"facts": facts, "couch": couch_docs}

    # ------------------------------------------------------------------ MongoDB
    def provision_mongo(self, lab: str, data: dict, extra: dict | None = None) -> dict:
        name = mongo_db(lab)
        db = self.mongo[name]
        try:
            db.command("dropAllUsersFromDatabase")
            db.command("dropAllRolesFromDatabase")
        except Exception:  # noqa: BLE001 - nothing to drop on first run
            pass
        self.mongo.drop_database(name)
        schemas.create_collections(db)
        order = ["roles", "categories", "stores", "products", "users", "addresses", "inventory", "affiliates",
                 "orders", "order_items", "reviews", "coupons", "gift_cards", "licenses", "support_tickets",
                 "saved_searches", "report_configs", "audit_logs", "commissions", "payouts", "notifications",
                 "pickups", "repair_cases", "billing_profiles", "invoices",
                 "partners", "shipments", "fulfilment_queue", "routing_rules", "devices", "price_lists"]
        for coll in order:
            docs = data.get(coll) or []
            if docs:
                db[coll].insert_many(docs, ordered=True)
        for coll, docs in (extra or {}).items():  # Very Hard and Insane labs: only this instance's own data
            if docs:
                db[coll].insert_many(docs, ordered=True)
        user = "shop_live" if lab == LIVE else f"lab_{instance_key(lab)}"
        pw = secrets.token_urlsafe(24)
        db.command("createUser", user, pwd=pw, roles=[{"role": "readWrite", "db": name}])
        conn = {"db": name, "user": user, "password": pw}
        if lab == "AGG-03":
            db.command("createRole", "analyticsRead", roles=[], privileges=[
                {"resource": {"db": name, "collection": c}, "actions": ["find"]} for c in ("orders", "order_items", "products")])
            apw = secrets.token_urlsafe(24)
            db.command("createUser", "lab_agg03_analytics", pwd=apw, roles=[{"role": "analyticsRead", "db": name}])
            conn["analytics"] = {"user": "lab_agg03_analytics", "password": apw}
        return conn

    # ------------------------------------------------------------------ Redis
    def ensure_search(self) -> None:
        """The instant-search index (redis-search). Rebuilt whenever the container lost it."""
        if not self.search:
            return
        try:
            if self.search.get("nm2:seeded") == "1":
                return
        except redislib.exceptions.ConnectionError:
            return
        with self.global_lock:
            if self.search.get("nm2:seeded") == "1":
                return
            r = self.search
            r.execute_command("ACL", "SETUSER", "shop_search", "reset", "on", ">" + self.s.redis_shop_password, "~nm2:*",
                              "resetchannels", "+@read", "+@search", "+@connection", "-@write", "-@admin", "-@dangerous")
            try:
                r.execute_command("FT.DROPINDEX", "nm2:idx:catalog", "DD")
            except redislib.exceptions.ResponseError:
                pass
            data, _ = seed.base()
            pipe = r.pipeline()
            for sku, fields in seed.search_rows(data["products"]):
                pipe.hset(f"nm2:prod:{sku}", mapping=fields)
            pipe.execute()
            r.execute_command("FT.CREATE", "nm2:idx:catalog", "ON", "HASH", "PREFIX", "1", "nm2:prod:", "SCHEMA",
                              "name", "TEXT", "WEIGHT", "5", "brand", "TAG", "category", "TAG", "status", "TAG",
                              "audience", "TAG", "price", "NUMERIC", "SORTABLE")
            r.set("nm2:seeded", "1")
            log.info("redis-search index built")

    FUNCTION_LIB = """#!lua name=nm2drops
redis.register_function('reserve', function(keys, args)
  local qty = tonumber(args[2])
  if not qty or qty < 1 or qty > 2 then return {-2, 0} end
  local stock = tonumber(redis.call('GET', keys[1]) or '0')
  if stock < qty then return {0, stock} end
  if redis.call('HEXISTS', keys[2], args[1]) == 1 then return {-1, stock} end
  redis.call('DECRBY', keys[1], qty)
  redis.call('HSET', keys[2], args[1], qty)
  return {1, stock - qty}
end)
"""

    def drops_namespace(self, lab: str) -> str:
        return f"nm2:{instance_key(lab)}:drop:{DROP_ID}"

    def provision_drops(self, lab: str, conn: dict | None = None) -> dict:
        """One key namespace and two ACL users (vulnerable build, secure build) per lab instance."""
        r = self.drops
        key = instance_key(lab)
        ns = self.drops_namespace(lab)
        for k in r.scan_iter(match=f"nm2:{key}:*", count=500):
            r.delete(k)
        rng_refs = [f"C-{100100 + i * 37:06d}" for i in range(40)]
        pipe = r.pipeline()
        pipe.set(f"{ns}:stock:AX2-LTD", 0)
        pipe.set(f"{ns}:stock:AX2-MILK", 25)
        pipe.hset(f"{ns}:meta", mapping={"title": "Aurora X2 Limited Edition, midnight release", "skus": "AX2-LTD,AX2-MILK",
                                         "limit": 1, "opens": "2026-11-28T00:00:00Z"})
        pipe.hset(f"{ns}:reservations:AX2-LTD", mapping={ref: 1 for ref in rng_refs})
        pipe.hset(f"{ns}:reservations:AX2-MILK", mapping={ref: 1 for ref in rng_refs[:6]})
        if lab in ("REST-06", LIVE):  # product waitlists: the live store and this lab's namespace only
            for suffix, fields in seed.waitlists():
                pipe.hset(f"nm2:{key}:{suffix}", mapping=fields)
        for suffix, fields in seed_hard.redis_for(lab):  # Very Hard and Insane labs (new codes on every rebuild)
            pipe.hset(f"nm2:{key}:{suffix}", mapping=fields)
        if lab in ("GQL-08", LIVE):  # the launch early-access invitation, a new random code on every rebuild
            suffix, fields = seed.early_access("".join(secrets.choice(seed.CODE_ALPHABET) for _ in range(6)))
            pipe.hset(f"nm2:{key}:{suffix}", mapping=fields)
        pipe.execute()
        conn = conn or {"ns": ns, "user": f"drops_{key}", "password": secrets.token_urlsafe(18),
                        "secureUser": f"drops_{key}_s", "securePassword": secrets.token_urlsafe(18)}
        pattern = f"~nm2:{key}:*"
        r.execute_command("ACL", "SETUSER", conn["user"], "reset", "on", ">" + conn["password"], pattern, "resetchannels",
                          "+@read", "+@write", "+@scripting", "+@connection", "-@admin", "-@dangerous", "-function")
        r.execute_command("ACL", "SETUSER", conn["secureUser"], "reset", "on", ">" + conn["securePassword"], pattern,
                          "resetchannels", "+@read", "+@write", "+@connection", "+fcall", "+fcall_ro",
                          "-@admin", "-@dangerous", "-eval", "-evalsha", "-function")
        return conn

    def ensure_drops(self) -> None:
        """redis-drops has no persistence: after a restart, rebuild every namespace with the stored passwords."""
        if not self.drops:
            return
        try:
            if self.drops.get("nm2:drops:seeded") == "1":
                return
        except redislib.exceptions.ConnectionError:
            return
        except redislib.exceptions.ResponseError:
            return
        with self.global_lock:
            if self.drops.get("nm2:drops:seeded") == "1":
                return
            self.drops.execute_command("FUNCTION", "LOAD", "REPLACE", self.FUNCTION_LIB)
            for st in self.state.db.lab_state.find({"status": "ready"}, {"connection": 1}):
                conn = (st.get("connection") or {}).get("drops")
                if conn:
                    self.provision_drops(st["_id"], conn)
            self.drops.set("nm2:drops:seeded", "1")
            log.info("redis-drops namespaces rebuilt")

    # ------------------------------------------------------------------ CouchDB
    def provision_couch(self, lab: str, docs: list[dict]) -> dict:
        db = couch_db(lab)
        member = "seller_" + (instance_key(lab) if db != "nm2_sellerhub_live" else "live")
        pw = secrets.token_urlsafe(18)
        if db == "nm2_sellerhub_live" and lab != LIVE:
            live = self.state.get(LIVE) or {}
            existing = (live.get("connection") or {}).get("couch")
            if existing:
                return existing
        self.couch.recreate(db, member, pw, docs)
        return {"db": db, "user": member, "password": pw}

    # ------------------------------------------------------------------ whole instance
    def reset(self, lab: str) -> int:
        with self.lock(lab):
            generation = self.state.set_preparing(lab)
            try:
                data, targets, secrets_, extra = self.build_instance()
                hard = seed_hard.for_lab(lab, data)
                targets.update(hard.targets)
                extra["facts"].update(hard.facts)
                conn = {"mongo": self.provision_mongo(lab, data, hard.mongo)}
                if self.drops:
                    self.drops.execute_command("FUNCTION", "LOAD", "REPLACE", self.FUNCTION_LIB)
                    conn["drops"] = self.provision_drops(lab)
                listings = seed.listings() if lab in ("GQL-02", LIVE) else []  # marketplace listings (GraphQL)
                conn["couch"] = self.provision_couch(lab, extra["couch"] + listings + hard.couch)
                self.state.set_ready(lab, generation, targets, secrets_, extra["facts"], conn)
                self.state.activity(lab, generation, "reset", "Lab instance prepared (generation %d)." % generation)
                self.notify_shops(lab, generation)
                return generation
            except Exception as e:  # noqa: BLE001
                log.exception("provisioning %s failed", lab)
                self.state.set_error(lab, str(e))
                raise

    def notify_shops(self, lab: str, generation: int) -> None:
        for base in self.s.shop_control_urls:
            try:
                req = urllib.request.Request(f"{base}/internal/labs/{lab}/invalidate", method="POST",
                                             data=json.dumps({"generation": generation}).encode(),
                                             headers={"X-Shop-Control-Token": self.s.shop_control_token,
                                                      "Content-Type": "application/json"})
                urllib.request.urlopen(req, timeout=5).read()
            except Exception:  # noqa: BLE001 - a shop that is not up yet will fetch fresh details anyway
                pass

    def heal(self, stuck_after_s: int = 120) -> None:
        """Re-provision instances left in error, or stuck in preparing (for example after an engine restart)."""
        from datetime import timedelta
        from .state import now
        for st in self.state.db.lab_state.find({"status": {"$in": ["error", "preparing"]}}, {"status": 1, "resetAt": 1, "preparingSince": 1}):
            lab = st["_id"]
            if self.lock(lab).locked():
                continue
            since = st.get("preparingSince") or st.get("resetAt")
            if st["status"] == "preparing" and since and now() - since < timedelta(seconds=stuck_after_s):
                continue
            try:
                self.reset(lab)
            except Exception:  # noqa: BLE001 - recorded as error; retried on the next pass
                pass

    def startup(self) -> None:
        """Prepare whatever is missing: the live store first (labs that share its Seller Hub database reuse its
        connection), then every lab not ready yet, BOOT_WORKERS at a time. Most of a lab's preparation waits on the
        engines, so a few at once start the range much sooner; each one is a full seed copy (about 9 MB)."""
        from concurrent.futures import ThreadPoolExecutor
        self.couch.ensure_system()
        self.ensure_search()
        self.ensure_drops()
        st = self.state.get(LIVE)
        if not st or st.get("status") != "ready":
            self.reset(LIVE)
        missing = [lab for lab in LABS if (self.state.get(lab) or {}).get("status") != "ready"]

        def prepare(lab: str) -> None:
            try:
                self.reset(lab)
            except Exception:  # noqa: BLE001 - recorded as status=error; the next start retries
                pass

        with ThreadPoolExecutor(max_workers=self.BOOT_WORKERS, thread_name_prefix="boot") as pool:
            list(pool.map(prepare, missing))
