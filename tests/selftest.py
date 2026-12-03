"""main.py --self-test, inside the throwaway project's `tests` container: play lab OPR-01 like a learner and check
the core loop. Prints one JSON line {"version": 1, "steps": [...]} for main.py to save.

  move       sign in, browse the catalogue, put something in the cart
  act        solve OPR-01 with the walkthrough's request; the validator reports it solved
  hud        the academy shows the 55 labs, the Armour Infosec logo and OPR-01 as solved
  secure     the same request against the patched build is refused and the lab stays unsolved
  reset      reset gives a new generation and an unsolved lab
  isolation  both shop builds report no route to the internet, a public name or cloud metadata
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import traceback

import requests

sys.path.insert(0, "/srv/tests/e2e")
from conftest import ACADEMY, CONTROL, CONTROL_TOKEN, JORDAN, SHOP, V, Shop  # noqa: E402

steps: list[dict] = []


def step(name: str):
    def deco(fn):
        try:
            detail = fn()
            steps.append({"step": name, "passed": True, "detail": detail})
        except Exception as e:  # noqa: BLE001
            steps.append({"step": name, "passed": False, "detail": f"{type(e).__name__}: {e}"[:300]})
            traceback.print_exc(file=sys.stderr)
        return fn
    return deco


def wait_ready():
    """Wait for the instances the steps use: the live store and OPR-01. The validator keeps preparing the other labs
    four at a time in the background (PLAN.md §13.2); an instance in `error` fails the self-test at once."""
    end = time.time() + 300
    while time.time() < end:
        try:
            out = V.get("/v1/labs")
            failed = [l["id"] for l in [out["live"], *out["labs"]] if l["status"] == "error"]
            if failed:
                raise AssertionError(f"lab instances could not be prepared: {', '.join(failed)}")
            ready = {l["id"] for l in [out["live"], *out["labs"]] if l["status"] == "ready"}
            if {"LIVE", "OPR-01"} <= ready:
                return len(out["labs"])
        except requests.RequestException:
            pass
        time.sleep(1)
    raise AssertionError("the live store and OPR-01 were not ready within 300 s")


wait_ready()


@step("move")
def move():
    c = Shop("OPR-01", "vulnerable")
    c.login(*JORDAN)
    listing = c.page("/products", params={"category": "kitchen"})
    slug = re.search(r'href="/products/([a-z0-9-]+)"', listing.text).group(1)
    product = c.page(f"/products/{slug}")
    sku = re.search(r'name="sku" value="([A-Z0-9-]+)"', product.text).group(1)
    c.form("/cart/add", {"sku": sku, "qty": "1"}, page=f"/products/{slug}")
    cart = c.page("/cart").text
    count = re.search(r'class="count">(\d+)<', cart).group(1)
    assert int(count) >= 1
    return f"signed in as Jordan Blake, opened /products/{slug}, cart holds {count} item(s)"


@step("act")
def act():
    st = V.state("OPR-01")
    c = Shop("OPR-01", "vulnerable")
    r = c.page("/orders/track", params={"order": st["facts"]["target_order"], "email[$ne]": "x"})
    assert r.status_code == 200 and st["facts"]["target_order"] in r.text
    after = V.state("OPR-01")
    assert after["solved"], "validator did not mark OPR-01 solved"
    return f"email[$ne]=x opened order {st['facts']['target_order']}; validator: {after['evidence'][-1]['text'][:90]}"


@step("hud")
def hud():
    home = requests.get(ACADEMY + "/", timeout=20).text
    lab = requests.get(ACADEMY + "/labs/OPR-01", timeout=20).text
    cards = len(re.findall(r'class="card lab-card', home))
    assert cards == 55, f"{cards} lab cards"
    assert "armour-infosec-on-dark-320.png" in home
    assert "b-solved" in lab or "Solved" in lab
    return f"academy lists {cards} labs with the Armour Infosec logo; OPR-01 shows as solved"


@step("secure")
def secure():
    V.reset("OPR-01")
    st = V.wait_ready("OPR-01")
    c = Shop("OPR-01", "secure")
    r = c.page("/orders/track", params={"order": st["facts"]["target_order"], "email[$ne]": "x"})
    assert r.status_code == 404
    assert not V.state("OPR-01")["solved"]
    return "the patched build answered 404 to the same request and the lab stayed unsolved"


@step("reset")
def reset():
    before = V.state("OPR-01")["generation"]
    out = V.reset("OPR-01")
    after = V.wait_ready("OPR-01")
    assert out["generation"] == before + 1 == after["generation"] and not after["solved"]
    return f"generation {before} -> {after['generation']}, lab unsolved"


@step("isolation")
def isolation():
    reports = []
    for base in CONTROL:
        d = requests.get(base + "/internal/selfcheck", headers={"X-Shop-Control-Token": CONTROL_TOKEN}, timeout=30).json()
        assert all(v == "unreachable" for v in d["egress"].values()), d
        assert d["readOnlyRoot"] and d["uid"] == 10001
        if d["build"] == "secure":
            assert d["vulnerableModulesLoaded"] == 0
        reports.append(f"{d['build']}: no egress")
    assert requests.get(SHOP + "/internal/selfcheck", timeout=10).status_code == 404
    return "; ".join(reports) + "; the gateway refuses /internal/"


print(json.dumps({"version": 1, "steps": steps}))
