"""NexaMart2 Security Academy tests. Fully offline: the PreviewClient (or small fakes) stands in for the validator."""
from __future__ import annotations

import importlib
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path

import pytest
import yaml

HERE = Path(__file__).resolve().parent
ACADEMY_DIR = HERE.parent
APP_DIR = ACADEMY_DIR.parent.parent
sys.path.insert(0, str(ACADEMY_DIR))

from nexamart2_academy import create_app  # noqa: E402
from nexamart2_academy import mdrender  # noqa: E402
from nexamart2_academy.catalog import (LAB_IDS, Catalog, ManifestError, fill_placeholders, load_labs,  # noqa: E402
                                       load_manifest)
from nexamart2_academy.clients import PREVIEW_FACTS, PreviewClient, ServiceError  # noqa: E402
from nexamart2_academy.codeview import extract_region, highlight, render_region, source_path  # noqa: E402
from nexamart2_academy.views import mail_body_html  # noqa: E402

# The harness's shared templates: beside the labs on the host; ./nexamart2 test streams a copy into the offline
# test container and names it in NEXAMART2_TEMPLATES_DIR.
TEMPLATES = Path(os.environ.get("NEXAMART2_TEMPLATES_DIR") or APP_DIR.parent.parent / "templates")
SHOP = "http://127.0.0.1:8680"


def _first_dir(*candidates: Path) -> Path | None:
    return next((c for c in candidates if c.is_dir()), None)


LABS_DIR = _first_dir(Path("/srv/labs"), APP_DIR / "labs")
CODE_DIR = _first_dir(Path("/srv/code"), APP_DIR / "services" / "shop")
if LABS_DIR is None:
    pytest.skip("no lab manifests found (/srv/labs or the repository's labs/)", allow_module_level=True)

CATALOG = Catalog(LABS_DIR)
LAB_PAGE_IDS = CATALOG.ids

SAMPLE_DOC = """# Getting started

Read the [security model](security-model.md) first.

<script>alert(1)</script>

| Port | Use |
|:-----|----:|
| 8680 | shop |
"""


@pytest.fixture()
def docs_dir(tmp_path):
    docs = tmp_path / "docs"
    docs.mkdir()
    (docs / "getting-started.md").write_text(SAMPLE_DOC, encoding="utf-8")
    (docs / "security-model.md").write_text("# Security model\n\nLoopback only.\n", encoding="utf-8")
    return docs


def make_app(docs_dir, client=None, **overrides):
    config = {"labs_dir": LABS_DIR, "docs_dir": docs_dir, "code_dir": CODE_DIR or docs_dir,
              "secret_key": "test-secret", "shop_public_url": SHOP, "academy_public_url": "", "TESTING": True}
    config.update(overrides)
    return create_app(client=client or PreviewClient(), config=config)


@pytest.fixture()
def app(docs_dir):
    return make_app(docs_dir)


@pytest.fixture()
def client(app):
    return app.test_client()


def csrf_of(client) -> str:
    html = client.get("/").get_data(as_text=True)
    match = re.search(r'<meta name="csrf-token" content="([^"]+)">', html)
    assert match, "the page carries a CSRF token"
    return match.group(1)


PAGES = ["/", "/progress", "/accounts", "/mailbox", "/mailbox?lab=LIVE", "/environment", "/docs",
         "/docs/getting-started"] + [f"/labs/{lab_id}" for lab_id in LAB_PAGE_IDS]


# ---------------------------------------------------------------------------- pages and the page shell
@pytest.mark.parametrize("path", PAGES)
def test_every_page_renders(client, path):
    response = client.get(path)
    assert response.status_code == 200, path
    html = response.get_data(as_text=True)
    assert "<main class=\"container\">" in html


@pytest.mark.parametrize("path", PAGES)
def test_csp_and_no_inline_script(client, path):
    response = client.get(path)
    csp = response.headers["Content-Security-Policy"]
    assert "script-src 'self'" in csp and "'unsafe-inline'" not in csp
    assert f"form-action 'self' {SHOP}" in csp
    html = response.get_data(as_text=True)
    for attrs, body in re.findall(r"<script\b([^>]*)>(.*?)</script>", html, re.S | re.I):
        assert body.strip() == "", f"inline script body on {path}"
        assert "src=" in attrs
    for tag in re.findall(r"<[a-zA-Z][^>]*>", html):
        assert not re.search(r"\son[a-z]+\s*=", tag, re.I), f"inline event handler on {path}: {tag}"
        assert not re.search(r"\sstyle\s*=", tag, re.I), f"inline style attribute on {path}: {tag}"


@pytest.mark.parametrize("path", PAGES)
def test_shell_theme_logo_and_names(client, path):
    html = client.get(path).get_data(as_text=True)
    head = html.split("</head>")[0]
    theme = head.find('<script src="/static/theme.js"></script>')
    stylesheet = head.find('<link rel="stylesheet" href="/static/academy.css">')
    assert 0 <= theme < stylesheet, "theme.js is loaded in <head> before the stylesheet"
    assert 'data-theme-toggle aria-pressed="false"' in html
    assert 'href="/static/brand/armour-infosec-shield-32.png"' in head
    topbar = html.split('<header class="topbar">')[1].split("</header>")[0]
    assert re.search(r'<img class="brand-logo" src="/static/brand/armour-infosec-on-dark-320.png" alt="Armour Infosec" '
                     r'width="157" height="24">', topbar)
    assert "NoSQLi Range<small>NexaMart2 Security Academy</small>" in topbar
    nav = re.findall(r'<nav class="top-links".*?</nav>', html, re.S)[0]
    assert re.findall(r">([A-Za-z]+)</a>", nav) == ["Labs", "Progress", "Accounts", "Mailbox", "Environment", "Docs"]
    assert nav.count('class="active"') == 1
    assert ">Live store</span>" in topbar
    assert ">MongoDB · Redis · CouchDB</span>" in topbar
    assert topbar.index("Open NexaMart2 ↗") < topbar.index("theme-toggle")
    assert 'class="warning-bar" role="note"' in html and "NoSQL injection flaws" in html
    footer = " ".join(html.split('<footer class="footer container">')[1].split("</footer>")[0].split())
    assert footer == ("Completion is verified from what NexaMart2 actually did (records returned, sessions created, "
                      "orders placed), never by matching your input.")


def test_session_cookie_name(client):
    response = client.get("/")
    cookies = response.headers.getlist("Set-Cookie")
    assert any(c.startswith("nexamart2_academy_sid=") for c in cookies)
    assert all("HttpOnly" in c for c in cookies if c.startswith("nexamart2_academy_sid="))


