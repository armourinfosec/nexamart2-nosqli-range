"""Validator units, offline: deterministic seed, launch tickets, completion rules (secure observations never solve,
no rule reads input text), and the lab registry."""
from __future__ import annotations

import time
from datetime import datetime, timezone

from bson import ObjectId

from nexamart2_validator import rules, seed, tickets
from nexamart2_validator.labs import LAB_IDS, LABS


class FakeColl:
    def __init__(self, docs):
        self.docs = docs

    def find_one(self, q, *_a, **_k):
        for d in self.docs:
            if all(d.get(k) == v for k, v in q.items() if not isinstance(v, dict)):
                return d
        return None

    def find(self, q, *_a, **_k):
        return [d for d in self.docs if all(d.get(k) == v for k, v in q.items() if not isinstance(v, dict))]


class FakeDb(dict):
    def __getattr__(self, name):
        return self.setdefault(name, FakeColl([]))


def state(gen=3, **targets):
    base = {"admin": str(ObjectId()), "admin_hash": "x", "target_order": str(ObjectId()), "target_order_owner": str(ObjectId()),
            "key_accounts": [], "margaret": str(ObjectId()), "finance": [], "mara": str(ObjectId()), "upcoming": [], "trade": [],
            "dalia": str(ObjectId()), "dalia_orders": [], "northwind_docs": [], "esp_items": [], "staff_coupon": "", "corporate_card": "",
            "harbor": "", "licence": "", "kestrel": "", "trailhead": ""}
    base.update(targets)
    return {"generation": gen, "targets": base, "facts": {"target_order": "NM2-118042"}, "resetAt": datetime.now(timezone.utc)}


def obs(lab, **kw):
    return {"lab": lab, "generation": 3, "build": "vulnerable", "mode": "vulnerable", "feature": LABS[lab].feature,
            "actor": {"id": str(ObjectId()), "kind": "guest", "roles": []}, "ids": [], **kw}


def test_seed_is_deterministic_and_has_the_named_records():
    assert seed.fingerprint() == seed.fingerprint()
    data, named = seed.base()
    assert len(data["products"]) >= 170 and len(data["users"]) == 334
    assert sum(p["status"] == "upcoming" for p in data["products"]) == 12
    assert sum(p["audience"] == "trade" for p in data["products"]) == 10
    assert named["jordan"]["customerRef"] == "C-104233"
    assert named["kestrel_order"]["orderNumber"] == "NM2-120117"
    assert {u["username"] for u in data["users"] if u["type"] == "staff"} >= {"administrator", "rohan.mehta", "mara.quinn"}


def test_seed_copies_are_independent():
    a, _ = seed.base()
    b, _ = seed.base()
    a["products"][0]["name"] = "changed"
    assert b["products"][0]["name"] != "changed"


def test_seed_copy_keeps_named_records_as_the_same_objects_as_the_data():
    data, named = seed.base()
    admin = next(u for u in data["users"] if u.get("username") == "administrator")
    assert named["admin"] is admin
    other, _ = seed.base()
    assert other["users"] == data["users"] and other["users"][0] is not data["users"][0]


def test_startup_prepares_the_live_store_first_then_the_labs_several_at_a_time():
    import threading

    from nexamart2_validator.provision import LIVE, Provisioner

    class Couch:
        def ensure_system(self):
            pass

    class State:
        def get(self, lab):
            return {"status": "ready"} if lab == "OPR-03" else None

    prov = Provisioner.__new__(Provisioner)
    prov.couch, prov.state = Couch(), State()
    prov.ensure_search = prov.ensure_drops = lambda: None
    guard = threading.Lock()
    seen = {"order": [], "running": 0, "peak": 0, "live_done": False, "early": []}

    def reset(lab):
        with guard:
            seen["order"].append(lab)
            if lab != LIVE and not seen["live_done"]:
                seen["early"].append(lab)
            seen["running"] += 1
            seen["peak"] = max(seen["peak"], seen["running"])
        time.sleep(0.05)
        with guard:
            seen["running"] -= 1
            seen["live_done"] = seen["live_done"] or lab == LIVE
        if lab == "OPR-02":
            raise RuntimeError("engine not ready")  # one failed lab does not stop the others
        return 1

    prov.reset = reset
    prov.startup()
    assert seen["order"][0] == LIVE and not seen["early"]
    assert sorted(seen["order"][1:]) == sorted(set(LAB_IDS) - {"OPR-03"})
    assert seen["peak"] > 1


def test_tickets_sign_verify_expire_and_reject_tampering():
    t, nonce = tickets.make("k", "OPR-01", 4, "vulnerable")
    p = tickets.verify("k", t)
    assert p["l"] == "OPR-01" and p["g"] == 4 and p["m"] == "vulnerable" and p["n"] == nonce
    assert tickets.verify("other-key", t) is None
    body, sig = t.split(".")
    assert tickets.verify("k", body + "." + sig[:-2] + "AA") is None
    assert tickets.verify("k", t, now=time.time() + 3600) is None


def test_target_rule_solves_only_for_the_vulnerable_build():
    st = state(upcoming=["a", "b"])
    o = obs("API-01", ids=["b"])
    assert rules.evaluate(LABS["API-01"], o, st, FakeDb())
    assert rules.evaluate(LABS["API-01"], {**o, "build": "secure"}, st, FakeDb()) is None
    assert rules.evaluate(LABS["API-01"], {**o, "mode": "secure"}, st, FakeDb()) is None
    assert rules.evaluate(LABS["API-01"], {**o, "generation": 2}, st, FakeDb()) is None
    assert rules.evaluate(LABS["API-01"], {**o, "ids": ["c"]}, st, FakeDb()) is None


