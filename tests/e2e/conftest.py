"""Shared helpers for the end-to-end suite. Runs in the `tests` container of the throwaway test project
(./nexamart2 test), on the front and core networks: the shop through the gateway, the validator directly."""
from __future__ import annotations

import os
import re
import time

import pytest
import requests

SHOP = os.environ.get("GATEWAY_SHOP", "http://gateway:8080")
ACADEMY = os.environ.get("GATEWAY_ACADEMY", "http://gateway:8090")
VALIDATOR = os.environ.get("VALIDATOR_URL", "http://validator:7100")
TOKEN = os.environ.get("ACADEMY_TOKEN", "nexamart2-local-academy-token")
CONTROL = [u for u in os.environ.get("SHOP_CONTROL_URLS", "").split(",") if u]
CONTROL_TOKEN = os.environ.get("SHOP_CONTROL_TOKEN", "nexamart2-local-shop-control-token")
H = {"X-Academy-Token": TOKEN}

JORDAN = ("jordan.blake@example.net", "Jordan-Shops-2026")
SELLER = ("seller@copperleaf.example", "Copperleaf-2026")
AFFILIATE = ("partners@trailhead-media.example", "Trailhead-2026")
ADMIN_EMAIL = "admin@nexamart2.example"


class Validator:
    def get(self, path, **kw):
        r = requests.get(VALIDATOR + path, headers=H, timeout=30, **kw)
        r.raise_for_status()
        return r.json()

    def post(self, path, body=None, timeout=180):
        r = requests.post(VALIDATOR + path, headers=H, json=body or {}, timeout=timeout)
        r.raise_for_status()
        return r.json()

    def state(self, lab):
        return self.get(f"/v1/labs/{lab}")

    def reset(self, lab):
        return self.post(f"/v1/labs/{lab}/reset")

    def wait_ready(self, lab, timeout=120):
        end = time.time() + timeout
        while time.time() < end:
            st = self.state(lab)
            if st["status"] == "ready":
                return st
            time.sleep(1)
        raise AssertionError(f"{lab} did not become ready")

    def observations(self, lab):
        return self.get(f"/v1/labs/{lab}/observations")["observations"]

    def mailbox(self, lab):
        return self.get("/v1/mailbox", params={"lab": lab})["mail"]


V = Validator()


def csrf_of(html: str) -> str:
    m = re.search(r'name="csrf-token" content="([^"]+)"', html) or re.search(r'name="_csrf" value="([^"]+)"', html)
    assert m, "no CSRF token on the page"
    return m.group(1)


class Shop(requests.Session):
    """A browser-like session bound to one lab instance and build through a launch ticket."""

    def __init__(self, lab: str | None, mode: str = "vulnerable"):
        super().__init__()
        self.lab, self.mode = lab, mode
        if lab:
            out = V.post(f"/v1/labs/{lab}/launch", {"mode": mode})
            r = self.get(f"{SHOP}/session/start", params={"ticket": out["ticket"]})
            assert r.status_code == 200, r.text[:300]
            assert self.cookies.get("nexamart2_build") == ("secure" if mode == "secure" else "vulnerable")

    def page(self, path, **kw):
        return self.get(SHOP + path, timeout=30, **kw)

    def form(self, path, data, page=None, **kw):
        html = self.page(page or path).text
        return self.post(SHOP + path, data={**data, "_csrf": csrf_of(html)}, timeout=30, **kw)

    def api(self, path, body, method="POST"):
        return self.request(method, SHOP + path, json=body, timeout=30)

    def login(self, email, password):
        r = self.form("/account/login", {"email": email, "password": password}, page="/account/login")
        assert r.status_code == 200 and "Sign out" in r.text, f"sign-in failed for {email}"
        return r

    def staff_login(self, username, password):
        if self.mode == "secure":
            r = self.api("/api/staff/session", {"username": username, "password": password})
        else:
            import hashlib
            r = self.api("/api/staff/session", {"username": username,
                                                 "passwordDigest": hashlib.sha256(f"{username}:{password}".encode()).hexdigest()})
        assert r.status_code == 200, r.text
        return r.json()


@pytest.fixture(scope="session", autouse=True)
def all_ready():
    end = time.time() + 300
    while time.time() < end:
        try:
            labs = V.get("/v1/labs")["labs"]
            if all(l["status"] == "ready" for l in labs):
                return
        except requests.RequestException:
            pass
        time.sleep(3)
    raise AssertionError("lab instances did not become ready")