def test_healthz_does_not_call_the_validator(docs_dir):
    class Exploding(PreviewClient):
        def __getattribute__(self, name):
            if name in ("labs", "lab", "environment", "progress", "activity", "mailbox"):
                raise AssertionError("healthz called the validator")
            return super().__getattribute__(name)

    response = make_app(docs_dir, client=Exploding()).test_client().get("/healthz")
    assert response.status_code == 200 and response.get_json() == {"ok": True}


def test_unknown_lab_and_doc_are_404(client):
    assert client.get("/labs/NOPE-99").status_code == 404
    assert client.get("/docs/does-not-exist").status_code == 404
    assert client.get("/docs/..%2Fsecret").status_code == 404


# ---------------------------------------------------------------------------- catalogue page
def test_catalog_lists_every_lab_with_badges(client):
    html = client.get("/").get_data(as_text=True)
    assert "NoSQL injection labs" in html and 'class="ring-track"' in html and 'class="ring-fill"' in html
    assert html.count('class="card lab-card') == len(CATALOG.labs)
    for lab in CATALOG.labs:
        assert f'<span class="lab-num">{lab.id}</span>' in html
    assert html.count('<span class="badge b-cwe">CWE-943</span>') == len(CATALOG.labs)
    for label in ("Beginner", "Intermediate", "Advanced", "All engines", "MongoDB", "Search labs, routes, CWE…"):
        assert label in html
    assert 'b-preparing' not in html  # the preview reports every lab ready


def test_api_labs_show_api_category_then_technique_and_their_entry_point(client):
    from nexamart2_academy.catalog import API_CATEGORIES, CATEGORIES
    api_labs = [lab for lab in CATALOG.labs if lab.data.get("api")]
    assert api_labs and all(lab.category in API_CATEGORIES for lab in api_labs)
    assert [lab.id for lab in CATALOG.labs][-len(api_labs):] == [lab.id for lab in api_labs]  # after the others
    html = client.get("/").get_data(as_text=True)
    for key, label in CATEGORIES.items():
        n = sum(lab.category == key for lab in CATALOG.labs)
        assert f'value="{key}">{label} ({n})</button>' in html
    for lab in api_labs:
        card = html[html.index(f'<span class="lab-num">{lab.id}</span>'):]
        card = card[:card.index("</a>")]
        assert (f'<span class="badge b-cat">{lab.category_label}</span>\n'
                f'        <span class="badge b-cat">{lab.technique_label}</span>') in card
        page = client.get(f"/labs/{lab.id}").get_data(as_text=True)
        assert f"<dt>API</dt><dd>{lab.api_label}</dd>" in page and f"<code>{lab.api_entry}</code>" in page
        assert f'<span class="badge b-cat">{lab.technique_label}</span>' in page


def test_levels_run_beginner_to_insane_in_bars_filter_badges_and_progress(client):
    from nexamart2_academy.catalog import DIFFICULTIES
    assert DIFFICULTIES == ("Beginner", "Intermediate", "Advanced", "Very Hard", "Insane")
    html = client.get("/").get_data(as_text=True)
    hero = html[:html.index('id="lab-filters"')]
    bars = [m for m in re.findall(r'<div class="bar-line"><span>([^<]+)</span>', hero) if m in DIFFICULTIES]
    assert bars == list(DIFFICULTIES)
    select = html[html.index('id="f-difficulty"'):]
    select = select[:select.index("</select>")]
    assert re.findall(r'<option value="([^"]+)"', select) == list(DIFFICULTIES)
    for lab in CATALOG.labs:
        card = html[html.index(f'<span class="lab-num">{lab.id}</span>'):]
        card = card[:card.index("</a>")]
        assert f'<span class="badge b-{lab.difficulty_class}">{lab.difficulty}</span>' in card
    assert {lab.difficulty for lab in CATALOG.labs if lab.hard} == {"Very Hard", "Insane"}
    progress = client.get("/progress").get_data(as_text=True)
    assert 'class="badge b-very-hard' in progress and 'class="badge b-insane' in progress
    css = (ACADEMY_DIR / "nexamart2_academy" / "static" / "academy.css").read_text(encoding="utf-8")
    assert ".b-very-hard { background: var(--violet-bg); color: var(--violet); }" in css
    assert ".b-insane { background: var(--insane-bg); color: var(--insane); }" in css and "--insane-bg:" in css


@pytest.mark.parametrize("level", ["Very Hard", "Insane"])
def test_difficulty_filter_takes_the_new_levels(client, level):
    html = client.get("/", query_string={"difficulty": level}).get_data(as_text=True)
    cards = re.findall(r'class="card lab-card ([a-z]*)"[^>]*?data-difficulty="([^"]+)"', html)
    assert len(cards) == len(CATALOG.labs)
    assert {d for cls, d in cards if cls != "hidden"} == {level}


def test_hard_labs_do_not_name_their_vulnerable_input(client):
    hard = [lab for lab in CATALOG.labs if lab.hard]
    assert hard
    for lab in hard:
        page = client.get(f"/labs/{lab.id}").get_data(as_text=True)
        details = page[page.index("<h2>Lab details</h2>"):]
        details = details[:details.index("</section>")]
        assert "Not named at this level: finding it is part of the lab." in details
        assert f"<code>{lab.application['vulnerable_parameter']}</code>" not in details
        assert "<dt>Query context</dt>" not in details
        assert lab.application["query_context"].lower() not in lab.search_text()
        for label in lab.chain_labels:
            assert f'<span class="badge b-cat">{label}</span>' in page
    assert all(len(lab.data["chain_techniques"]) >= 2 for lab in hard if lab.difficulty == "Insane")


def test_hard_levels_are_api_labs_and_insane_labs_name_their_chain(tmp_path):
    insane = next(lab for lab in CATALOG.labs if lab.difficulty == "Insane")
    for mutate, expected in ((lambda d: d.pop("chain_techniques"), "chain_techniques"),
                             (lambda d: d.update(chain_techniques=[d["technique"]]), "chain_techniques"),
                             (lambda d: d.update(difficulty="Advanced"), "Insane labs only")):
        data = yaml.safe_load(insane.path.read_text(encoding="utf-8"))
        mutate(data)
        root = tmp_path / str(len(list(tmp_path.iterdir())))
        path = _write_lab(root, data["id"], data)
        with pytest.raises(ManifestError) as err:
            load_labs(root)
        assert str(path) in str(err.value) and expected in str(err.value)
    data = _good_manifest()
    data.update(difficulty="Very Hard")
    _write_lab(tmp_path / "plain", data["id"], data)
    with pytest.raises(ManifestError, match="are API labs"):
        load_labs(tmp_path / "plain")