def test_owner_of_the_target_order_does_not_solve_opr01():
    owner = str(ObjectId())
    st = state(target_order="o1", target_order_owner=owner)
    assert rules.evaluate(LABS["OPR-01"], obs("OPR-01", ids=["o1"]), st, FakeDb())
    assert rules.evaluate(LABS["OPR-01"], obs("OPR-01", ids=["o1"], actor={"id": owner}), st, FakeDb()) is None


def test_session_rule_needs_the_session_document_and_the_right_path():
    admin = ObjectId()
    st = state(admin=str(admin))
    db = FakeDb(sessions=FakeColl([{"_id": "s1", "userId": admin, "createdVia": "email-code", "generation": 3}]))
    o = obs("AUTH-01", kind="session", ids=[str(admin)], via="email-code", sessionId="s1", actor={"id": str(admin)})
    assert rules.evaluate(LABS["AUTH-01"], o, st, db)
    assert rules.evaluate(LABS["AUTH-01"], {**o, "via": "password"}, st, db) is None
    assert rules.evaluate(LABS["AUTH-01"], {**o, "sessionId": "s2"}, st, db) is None


def test_rules_never_look_at_input_text():
    """The rules read only observation keys that describe what the shop did, never anything carrying input."""
    import ast
    import inspect
    tree = ast.parse(inspect.getsource(rules))
    keys = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "get" \
                and node.args and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str):
            keys.add(node.args[0].value)
        if isinstance(node, ast.Subscript) and isinstance(node.slice, ast.Constant) and isinstance(node.slice.value, str):
            keys.add(node.slice.value)
        if isinstance(node, ast.Name):
            assert node.id not in ("request", "payload"), node.id
    assert not keys & {"payload", "input", "inputs", "body", "query", "q", "text", "raw"}, keys


def test_registry_has_31_labs_with_known_rules():
    assert len(LAB_IDS) == 71
    for spec in LABS.values():
        assert spec.rule in rules.RULES
        assert spec.engine in ("mongodb", "redis", "couchdb")


# ---------------------------------------------------------------------------- solve notification API (announcing only)
class _SolveState:
    """Stands in for State's three solve-notification methods; the real ones are exercised end to end."""

    def __init__(self):
        self.in_app = True
        self.rows = [{"lab": "OPR-01", "generation": 2, "at": datetime(2026, 12, 2, 8, 24, 51, tzinfo=timezone.utc)},
                     {"lab": "LIVE", "generation": 1, "at": datetime(2026, 12, 2, 8, 25, 0, tzinfo=timezone.utc)},
                     {"lab": "AUTH-01", "generation": 5, "at": datetime(2026, 12, 2, 8, 26, 3, tzinfo=timezone.utc)}]
        self.asked = []

    def solve_settings(self):
        return {"in_app": self.in_app}

    def set_solve_settings(self, value):
        self.in_app = value

    def recent_solves(self, seconds):
        self.asked.append(seconds)
        return list(self.rows)


def _solve_api():
    from types import SimpleNamespace

    from nexamart2_validator.api import create_app
    from nexamart2_validator.config import SETTINGS

    state = _SolveState()
    app = create_app(prov=SimpleNamespace(state=state), settings=SETTINGS)
    return app.test_client(), state, {"X-Academy-Token": SETTINGS.academy_token}


def test_solve_feed_lists_recent_solves_for_the_academy_only():
    client, state, auth = _solve_api()
    assert client.get("/v1/solve").status_code == 403
    r = client.get("/v1/solve?seconds=600", headers=auth)
    assert r.status_code == 200
    assert r.get_json() == {"in_app": True, "solves": [
        {"lab": "OPR-01", "generation": 2, "solvedAt": "2026-12-02T08:24:51Z"},
        {"lab": "AUTH-01", "generation": 5, "solvedAt": "2026-12-02T08:26:03Z"}]}
    assert state.asked == [600]
    assert client.get("/v1/solve?seconds=99999", headers=auth).status_code == 200 and state.asked[-1] == 3600
    assert client.get("/v1/solve?seconds=x", headers=auth).status_code == 400


def test_solve_switch_takes_a_boolean_only():
    client, state, auth = _solve_api()
    assert client.post("/v1/solve/settings", json={"in_app": False}).status_code == 403
    r = client.post("/v1/solve/settings", json={"in_app": False}, headers=auth)
    assert r.status_code == 200 and r.get_json() == {"in_app": False} and state.in_app is False
    for body in ({"in_app": "false"}, {"in_app": 0}, {}, ["in_app"]):
        assert client.post("/v1/solve/settings", json=body, headers=auth).status_code == 400
    assert state.in_app is False


def test_hard_labs_seller_hub_documents_use_the_base_seed_seller_ids():
    from nexamart2_validator import seed_hard
    known = {s["name"]: s["seller_id"] for s in seed.sellers()}
    for build in (seed_hard.rest_vh04, seed_hard.soap_vh04, seed_hard.soap_ins04, seed_hard.gql_ins03):
        h = seed_hard.HardData()
        build(h)
        named = [d for d in h.couch if "seller_name" in d]
        assert named, build.__name__
        for d in named:
            assert known[d["seller_name"]] == d["seller_id"], (build.__name__, d["_id"])
