"""Solve notification through the gateway (templates/solve-notification.md): /__solve/ on both origins, the
script tag on NexaMart2's HTML pages only, its Content-Security-Policy unchanged, a solve recorded by the validator
reaching streams held by the academy with no academy page open, the replay after a reset, and enough open streams
without starving the academy. How a lab is solved is the existing tests' business; this only checks that the solve
is announced."""
from __future__ import annotations

import json
import queue
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import requests
import yaml

from conftest import ACADEMY, SHOP, V, Shop

TAG = '<script src="/__solve/notify.js" data-surface="app" defer></script>'
SOLVE_FILES = Path("/srv/academy/nexamart2_academy/solve_notification")
DIRECT = {"vulnerable": "http://shop:3000", "secure": "http://shop-secure:3000"}
TOKENS = re.compile(r'(name="csrf-token" content|name="_csrf" value)="[^"]*"')
ACADEMY_PORT = 8690   # ACADEMY_PUBLIC_URL's port in compose; academy_url keeps it and takes the request's host
SHARED = (("notify.js", "text/javascript"), ("notify-worker.js", "text/javascript"), ("notify.css", "text/css"))
GATEWAY_STREAM_CAP = 20   # limit_conn solve_streams in services/gateway/nginx.conf, both ports together


def no_cookie_no_cors(response) -> bool:
    return "Set-Cookie" not in response.headers and not any(
        h.lower().startswith("access-control-") for h in response.headers)


def manifest_title(lab: str) -> str:
    return yaml.safe_load(Path(f"/srv/labs/{lab}/lab-manifest.yaml").read_text(encoding="utf-8"))["title"]


class Events:
    """An open /__solve/events stream, read on a thread into a queue of (event, data) and (":", comment)."""

    def __init__(self, base: str, host: str | None = None):
        headers = {"Accept": "text/event-stream"}
        if host:
            headers["Host"] = host
        self.response = requests.get(base + "/__solve/events", headers=headers, stream=True, timeout=(5, 60))
        assert self.response.status_code == 200, self.response.status_code
        assert self.response.headers["Content-Type"].startswith("text/event-stream")
        assert no_cookie_no_cors(self.response)
        self.items: queue.Queue = queue.Queue()
        self.seen: list = []
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        fields: dict = {}
        try:
            for line in self.response.iter_lines(decode_unicode=True):
                if line is None:
                    continue
                if line.startswith(":"):
                    self.items.put((":", line[1:].strip()))
                elif line == "":
                    if "event" in fields:
                        self.items.put((fields["event"], json.loads(fields.get("data", "null"))))
                    fields = {}
                else:
                    key, _, value = line.partition(": ")
                    fields[key] = value
        except (requests.RequestException, ValueError, AttributeError):
            pass

    def wait(self, predicate, timeout: float):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            try:
                item = self.items.get(timeout=max(0.05, end - time.monotonic()))
            except queue.Empty:
                break
            self.seen.append(item)
            if predicate(item):
                return item, time.monotonic()
        raise AssertionError(f"not received within {timeout} s; got {self.seen}")

    def quiet(self, predicate, seconds: float) -> None:
        """Nothing matching `predicate` arrives for `seconds`."""
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            try:
                item = self.items.get(timeout=max(0.05, end - time.monotonic()))
            except queue.Empty:
                return
            self.seen.append(item)
            assert not predicate(item), f"unexpected {item}"

    def close(self):
        self.response.close()


def set_in_app(base: str, value: bool) -> None:
    assert requests.post(base + "/__solve/settings", json={"in_app": value}, timeout=10).status_code == 204


# ------------------------------------------------------------------ the switch
def test_switch_starts_on_and_takes_json_only_on_both_origins():
    for base in (SHOP, ACADEMY):
        r = requests.get(base + "/__solve/settings", timeout=10)
        assert r.status_code == 200 and r.json() == {"in_app": True}, base
        assert no_cookie_no_cors(r)
        # No academy session or CSRF token, from either origin: the switch is outside the academy's own rules.
        r = requests.post(base + "/__solve/settings", json={"in_app": True}, timeout=10,
                          headers={"Origin": base.replace("gateway", "127.0.0.1")})
        assert r.status_code == 204 and no_cookie_no_cors(r), base
    try:
        set_in_app(SHOP, False)
        for base in (SHOP, ACADEMY):
            assert requests.get(base + "/__solve/settings", timeout=10).json() == {"in_app": False}
        assert requests.post(ACADEMY + "/__solve/settings", data={"in_app": "true"}, timeout=10).status_code == 415
        assert requests.post(SHOP + "/__solve/settings", data='{"in_app": true}',
                             headers={"Content-Type": "text/plain"}, timeout=10).status_code == 415
        assert requests.post(SHOP + "/__solve/settings", json={"in_app": "on"}, timeout=10).status_code == 400
        assert requests.get(SHOP + "/__solve/settings", timeout=10).json() == {"in_app": False}, "refused: unchanged"
    finally:
        set_in_app(ACADEMY, True)
    assert requests.get(SHOP + "/__solve/settings", timeout=10).json() == {"in_app": True}
    for base in (SHOP, ACADEMY):
        assert requests.get(base + "/__solve/nothing", timeout=10).status_code == 404
        assert requests.get(base + "/__solve/", timeout=10).status_code == 404