@pytest.mark.parametrize("change,expected", [
    (lambda d: d.pop("technique"), "technique"),
    (lambda d: d.update(technique="rest-api"), "technique"),
    (lambda d: d.update(api="graphql"), "'api'"),
    (lambda d: d.pop("api_entry"), "api_entry"),
])
def test_broken_api_manifest_is_rejected(tmp_path, change, expected):
    lab = next(lab for lab in CATALOG.labs if lab.data.get("api"))
    data = yaml.safe_load(lab.path.read_text(encoding="utf-8"))
    change(data)
    path = _write_lab(tmp_path / "labs", data["id"], data)
    with pytest.raises(ManifestError) as err:
        load_labs(tmp_path / "labs")
    assert str(path) in str(err.value) and expected in str(err.value)


def test_api_fields_belong_to_api_labs_only(tmp_path):
    data = _good_manifest()
    data["technique"] = "operator"
    path = _write_lab(tmp_path / "labs", data["id"], data)
    with pytest.raises(ManifestError) as err:
        load_labs(tmp_path / "labs")
    assert str(path) in str(err.value) and "API labs only" in str(err.value)


def test_catalog_server_side_filter_fallback(client):
    lab = CATALOG.labs[0]
    other_engine = next(e for e in ("mongodb", "redis", "couchdb") if e != lab.engine)
    html = client.get(f"/?engine={other_engine}&q={lab.id.lower()}").get_data(as_text=True)
    card = re.search(r'<a class="card lab-card([^"]*)" href="/labs/' + re.escape(lab.id) + '"', html)
    assert card and "hidden" in card.group(1)
    html = client.get(f"/?engine={lab.engine}&q={lab.id.lower()}").get_data(as_text=True)
    card = re.search(r'<a class="card lab-card([^"]*)" href="/labs/' + re.escape(lab.id) + '"', html)
    assert card and "hidden" not in card.group(1)


def test_preparing_and_running_badges(docs_dir):
    lab = CATALOG.labs[0]

    class Busy(PreviewClient):
        def labs(self):
            payload = super().labs()
            for state in payload["labs"]:
                if state["id"] == lab.id:
                    state["status"] = "preparing"
            payload["running"] = {"lab": lab.id, "mode": "secure"}
            return payload

        def environment(self):
            return {**super().environment(), "running": {"lab": lab.id, "mode": "secure"}}

    client = make_app(docs_dir, client=Busy()).test_client()
    html = client.get("/").get_data(as_text=True)
    assert '<span class="badge b-preparing">Preparing</span>' in html
    assert '<span class="badge b-active">Running</span>' in html
    assert f">{lab.id} · patched</span>" in html
    assert f'title="NexaMart2 is serving {lab.id} (patched build)"' in html


# ---------------------------------------------------------------------------- lab page
def test_lab_page_structure_and_filled_facts(client):
    lab = CATALOG.labs[0]
    html = client.get(f"/labs/{lab.id}").get_data(as_text=True)
    sections = re.findall(r"<summary>(.*?)</summary>", html)
    assert sections == [f"Hints ({len(lab.hints)})", "Solution walkthrough", "Source-to-sink data flow",
                        "Root cause and remediation", "Vulnerable and secure implementation (source)",
                        "Reset procedure and manifest", "The query the application builds",
                        "Database-specific notes", "Activity"]
    for label in ("Launch lab", "Run against the patched build", "Reset lab", "Open NexaMart2 ↗",
                  "Check your solution", "<dt>Engine</dt>", "<dt>Query context</dt>", lab.engine_version):
        assert label in html
    assert 'data-status-url="/api/labs/' + lab.id + '/status"' in html
    for key in ("target_order", "licence_order", "seller_api_key", "admin_email", "learner_ref", "northwind"):
        assert "{" + key + "}" not in html, f"placeholder {key} left unfilled"
    raw = lab.path.read_text(encoding="utf-8")
    if "{target_order}" in raw:
        assert PREVIEW_FACTS["target_order"] in html


def test_lab_page_shows_source_regions(client):
    if CODE_DIR is None:
        pytest.skip("shop source not available")
    shown = 0
    for lab in CATALOG.labs:
        html = client.get(f"/labs/{lab.id}").get_data(as_text=True)
        for kind in ("vulnerable", "secure"):
            path = lab.code[kind]
            if source_path(CODE_DIR, path) and source_path(CODE_DIR, path).is_file():
                assert re.search(re.escape(path) + r":\d+-\d+</div>", html), f"{lab.id} {kind} region not shown"
                shown += 1
    assert shown >= 1


def test_status_endpoint_reports_solved_and_errors(docs_dir):
    lab = CATALOG.labs[0]

    class Solved(PreviewClient):
        def lab(self, lab_id):
            return {**super().lab(lab_id), "solved": True, "solvedAt": "2026-12-01T10:00:00+00:00",
                    "evidence": [{"at": "2026-12-01T10:00:00+00:00", "text": "Order <b>NM2-118342</b> returned"}]}

    data = make_app(docs_dir, client=Solved()).test_client().get(f"/api/labs/{lab.id}/status").get_json()
    assert data["result"]["kind"] == "ok" and "NM2-118342" in data["result"]["text"]
    assert data["progressStatus"] == "solved"
    html = make_app(docs_dir, client=Solved()).test_client().get(f"/labs/{lab.id}").get_data(as_text=True)
    assert '<div class="result ok" id="check-result"' in html and "&lt;b&gt;NM2-118342" in html

    class Broken(PreviewClient):
        def lab(self, lab_id):
            return {**super().lab(lab_id), "status": "error", "error": "seed failed"}

    data = make_app(docs_dir, client=Broken()).test_client().get(f"/api/labs/{lab.id}/status").get_json()
    assert data["result"]["kind"] == "err" and "seed failed" in data["result"]["text"]


def test_validator_down_pages_still_render(docs_dir):
    class Down(PreviewClient):
        def __getattribute__(self, name):
            if name in ("labs", "lab", "environment", "progress", "activity", "mailbox"):
                def fail(*_a, **_k):
                    raise ServiceError("validator unreachable (test)")
                return fail
            return super().__getattribute__(name)

    client = make_app(docs_dir, client=Down()).test_client()
    for path in ("/", f"/labs/{CATALOG.labs[0].id}", "/progress", "/mailbox", "/environment"):
        response = client.get(path)
        assert response.status_code == 200, path
        assert "validator unreachable (test)" in response.get_data(as_text=True)
    assert client.get(f"/api/labs/{CATALOG.labs[0].id}/status").get_json()["result"]["kind"] == "err"


