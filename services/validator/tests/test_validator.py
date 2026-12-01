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


def test_registry_has_22_labs_with_known_rules():
    assert len(LAB_IDS) == 22
    for spec in LABS.values():
        assert spec.rule in rules.RULES
        assert spec.engine in ("mongodb", "redis", "couchdb")