def test_switch_change_reaches_open_streams_within_a_second():
    shop, academy = Events(SHOP), Events(ACADEMY)
    try:
        for s in (shop, academy):
            s.wait(lambda i: i == ("settings", {"in_app": True}), 10)
        start = time.monotonic()
        set_in_app(ACADEMY, False)
        for s in (shop, academy):
            _, at = s.wait(lambda i: i == ("settings", {"in_app": False}), 5)
            assert at - start < 1.5, f"settings event after {at - start:.2f} s"
        set_in_app(SHOP, True)
        for s in (shop, academy):
            s.wait(lambda i: i == ("settings", {"in_app": True}), 5)
    finally:
        shop.close()
        academy.close()
        set_in_app(SHOP, True)


def test_stream_keepalive_passes_the_gateway():
    s = Events(SHOP)
    try:
        s.wait(lambda i: i[0] == "settings", 10)
        s.wait(lambda i: i == (":", "keepalive"), 20)
    finally:
        s.close()


def test_sixteen_open_streams_do_not_starve_the_academy_pages():
    streams = [Events(SHOP if i % 2 else ACADEMY) for i in range(16)]
    try:
        for s in streams:
            s.wait(lambda i: i[0] == "settings", 10)
        for page in ("/", "/labs/OPR-01", "/progress"):
            start = time.monotonic()
            assert requests.get(ACADEMY + page, timeout=10).status_code == 200, page
            assert time.monotonic() - start < 5, f"{page} took {time.monotonic() - start:.1f} s"
        set_in_app(SHOP, False)
        for s in streams:
            s.wait(lambda i: i == ("settings", {"in_app": False}), 5)
    finally:
        for s in streams:
            s.close()
        set_in_app(SHOP, True)


def test_the_gateway_caps_open_streams_per_client_and_frees_them_on_close():
    held = []
    try:
        for i in range(GATEWAY_STREAM_CAP):
            held.append(Events(SHOP if i % 2 else ACADEMY))
        for s in held:
            s.wait(lambda i: i[0] == "settings", 10)
        for base in (SHOP, ACADEMY):
            with requests.get(base + "/__solve/events", stream=True, timeout=10) as r:
                assert r.status_code == 503, (base, r.status_code)
        assert requests.get(ACADEMY + "/progress", timeout=10).status_code == 200
    finally:
        for s in held:
            s.close()
    end, status = time.monotonic() + 5, None
    while time.monotonic() < end:
        with requests.get(SHOP + "/__solve/events", stream=True, timeout=10) as r:
            status = r.status_code
        if status == 200:
            break
        time.sleep(0.2)
    assert status == 200, "closed streams give their places back"


# ------------------------------------------------------------------ the shared files
def test_script_worker_and_stylesheet_are_the_shipped_files_on_both_origins():
    assert sorted(p.name for p in SOLVE_FILES.iterdir()) == sorted(name for name, _ in SHARED)
    for base in (SHOP, ACADEMY):
        for name, ctype in SHARED:
            r = requests.get(f"{base}/__solve/{name}", timeout=10)
            assert r.status_code == 200 and r.content == (SOLVE_FILES / name).read_bytes(), (base, name)
            assert r.headers["Content-Type"].startswith(ctype)
            assert r.headers["Cache-Control"] == "max-age=3600"
            assert no_cookie_no_cors(r)