# ---------------------------------------------------------------------------- actions, CSRF and Origin
def test_post_with_foreign_origin_is_refused(client):
    token = csrf_of(client)
    lab_id = CATALOG.labs[0].id
    response = client.post(f"/labs/{lab_id}/hint", data={"csrf_token": token},
                           headers={"Origin": "http://127.0.0.1:8680"})
    assert response.status_code == 403
    response = client.post("/progress/reset", data={"csrf_token": token}, headers={"Origin": "null"})
    assert response.status_code == 403


def test_post_without_csrf_token_is_refused(client):
    csrf_of(client)
    response = client.post(f"/labs/{CATALOG.labs[0].id}/hint", data={}, headers={"Origin": "http://localhost"})
    assert response.status_code == 400


def test_hints_are_revealed_one_at_a_time(client):
    lab = CATALOG.labs[0]
    token = csrf_of(client)
    for n in (1, 2):
        response = client.post(f"/labs/{lab.id}/hint", data={"csrf_token": token},
                               headers={"Origin": "http://localhost"})
        assert response.status_code == 303 and response.headers["Location"].endswith("#hints")
        html = client.get(f"/labs/{lab.id}").get_data(as_text=True)
        assert html.count('<div class="hint">') == n
    progress = client.get("/progress").get_data(as_text=True)
    assert f"2 of {len(lab.hints)} hints revealed" in progress


def test_solution_viewed_is_recorded(app, client):
    lab = CATALOG.labs[0]
    token = csrf_of(client)
    response = client.post(f"/labs/{lab.id}/solution", headers={"X-CSRF-Token": token, "Origin": "http://localhost"})
    assert response.status_code == 200 and response.get_json() == {"ok": True}
    assert app.extensions["nexamart2_academy"].client.progress()["progress"][lab.id]["solutionViewed"] is True


def test_launch_redirects_to_the_shop(client):
    token = csrf_of(client)
    lab_id = CATALOG.labs[0].id
    response = client.post(f"/labs/{lab_id}/launch", data={"csrf_token": token, "mode": "secure"})
    assert response.status_code == 303
    assert response.headers["Location"] == f"{SHOP}/session/start?ticket=preview"
    assert client.post(f"/labs/{lab_id}/launch", data={"csrf_token": token, "mode": "other"}).status_code == 400


def test_launch_while_preparing_flashes(docs_dir):
    class Preparing(PreviewClient):
        def launch(self, lab_id, mode):
            raise ServiceError("validator answered HTTP 409 (preparing)", status=409, error="preparing")

    client = make_app(docs_dir, client=Preparing()).test_client()
    lab_id = CATALOG.labs[0].id
    response = client.post(f"/labs/{lab_id}/launch", data={"csrf_token": csrf_of(client), "mode": "vulnerable"})
    assert response.status_code == 303 and response.headers["Location"].endswith(f"/labs/{lab_id}")
    assert "still being prepared" in client.get(f"/labs/{lab_id}").get_data(as_text=True)


def test_progress_and_environment_actions(client):
    token = csrf_of(client)
    response = client.post("/progress/reset", data={"csrf_token": token})
    assert response.status_code == 303
    response = client.post("/labs/reset-all", data={"csrf_token": token})
    assert response.status_code == 303
    response = client.post("/environment/stop", data={"csrf_token": token})
    assert response.status_code == 303 and response.headers["Location"] == f"{SHOP}/session/end"
    html = client.get("/progress").get_data(as_text=True)
    for label in ("Reset all progress", "Reset all labs", "Return NexaMart2 to the live store", "Recent activity"):
        assert label in html


# ---------------------------------------------------------------------------- extra pages
def test_accounts_page(client):
    html = client.get("/accounts").get_data(as_text=True)
    for text in ("jordan.blake@example.net", "Jordan-Shops-2026", "sam.ortiz", "Support-Desk-2026", "lee.nakamura",
                 "Flagship-Store-2026", "noor.haddad", "Insights-2026", "partners@trailhead-media.example",
                 "Trailhead-2026", "seller@copperleaf.example", "Copperleaf-2026", "/admin/login", "/account/login",
                 "swiftship", "Swiftship-2026", "copperleaf-erp", "Copperleaf-ERP-2026", "/partners/portal"):
        assert text in html


def test_mailbox_escapes_bodies_and_links_account_paths(docs_dir):
    class Mail(PreviewClient):
        def mailbox(self, lab_id=None):
            return {"lab": "OPR-01", "mail": [
                {"to": "jordan.blake@example.net", "subject": "Old", "body": "first", "kind": "notice",
                 "sentAt": "2026-12-01T09:00:00+00:00"},
                {"to": "jordan.blake@example.net", "subject": "Reset <your> password", "kind": "password-reset",
                 "body": "Hi <script>alert(1)</script>,\nOpen /account/reset?token=ab\"c&x=1. Thanks",
                 "sentAt": "2026-12-01T10:00:00+00:00"}]}

    html = make_app(docs_dir, client=Mail()).test_client().get("/mailbox").get_data(as_text=True)
    assert "<script>alert(1)" not in html and "&lt;script&gt;alert(1)&lt;/script&gt;" in html
    assert "Reset &lt;your&gt; password" in html
    assert f'<a href="{SHOP}/account/reset?token=ab" target="_blank" rel="noopener noreferrer">' in html
    assert html.index("Reset &lt;your&gt; password") < html.index(">Old<")


def test_mail_body_linkify_rules():
    html = str(mail_body_html("See /account/verify?code=1&a=2. Or http://x.example/account/no and x/account/no",
                              SHOP))
    assert f'href="{SHOP}/account/verify?code=1&amp;a=2"' in html
    assert html.count("<a ") == 1


def test_environment_page(docs_dir):
    # ACADEMY_PUBLIC_URL as compose sets it by default.
    client = make_app(docs_dir, academy_public_url="http://127.0.0.1:8690").test_client()
    html = client.get("/environment").get_data(as_text=True)
    for text in ("MongoDB 8.0.38", "Redis (search) 8.2.11", "CouchDB 3.5.3", "8680", "8690", "4000 ms",
                 "deprecates server-side JavaScript", "BOOL-02", "BLIND-02", "SEC-01", "SOAP-VH-02", "GQL-VH-04", "no admin UI"):
        assert text in html


