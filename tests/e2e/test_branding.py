"""NexaMart2 plays a real shop: no training wording or Armour Infosec branding in pages, headers or e-mails. The
academy carries the Armour Infosec logo. Every cookie name starts with nexamart2_."""
from __future__ import annotations

import re

import pytest
import requests

from conftest import ACADEMY, JORDAN, SHOP, V, Shop

FORBIDDEN = re.compile(r"armour|infosec|training|vulnerab|academy|exploit|injection|nosqli|\blabs?\b|\bctf\b|walkthrough", re.I)
TOKENS = re.compile(r'(name="csrf-token" content|name="_csrf" value)="[^"]*"')
PAGES = ["/", "/products", "/products/aurora-x2-espresso-machine-ax2-esp", "/search", "/deals", "/giftcards", "/orders/track",
         "/account/login", "/account/register", "/account/recover", "/account/reset", "/drops/aurora-x2-launch", "/support",
         "/partners", "/admin/login", "/store/pos", "/cart", "/no-such-page", "/developers", "/api/v2/openapi.json",
         "/api/v2/openapi.internal.json", "/soap/FulfilmentService?wsdl", "/soap/FulfilmentService", "/marketplace", "/graphql",
         "/graphql/app", "/robots.txt", "/partners/join", "/stores/lockers", "/partners/portal", "/ops/returns",
         "/returns/labels/reprint", "/soap/ReturnsService?wsdl", "/soap/ReturnsService?wsdl=ops", "/soap/SellerSyncService?wsdl",
         "/registry", "/registry/REG-3141", "/static/js/registry.js", "/graphql/hub", "/graphql/stores", "/admin/merchandising",
         "/seller/dashboard"]


@pytest.mark.parametrize("build", ["vulnerable", "secure"])
def test_shop_pages_and_headers_carry_no_training_wording(build):
    c = Shop(None, build)
    c.cookies.set("nexamart2_build", build)
    for path in PAGES:
        r = c.page(path)
        text = TOKENS.sub("", r.text)
        assert not FORBIDDEN.search(text), f"{path}: {FORBIDDEN.search(text).group(0)!r}"
        for k, v in r.headers.items():
            if k.lower() == "set-cookie":
                continue
            assert not FORBIDDEN.search(f"{k}: {v}"), f"{path} header {k}"
    for name in c.cookies.keys():
        assert name.startswith("nexamart2_"), name


def test_shop_mail_carries_no_training_wording():
    lab = "AUTH-01"
    c = Shop(lab, "vulnerable")
    c.form("/account/login/code/request", {"email": JORDAN[0]}, page="/account/login")
    mails = V.mailbox(lab)
    assert mails and all(not FORBIDDEN.search(m["subject"] + m["body"]) for m in mails)


def test_academy_has_the_logo_favicon_warning_and_prefixed_cookies():
    s = requests.Session()
    r = s.get(ACADEMY + "/", timeout=20)
    assert r.status_code == 200
    assert "armour-infosec-on-dark-320.png" in r.text and 'alt="Armour Infosec"' in r.text
    assert "armour-infosec-shield-32.png" in r.text
    assert "Intentionally vulnerable training environment" in r.text
    assert "script-src 'self'" in r.headers.get("Content-Security-Policy", "")
    for path in ("/progress", "/accounts", "/mailbox", "/environment", "/docs", "/labs/OPR-01"):
        assert s.get(ACADEMY + path, timeout=20).status_code == 200, path
    for name in s.cookies.keys():
        assert name.startswith("nexamart2_"), name
