"""NexaMart2's normal workflows work in both builds (live store, no lab bound)."""
from __future__ import annotations

import re
import uuid

import pytest

from conftest import AFFILIATE, JORDAN, SELLER, SHOP, Shop


def live(build):
    c = Shop(None, build)
    c.cookies.set("nexamart2_build", build)
    return c


@pytest.fixture(params=["vulnerable", "secure"])
def c(request):
    return live(request.param)


def test_browse_search_and_product_pages(c):
    assert "Customer favourites" in c.page("/").text
    r = c.page("/products", params={"category": "kitchen", "price[min]": "10", "sort": "price-asc"})
    assert r.status_code == 200 and "product" in r.text
    assert "Aurora X2 Espresso Machine" in c.page("/products/aurora-x2-espresso-machine-ax2-esp").text
    assert c.page("/search/suggest", params={"q": "lamp"}).json()["suggestions"]
    filters = {"category": "home"}  # the live store runs the secure search API in both builds
    assert c.api("/api/products/search", {"q": "lamp", "filters": filters}).json()["count"] >= 1
    assert c.page("/media/products/AX2-ESP.svg").headers["content-type"].startswith("image/svg+xml")
    assert c.page("/no-such-page").status_code == 404


def test_register_sign_in_cart_coupon_checkout_and_order(c):
    email = f"new.customer.{uuid.uuid4().hex[:8]}@example.com"
    r = c.form("/account/register", {"first": "Robin", "last": "Vale", "email": email, "password": "Robin-Vale-2026"}, page="/account/register")
    assert "Welcome back, Robin" in r.text
    c.form("/cart/add", {"sku": "KIT-001", "qty": "2"}, page="/cart")
    r = c.form("/cart/coupon", {"code": "WELCOME10"}, page="/cart")
    assert "WELCOME10 applied" in r.text
    r = c.form("/checkout", {}, page="/checkout")
    assert "Thank you for your order" in r.text
    number = re.search(r"Order <b>(NM2-\d{6})</b>", r.text).group(1)
    assert number in c.page("/account/orders").text
    assert c.page(f"/account/orders/{number}").status_code == 200


def test_reviews_tickets_profile_and_saved_searches(c):
    c.login(*JORDAN)
    r = c.form("/products/aurora-x2-milk-frother-ax2-milk/reviews", {"rating": "5", "title": "Silky foam", "body": "Quiet and quick."},
               page="/products/aurora-x2-milk-frother-ax2-milk")
    assert "Silky foam" in r.text
    r = c.form("/support/tickets", {"subject": "Where is my parcel?", "body": "It has been a week."}, page="/support/tickets/new")
    assert "Where is my parcel?" in r.text
    r = c.form("/account/profile/preferences", {"favouriteCategory": "kitchen", "favouriteBrand": "Aurion"}, page="/account/profile")
    assert "Saved." in r.text
    assert "Recommended for you" in c.page("/dashboard").text
    r = c.form("/account/saved-searches", {"name": "Lamps", "q": "lamp", "categoryId": "home", "alert": "on"}, page="/account/saved-searches")
    assert "Lamps" in r.text
    assert c.form("/account/alerts/run", {}, page="/account/alerts").status_code == 200


def test_track_order_with_the_right_email(c):
    c.login(*JORDAN)
    number = re.search(r"(NM2-\d{6})", c.page("/account/orders").text).group(1)
    anon = live(c.mode)
    r = anon.page("/orders/track", params={"order": number, "email": JORDAN[0]})
    assert r.status_code == 200 and f"Order {number}" in r.text


def test_seller_hub_partners_and_back_office(c):
    s = live(c.mode)
    s.login(*SELLER)
    assert "Overview" in s.page("/seller").text
    assert s.api("/seller/api/payouts/search", {"selector": {"status": "paid"}}).json()["payouts"]
    assert "Copperleaf Home" in s.page("/seller/statements", params={"from": "2026-01", "to": "2026-06"}).text
    a = live(c.mode)
    a.login(*AFFILIATE)
    body = {"filter": {"status": "approved"}, "groupBy": "period"}
    assert a.api("/api/partners/commissions/report", body).json()["rows"]
    st = live(c.mode)
    st.staff_login("sam.ortiz", "Support-Desk-2026")
    assert "Customers" in st.page("/admin/customers").text
    m = live(c.mode)
    m.staff_login("lee.nakamura", "Flagship-Store-2026")
    assert "Sales report" in m.page("/admin/reports/sales", params={"groupBy": "category"}).text
    n = live(c.mode)
    n.staff_login("noor.haddad", "Insights-2026")
    assert n.api("/api/analytics/query", {"dataset": "orders", "metric": "revenue", "period": "90d"}).json()["rows"]


def test_staff_pages_need_a_staff_session(c):
    r = c.page("/admin/customers", allow_redirects=False)
    assert r.status_code in (302, 303) and "/admin/login" in r.headers["location"]