def test_catalogue_intro_names_every_level_and_api(client):
    html = client.get("/").get_data(as_text=True)
    assert f"{len(CATALOG.labs)} labs on five levels, Beginner to Insane" in html and "REST, SOAP" in html and "GraphQL APIs" in html
    assert len(CATALOG.labs) == 71


def test_docs_render_safely(client):
    html = client.get("/docs").get_data(as_text=True)
    assert "Getting started" in html and "Security model" in html
    html = client.get("/docs/getting-started").get_data(as_text=True)
    prose = html.split('<article class="card card-pad prose">')[1].split("</article>")[0]
    assert "<h1>Getting started</h1>" in prose
    assert 'href="/docs/security-model"' in prose
    assert "<script>" not in prose and "&lt;script&gt;" in prose
    assert 'class="align-right"' in prose


def test_markdown_renderer_blocks_raw_html_and_bad_urls():
    out = mdrender.render('<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1)) [b](https://ok.example) '
                          '<b onmouseover="x()">t</b>\n\n```\n<script>\n```')
    assert "<img" not in out and "<b " not in out and "<script>" not in out
    assert "javascript:" not in out and 'href="https://ok.example"' in out


# ---------------------------------------------------------------------------- manifests
def test_every_manifest_loads_with_unique_ids_and_orders():
    labs = load_labs(LABS_DIR)
    assert len(labs) >= 1
    ids = [lab.id for lab in labs]
    orders = [lab.order for lab in labs]
    assert len(set(ids)) == len(ids) and len(set(orders)) == len(orders)
    assert orders == sorted(orders)
    for lab in labs:
        assert lab.id in LAB_IDS, f"{lab.id} is not one of the range's lab ids"
        assert lab.path.parent.name == lab.id
        assert lab.cwe["primary"] == "CWE-943"
        assert len(lab.hints) >= 3


def _write_lab(root: Path, folder: str, data) -> Path:
    (root / folder).mkdir(parents=True)
    path = root / folder / "lab-manifest.yaml"
    path.write_text(data if isinstance(data, str) else yaml.safe_dump(data, sort_keys=False), encoding="utf-8")
    return path


def _good_manifest() -> dict:
    return yaml.safe_load(CATALOG.labs[0].path.read_text(encoding="utf-8"))


BROKEN_CASES = {
    "missing key": (lambda d: d.pop("root_cause"), "root_cause"),
    "missing nested key": (lambda d: d["application"].pop("query_context"), "application.query_context"),
    "bad category": (lambda d: d.update(category="sqli"), "category"),
    "bad difficulty": (lambda d: d.update(difficulty="Expert"), "difficulty"),
    "bad engine": (lambda d: d.update(engine="mysql"), "engine"),
    "wrong cwe": (lambda d: d["cwe"].update(primary="CWE-89"), "CWE-943"),
    "too few hints": (lambda d: d.update(hints=d["hints"][:2]), "3 hints"),
    "walkthrough step without text": (lambda d: d["solution"].update(walkthrough=[{"code": "x"}]), "walkthrough"),
    "code path outside the shop": (lambda d: d["code"].update(vulnerable="services/shop/src/../../../etc/passwd"),
                                   "code.vulnerable"),
    "order not an integer": (lambda d: d.update(order="one"), "order"),
}


@pytest.mark.parametrize("case", sorted(BROKEN_CASES))
def test_broken_manifest_is_rejected(tmp_path, docs_dir, case):
    mutate, expected = BROKEN_CASES[case]
    data = _good_manifest()
    mutate(data)
    path = _write_lab(tmp_path / "labs", data["id"] if isinstance(data.get("id"), str) else "OPR-01", data)
    with pytest.raises(ManifestError) as err:
        load_labs(tmp_path / "labs")
    assert str(path) in str(err.value) and expected in str(err.value)
    with pytest.raises(ManifestError):
        make_app(docs_dir, labs_dir=tmp_path / "labs")


def test_manifest_id_must_match_folder_and_yaml_must_parse(tmp_path):
    data = _good_manifest()
    path = _write_lab(tmp_path / "a", "ZZZ-99", data)
    with pytest.raises(ManifestError, match="does not match its folder"):
        load_labs(tmp_path / "a")
    bad = _write_lab(tmp_path / "b", "OPR-01", "id: OPR-01\ntitle: [unclosed\n")
    with pytest.raises(ManifestError, match="invalid YAML") as err:
        load_manifest(bad, "OPR-01")
    assert str(bad) in str(err.value)
    shutil.rmtree(tmp_path / "b")
    (tmp_path / "c" / "OPR-02").mkdir(parents=True)
    with pytest.raises(ManifestError, match="missing"):
        load_labs(tmp_path / "c")


def test_duplicate_order_is_rejected(tmp_path):
    first = _good_manifest()
    second = _good_manifest()
    second["id"] = "OPR-02"
    _write_lab(tmp_path, first["id"], first)
    _write_lab(tmp_path, "OPR-02", second)
    with pytest.raises(ManifestError, match="order"):
        load_labs(tmp_path)


# ---------------------------------------------------------------------------- placeholders
def test_fill_placeholders():
    facts = {"target_order": "NM2-111111", "admin_email": "admin@nexamart2.example", "northwind": None}
    text = 'Order {target_order} for {admin_email}; seller {northwind}; key {seller_api_key}; {"a": {"b": 1}} {other}'
    filled = fill_placeholders(text, facts)
    assert filled == ('Order NM2-111111 for admin@nexamart2.example; seller {northwind}; key {seller_api_key}; '
                      '{"a": {"b": 1}} {other}')
    nested = fill_placeholders({"a": ["{target_order}", {"b": "x{target_order}y"}], "n": 3}, facts)
    assert nested == {"a": ["NM2-111111", {"b": "xNM2-111111y"}], "n": 3}
    assert fill_placeholders("{target_order}", None) == "{target_order}"
    assert fill_placeholders("{ target_order }", facts) == "{ target_order }"


# ---------------------------------------------------------------------------- code regions
SAMPLE_JS = """'use strict';
// #region NM2:TEST-01 vulnerable
async function find(db, q) {
  // #region inner note
  const x = `<b>${q.name}</b>`;
  // #endregion
  return db.collection('users').findOne({ name: q.name, $where: "1" });
}
// #endregion
// #region NM2:TEST-01 secure
async function find(db, q) {
  return db.collection('users').findOne({ name: { $eq: String(q.name) } });
}
// #endregion
// #region NM2:TEST-02 vulnerable
const unterminated = 1;
"""