# ------------------------------------------------------------------ the gateway and NexaMart2's pages
@pytest.mark.parametrize("build", ["vulnerable", "secure"])
def test_app_pages_get_the_script_and_keep_their_headers(build):
    via, direct = requests.Session(), requests.Session()
    via.cookies.set("nexamart2_build", build)
    for path in ("/", "/products", "/account/login", "/no-such-page"):
        g = via.get(SHOP + path, timeout=30)
        d = direct.get(DIRECT[build] + path, timeout=30)
        assert g.status_code == d.status_code, path
        assert g.headers["Content-Type"].startswith("text/html")
        assert g.text.count(TAG) == 1 and g.text.count("</body>") == 1, path
        assert g.text.index(TAG) + len(TAG) == g.text.index("</body>"), "the tag sits right before </body>"
        assert "__solve" not in d.text, "NexaMart2's own pages do not carry the tag"
        for header in ("Content-Security-Policy", "X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy"):
            assert g.headers.get(header) == d.headers.get(header), f"{path}: {header} changed"
        assert "script-src 'self'" in g.headers["Content-Security-Policy"]
        assert TOKENS.sub("", g.text.replace(TAG, "")) == TOKENS.sub("", d.text), f"{path}: only the tag is added"


def test_json_and_assets_pass_unchanged():
    for path in ("/healthz", "/api/account/email-available?email=nobody%40example.net", "/static/css/shop.css"):
        g = requests.get(SHOP + path, timeout=30)
        d = requests.get(DIRECT["vulnerable"] + path, timeout=30)
        assert g.status_code == d.status_code == 200, path
        assert g.content == d.content and b"__solve" not in g.content, path
        assert not g.headers["Content-Type"].startswith("text/html")


# ------------------------------------------------------------------ a solve reaches the stream
def test_a_solve_recorded_by_the_validator_reaches_streams_held_by_the_academy_and_a_reset_drops_its_replay():
    # The validator (its own container and process) records the solve when the shop reports the exploit; the
    # streams are held by the academy's process. They share only MongoDB, and no academy page is requested.
    lab = "OPR-01"
    V.reset(lab)
    st = V.wait_ready(lab)
    assert not st["solved"]
    streams = {"app": Events(SHOP), "lan": Events(SHOP, host="192.168.1.7:8680"), "academy": Events(ACADEMY)}
    try:
        for s in streams.values():
            s.wait(lambda i: i[0] == "settings", 10)
        # The lab tests solved OPR-01 minutes ago, in an earlier generation: after the reset it is not replayed.
        for s in streams.values():
            s.quiet(lambda i: i[0] == "solved" and i[1].get("lab") == lab, 1.5)
        start = time.monotonic()
        c = Shop(lab, "vulnerable")   # launched through the validator; no academy page is requested
        r = c.page("/orders/track", params={"order": st["facts"]["target_order"], "email[$ne]": "x"})
        assert r.status_code == 200 and st["facts"]["target_order"] in r.text
        expected_host = {"app": "gateway", "lan": "192.168.1.7", "academy": "gateway"}
        this = lambda i: i[0] == "solved" and i[1].get("lab") == lab and i[1].get("generation") == st["generation"]  # noqa: E731
        live = {}
        for name, s in streams.items():
            (_, solve), at = s.wait(this, 10)
            live[name] = solve
            assert at - start < 5, f"{name}: solve announced after {at - start:.1f} s"
            assert set(solve) == {"lab", "title", "generation", "solved_at", "academy_url"}
            assert solve["title"] == manifest_title(lab)
            assert solve["generation"] == st["generation"] == V.state(lab)["generation"]
            solved_at = datetime.strptime(solve["solved_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
            assert abs(datetime.now(timezone.utc) - solved_at) < timedelta(minutes=2)
            assert solve["academy_url"] == f"http://{expected_host[name]}:{ACADEMY_PORT}/labs/{lab}", name
        assert V.state(lab)["solved"]

        late = Events(SHOP)   # a page opened just after the solve still hears about it
        try:
            late.wait(lambda i: i[0] == "settings", 10)
            (_, replay), _ = late.wait(this, 5)
            assert replay == live["app"], "solved_at (and every other field) is the same in the replay"
            solved = [i[1] for i in late.seen if i[0] == "solved"]
            assert solved == sorted(solved, key=lambda x: x["solved_at"]), "replayed oldest first"
            assert [x["lab"] for x in solved].count(lab) == 1, "each lab's latest solve only"
        finally:
            late.close()

        V.reset(lab)
        V.wait_ready(lab)
        after = Events(SHOP)   # a page opened after the reset is not congratulated again
        try:
            after.wait(lambda i: i[0] == "settings", 10)
            after.quiet(lambda i: i[0] == "solved" and i[1].get("lab") == lab, 2)
        finally:
            after.close()
    finally:
        for s in streams.values():
            s.close()
        V.reset(lab)
        V.wait_ready(lab)