def test_extract_region_on_a_sample_file(tmp_path):
    src = tmp_path / "code" / "src" / "vulnerable"
    src.mkdir(parents=True)
    (src / "sample.js").write_text(SAMPLE_JS, encoding="utf-8")
    lines, first = extract_region(SAMPLE_JS, "NM2:TEST-01", "vulnerable")
    assert first == 3 and lines[0].startswith("async function find") and lines[-1] == "}"
    assert any("#region inner note" in line for line in lines), "nested regions stay whole"
    lines, first = extract_region(SAMPLE_JS, "NM2:TEST-01", "secure")
    assert first == 11 and len(lines) == 3
    assert extract_region(SAMPLE_JS, "NM2:TEST-0", "vulnerable") is None
    assert extract_region(SAMPLE_JS, "NM2:TEST-02", "vulnerable") is None  # no #endregion
    assert extract_region(SAMPLE_JS, "NM2:TEST-03", "secure") is None

    view = render_region(tmp_path / "code", "services/shop/src/vulnerable/sample.js", "NM2:TEST-01", "vulnerable")
    assert view["available"] and (view["start"], view["end"]) == (3, 8)
    joined = "".join(line["html"] for line in view["lines"])
    assert "<b>" not in joined and "&lt;b&gt;" in joined
    assert [line["number"] for line in view["lines"] if line["sink"]] == [7]
    missing = render_region(tmp_path / "code", "services/shop/src/vulnerable/none.js", "NM2:TEST-01", "vulnerable")
    assert not missing["available"]
    assert source_path(tmp_path / "code", "services/shop/src/../../secret.js") is None
    assert source_path(tmp_path / "code", "services/other/x.js") is None


def test_highlight_keeps_lines_balanced():
    code = "const a = `x\ny`; /* c1\nc2 */ db.find({ $ne: 'q' })"
    lines = highlight(code)
    assert len(lines) == 3
    for line in lines:
        assert line.count("<span") == line.count("</span>")


# ---------------------------------------------------------------------------- shipped files and entry point
def test_static_files_are_the_shared_templates():
    static = ACADEMY_DIR / "nexamart2_academy" / "static"
    css = (static / "academy.css").read_text(encoding="utf-8")
    lab_part = css.split("/* lab-specific */", 1)
    assert len(lab_part) == 2, "lab-specific CSS sits under a /* lab-specific */ comment"
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(", lab_part[1]), "no raw colours in lab CSS"
    for name in ("armour-infosec-on-dark-320.png", "armour-infosec-shield-32.png", "armour-infosec-shield-192.png"):
        assert (static / "brand" / name).is_file()
    if not TEMPLATES.is_dir():
        pytest.skip("shared templates folder not available")
    template_css = (TEMPLATES / "academy-layout" / "academy.css").read_text(encoding="utf-8")
    assert css.startswith(template_css), "academy.css starts with the unchanged shared stylesheet"
    assert (static / "theme.js").read_bytes() == (TEMPLATES / "academy-layout" / "theme.js").read_bytes()
    for name in ("armour-infosec-on-dark-320.png", "armour-infosec-shield-32.png", "armour-infosec-shield-192.png"):
        assert (static / "brand" / name).read_bytes() == (TEMPLATES / "brand" / name).read_bytes()


def test_wsgi_preview_mode(monkeypatch):
    monkeypatch.setenv("NEXAMART2_PREVIEW", "1")
    monkeypatch.setenv("NEXAMART2_LABS_DIR", str(LABS_DIR))
    sys.modules.pop("nexamart2_academy.wsgi", None)
    wsgi = importlib.import_module("nexamart2_academy.wsgi")
    assert isinstance(wsgi.app.extensions["nexamart2_academy"].client, PreviewClient)
    assert wsgi.app.config["SESSION_COOKIE_NAME"] == "nexamart2_academy_sid"
    assert wsgi.app.test_client().get("/").status_code == 200
    sys.modules.pop("nexamart2_academy.wsgi", None)


# ---------------------------------------------------------------------------- the address the range is published on
# `./nexamart2 up 192.168.1.7` sets SHOP_PUBLIC_URL and ACADEMY_PUBLIC_URL to that address for one run.
LAN_SHOP, LAN_ACADEMY = "http://192.168.1.7:8680", "http://192.168.1.7:8690"


@pytest.fixture()
def lan_client(docs_dir):
    return make_app(docs_dir, client=PreviewClient(shop_public_url=LAN_SHOP), shop_public_url=LAN_SHOP,
                    academy_public_url=LAN_ACADEMY).test_client()


def test_addresses_are_loopback_by_default(client):
    env = client.get("/environment").get_data(as_text=True)
    assert ">127.0.0.1:8680</a>" in env and "published on 127.0.0.1 only" in env
    assert "trusted, isolated lab network" not in env
    assert "Everything runs on 127.0.0.1:8680." in client.get("/accounts").get_data(as_text=True)
    assert "http://127.0.0.1:8680/giftcards/balance" in client.get("/labs/BOOL-01").get_data(as_text=True)


@pytest.mark.parametrize("path", ["/", "/progress", "/accounts", "/mailbox", "/environment", "/labs/BOOL-01",
                                  "/labs/OPR-01", "/labs/REST-01"])
def test_links_follow_the_published_address(lan_client, path):
    response = lan_client.get(path)
    html = response.get_data(as_text=True)
    assert response.status_code == 200
    assert "127.0.0.1:8680" not in html and "127.0.0.1:8690" not in html
    topbar = html.split('<header class="topbar">')[1].split("</header>")[0]
    assert f'<a href="{LAN_SHOP}/" target="_blank" rel="noopener">Open NexaMart2 ↗</a>' in topbar
    assert f"form-action 'self' {LAN_SHOP}" in response.headers["Content-Security-Policy"]


def test_pages_name_the_published_address(lan_client):
    env = lan_client.get("/environment").get_data(as_text=True)
    assert ">192.168.1.7:8680</a>" in env and "<dd>192.168.1.7:8690</dd>" in env
    assert "published on 192.168.1.7 only" in env and "trusted, isolated lab network" in env
    accounts = lan_client.get("/accounts").get_data(as_text=True)
    assert f'href="{LAN_SHOP}/account/login"' in accounts and "Everything runs on 192.168.1.7:8680." in accounts
    assert f"{LAN_SHOP}/session/end" in lan_client.get("/progress").get_data(as_text=True)
    lab = lan_client.get("/labs/BOOL-01").get_data(as_text=True)
    assert f's.get(&#34;{LAN_SHOP}/giftcards&#34;)' in lab or f's.get("{LAN_SHOP}/giftcards")' in lab


def test_launch_and_origin_check_use_the_published_address(lan_client):
    lab_id = CATALOG.labs[0].id
    token = csrf_of(lan_client)
    response = lan_client.post(f"/labs/{lab_id}/launch", data={"csrf_token": token, "mode": "vulnerable"},
                               headers={"Origin": LAN_ACADEMY})
    assert response.status_code == 303
    assert response.headers["Location"].startswith(f"{LAN_SHOP}/session/start?ticket=")
    refused = lan_client.post(f"/labs/{lab_id}/launch", data={"csrf_token": token, "mode": "vulnerable"},
                              headers={"Origin": "http://127.0.0.1:8690"})
    assert refused.status_code == 403


# ---------------------------------------------------------------------------- solve notification (/__solve/)
SOLVE_DIR = ACADEMY_DIR / "nexamart2_academy" / "solve_notification"
SOLVE_TAG = '<script src="/__solve/notify.js" data-surface="academy"'


SOLVE_FILES = (("notify.js", "text/javascript"), ("notify-worker.js", "text/javascript"), ("notify.css", "text/css"))


def solve_app(docs_dir, preview=None, **config):
    preview = preview or PreviewClient()
    app = make_app(docs_dir, client=preview, academy_public_url="http://127.0.0.1:8690",
                   **{"SOLVE_KEEPALIVE_SECONDS": 0.4, "SOLVE_POLL_SECONDS": 0.05, **config})
    return app, preview


def no_cookie_no_cors(response) -> bool:
    return "Set-Cookie" not in response.headers and not any(
        h.lower().startswith("access-control-") for h in response.headers.keys())


def sse_blocks(text: str) -> list[tuple[str, object]]:
    """[("settings", {...}), ("solved", {...}), (":", "keepalive"), ...] from an event-stream text."""
    out = []
    for block in text.split("\n\n"):
        if not block.strip():
            continue
        if block.startswith(":"):
            out.append((":", block[1:].strip()))
            continue
        fields = dict(line.split(": ", 1) for line in block.splitlines())
        out.append((fields["event"], json.loads(fields["data"])))
    return out


class Stream:
    def __init__(self, client, **kw):
        self.response = client.get("/__solve/events", buffered=False, **kw)
        self.chunks = iter(self.response.response)
        self.text = ""

    def until(self, predicate, timeout: float = 8.0) -> list:
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            chunk = next(self.chunks)
            self.text += chunk.decode() if isinstance(chunk, bytes) else chunk
            if self.text.endswith("\n\n") and predicate(sse_blocks(self.text)):
                return sse_blocks(self.text)
        raise AssertionError(f"stream did not get there: {self.text!r}")

    def close(self):
        self.response.close()


def test_solve_files_are_the_shared_files_and_are_served_unchanged(docs_dir):
    if not TEMPLATES.is_dir():
        pytest.skip("shared templates folder not available")
    client = solve_app(docs_dir)[0].test_client()
    assert sorted(p.name for p in SOLVE_DIR.iterdir()) == sorted(name for name, _ in SOLVE_FILES)
    for name, ctype in SOLVE_FILES:
        shared = (TEMPLATES / "solve-notification" / name).read_bytes()
        assert (SOLVE_DIR / name).read_bytes() == shared, f"{name} differs from templates/solve-notification"
        r = client.get(f"/__solve/{name}")
        assert r.status_code == 200 and r.data == shared
        assert r.headers["Content-Type"].startswith(ctype)
        assert r.headers["Cache-Control"] == "max-age=3600"
        assert no_cookie_no_cors(r)


def test_solve_settings_contract(docs_dir):
    client = solve_app(docs_dir)[0].test_client()
    r = client.get("/__solve/settings")
    assert r.status_code == 200 and r.get_json() == {"in_app": True} and no_cookie_no_cors(r)
    # JSON from NexaMart2's origin, with no academy session or CSRF token: allowed; no cookie, no CORS header.
    r = client.post("/__solve/settings", json={"in_app": False}, headers={"Origin": "http://127.0.0.1:8680"})
    assert r.status_code == 204 and no_cookie_no_cors(r)
    assert client.get("/__solve/settings").get_json() == {"in_app": False}
    assert client.post("/__solve/settings", data={"in_app": "true"}).status_code == 415
    assert client.post("/__solve/settings", data='{"in_app": true}', content_type="text/plain").status_code == 415
    assert client.get("/__solve/settings").get_json() == {"in_app": False}, "a refused POST changes nothing"
    assert client.post("/__solve/settings", json={"in_app": "yes"}).status_code == 400
    assert client.post("/__solve/settings", json={}).status_code == 400
    assert client.post("/__solve/settings", data="{not json", content_type="application/json").status_code == 400
    assert client.post("/__solve/settings", json={"in_app": True}).status_code == 204
    assert client.get("/__solve/settings").get_json() == {"in_app": True}
    for method, path in (("get", "/__solve/"), ("get", "/__solve/other"), ("post", "/__solve/events"),
                         ("put", "/__solve/settings"), ("post", "/__solve/notify.js")):
        assert getattr(client, method)(path).status_code == 404, (method, path)


def test_solve_stream_replays_announces_and_follows_the_switch(docs_dir):
    app, preview = solve_app(docs_dir)
    preview.record_solve("OPR-02", 1, at=time.time() - 700)        # older than 10 minutes: not replayed
    preview.record_solve("OPR-01", 3, at=time.time() - 60)
    client = app.test_client()
    stream = Stream(client, headers={"Host": "192.168.1.7:8680"})
    try:
        assert stream.response.headers["Content-Type"].startswith("text/event-stream")
        assert stream.response.headers["Cache-Control"] == "no-cache"
        assert stream.response.headers["X-Accel-Buffering"] == "no"
        assert no_cookie_no_cors(stream.response)
        blocks = stream.until(lambda b: len(b) >= 2)
        assert blocks[0] == ("settings", {"in_app": True})
        name, solve = blocks[1]
        assert name == "solved" and set(solve) == {"lab", "title", "generation", "solved_at", "academy_url"}
        assert solve["lab"] == "OPR-01" and solve["title"] == CATALOG.get("OPR-01").title and solve["generation"] == 3
        assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", solve["solved_at"])
        assert solve["academy_url"] == "http://192.168.1.7:8690/labs/OPR-01", "on the address the page was loaded from"
        assert all(s.get("lab") != "OPR-02" for n, s in blocks if n == "solved")

        preview.record_solve("AUTH-01", 2)                            # a new solve, no academy page involved
        blocks = stream.until(lambda b: any(n == "solved" and s["lab"] == "AUTH-01" for n, s in b))
        new = [s for n, s in blocks if n == "solved" and s["lab"] == "AUTH-01"][0]
        assert new["generation"] == 2 and new["title"] == CATALOG.get("AUTH-01").title
        assert [s["lab"] for n, s in blocks if n == "solved"].count("OPR-01") == 1, "each solve is sent once"

        assert app.test_client().post("/__solve/settings", json={"in_app": False}).status_code == 204
        stream.until(lambda b: ("settings", {"in_app": False}) in b)
        stream.until(lambda b: (":", "keepalive") in b)
    finally:
        stream.close()


def test_replay_is_each_labs_current_solve_with_a_stable_time(docs_dir):
    app, preview = solve_app(docs_dir)
    preview.record_solve("OPR-01", 2, at=time.time() - 120)
    preview.record_solve("OPR-01", 3, at=time.time() - 60)        # the same lab again: only the latest is replayed
    preview.record_solve("AUTH-01", 1, at=time.time() - 30)
    client = app.test_client()
    first, second = Stream(client), Stream(client)
    try:
        replays = [[s for n, s in st.until(lambda b: sum(n == "solved" for n, _ in b) >= 2) if n == "solved"]
                   for st in (first, second)]
        assert [(s["lab"], s["generation"]) for s in replays[0]] == [("OPR-01", 3), ("AUTH-01", 1)], "oldest first"
        assert replays[0] == replays[1], "solved_at (and everything else) is the same in every replay"
    finally:
        first.close()
        second.close()
    preview.reset("OPR-01")                                        # what the validator's reset leaves in lab_state
    late = Stream(client)
    try:
        blocks = late.until(lambda b: len(b) >= 1)
        late.until(lambda b: (":", "keepalive") in b)
        assert [s["lab"] for n, s in sse_blocks(late.text) if n == "solved"] == ["AUTH-01"], \
            "after a reset the replay no longer includes that lab's earlier solve"
        assert blocks[0][0] == "settings"
    finally:
        late.close()


def test_a_solve_recorded_by_one_process_reaches_a_stream_held_by_another(docs_dir):
    # Two academy apps stand for two server processes: each has its own reader, they share only the store
    # (here the preview client, in the range the validator's MongoDB).
    store = PreviewClient()
    one, _ = solve_app(docs_dir, store)
    two, _ = solve_app(docs_dir, store)
    held = Stream(two.test_client())
    try:
        held.until(lambda b: ("settings", {"in_app": True}) in b)
        store.record_solve("OPR-03", 4)                               # recorded elsewhere, not through `two`
        held.until(lambda b: any(n == "solved" and s["lab"] == "OPR-03" and s["generation"] == 4 for n, s in b))
        assert one.test_client().post("/__solve/settings", json={"in_app": False}).status_code == 204
        held.until(lambda b: ("settings", {"in_app": False}) in b)
    finally:
        held.close()


def test_open_streams_are_capped_per_process_and_closing_frees_a_place(docs_dir):
    app, _ = solve_app(docs_dir, SOLVE_STREAM_LIMIT=2)
    client = app.test_client()
    streams = [Stream(client), Stream(client)]
    try:
        for st in streams:
            st.until(lambda b: len(b) >= 1)
        refused = client.get("/__solve/events")
        assert refused.status_code == 503 and refused.headers["Retry-After"] == "5"
        assert client.get("/labs/OPR-01").status_code == 200, "pages are still served"
        streams.pop().close()
        again = Stream(client)
        streams.append(again)
        assert again.response.status_code == 200
        again.until(lambda b: len(b) >= 1)
    finally:
        for st in streams:
            st.close()


def test_academy_url_on_the_academy_origin(docs_dir):
    app, preview = solve_app(docs_dir)
    preview.record_solve("CDB-01", 1)
    stream = Stream(app.test_client(), headers={"Host": "127.0.0.1:8690"})
    try:
        blocks = stream.until(lambda b: any(n == "solved" for n, _ in b))
        assert [s for n, s in blocks if n == "solved"][0]["academy_url"] == "http://127.0.0.1:8690/labs/CDB-01"
    finally:
        stream.close()


def test_every_academy_page_loads_the_solve_script(client):
    for path in ("/", "/progress", "/accounts", "/mailbox", "/environment", "/docs", "/labs/OPR-01"):
        html = client.get(path).get_data(as_text=True)
        head = html.split("</head>")[0]
        assert head.count(SOLVE_TAG) == 1, path
        assert head.index('src="/static/theme.js"') < head.index(SOLVE_TAG), "after theme.js"
        tag = re.search(re.escape(SOLVE_TAG) + r'[^>]*>', head).group(0)
        if path.startswith("/labs/"):
            assert tag == SOLVE_TAG + ' data-lab="OPR-01" defer>'
        else:
            assert tag == SOLVE_TAG + " defer>"


def test_solve_switch_on_the_lab_and_progress_pages(client):
    switch = ('<div class="solve-switch" data-solve-switch role="group" aria-label="Solve message in NexaMart2">',
              '<span class="small muted">Solve message in NexaMart2:</span>',
              '<button type="button" class="btn btn-secondary" data-solve-value="on" aria-pressed="true">On</button>',
              '<button type="button" class="btn btn-secondary" data-solve-value="off" aria-pressed="false">Off</button>',
              '<button type="button" class="btn btn-secondary btn-block" data-solve-desktop>Desktop alerts</button>')
    lab = client.get("/labs/OPR-01").get_data(as_text=True)
    positions = [lab.index(part) for part in switch]
    assert positions == sorted(positions)
    assert lab.index("Open NexaMart2 ↗</a>", lab.index("Lab environment")) < positions[0] < lab.index('<hr class="rule">', positions[0]) \
        < lab.index("Check your solution")
    progress = client.get("/progress").get_data(as_text=True)
    row = progress.split('<div class="row actions-row">')[1].split("</div>\n\n")[0]
    assert all(part in row for part in switch)
    css = (ACADEMY_DIR / "nexamart2_academy" / "static" / "academy.css").read_text(encoding="utf-8").split("/* lab-specific */")[1]
    for rule in (".solve-switch { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }",
                 ".solve-switch .btn { padding: 4px 12px; }",
                 '.solve-switch .btn[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }'):
        assert rule in css
