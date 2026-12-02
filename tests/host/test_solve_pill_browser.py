#!/usr/bin/env python3
"""The solve notification in a real browser: NexaMart2's "Solve messages On | Off" pill shows on the app's first
launch only and until the learner picks On or Off in it (templates/solve-notification.md, "What the learner
sees"): the pick sets the switch and the pill goes for good. A tab without the pill still shows the toast and the
banner when a lab is solved. Standard library only.

It drives this machine's headless Chromium over the DevTools protocol, with a new profile and a fresh browser
context per test, against the DISPOSABLE test copy that ./nexamart2 test starts (NEXAMART2_TEST_PROJECT, for
example nexamart2-nosqli-test), through that copy's own gateway ports. It never touches the running range: the
launch ticket the copy's academy hands out names the range's public port, so only its path is used, on the copy.

    NEXAMART2_TEST_PROJECT=nexamart2-nosqli-test python3 tests/host/test_solve_pill_browser.py

Chromium is found as NEXAMART2_CHROMIUM, or chromium, chromium-browser, google-chrome or google-chrome-stable on
PATH. Without it the run fails (it is not skipped): install one or point NEXAMART2_CHROMIUM at it.
"""
from __future__ import annotations

import base64
import http.cookiejar
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

APP_DIR = Path(__file__).resolve().parents[2]
PROJECT = os.environ.get("NEXAMART2_TEST_PROJECT", "")
LAB = "OPR-01"
LAB_TITLE = re.search(r"^title:\s*(.+)$", (APP_DIR / "labs" / LAB / "lab-manifest.yaml").read_text(encoding="utf-8"),
                      re.M).group(1).strip()
KEY_LAUNCHED, KEY_FIRST_LAUNCH = "solve-notify:launched", "solve-notify:first-launch"


# ---------------------------------------------------------------------- the test copy
def compose(*args: str, timeout: int = 300) -> str:
    out = subprocess.run(["docker", "compose", "-p", PROJECT, *args], cwd=APP_DIR, capture_output=True, text=True,
                         timeout=timeout, check=False)
    if out.returncode != 0:
        raise AssertionError(f"docker compose {' '.join(args)} failed: {out.stderr[-800:]}")
    return out.stdout


def published(port: str) -> str:
    hostport = compose("port", "gateway", port).strip().splitlines()[0]
    assert hostport.startswith("127.0.0.1:"), f"the test copy must be on loopback, not {hostport}"
    return f"http://{hostport}"


def validator(method: str, path: str) -> dict:
    """The copy's validator API, called from inside its container (it is never published)."""
    code = ("import os,sys,urllib.request;"
            "r=urllib.request.Request('http://127.0.0.1:7100'+sys.argv[2],method=sys.argv[1],"
            "headers={'X-Academy-Token':os.environ.get('ACADEMY_TOKEN','')});"
            "print(urllib.request.urlopen(r,timeout=120).read().decode())")
    return json.loads(compose("exec", "-T", "validator", "python", "-c", code, method, path))


def reset_lab() -> dict:
    compose("exec", "-T", "validator", "python", "-m", "nexamart2_validator.reset_cli", LAB)
    end = time.monotonic() + 180
    while time.monotonic() < end:
        state = validator("GET", f"/v1/labs/{LAB}")
        if state.get("status") == "ready" and not state.get("solved"):
            return state
        time.sleep(1)
    raise AssertionError(f"{LAB} did not become ready after the reset")


def in_app(app: str) -> bool:
    with urllib.request.urlopen(app + "/__solve/settings", timeout=10) as r:
        return json.load(r)["in_app"]


def set_in_app(app: str, value: bool) -> None:
    req = urllib.request.Request(app + "/__solve/settings", data=json.dumps({"in_app": value}).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=10) as r:
        assert r.status == 204


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def solve_outside_the_browser(app: str, academy: str, target_order: str) -> None:
    """The learner's exploit, sent by a separate HTTP client: the browser's tabs only listen."""
    jar = http.cookiejar.CookieJar()
    no_follow = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar), _NoRedirect)
    html = no_follow.open(f"{academy}/labs/{LAB}", timeout=30).read().decode()
    token = re.search(r'name="csrf_token" value="([^"]+)"', html).group(1)
    form = urllib.parse.urlencode({"csrf_token": token, "mode": "vulnerable"}).encode()
    try:
        no_follow.open(urllib.request.Request(f"{academy}/labs/{LAB}/launch", data=form,
                                              headers={"Origin": academy}), timeout=60)
        raise AssertionError("the launch did not redirect")
    except urllib.error.HTTPError as exc:
        assert exc.code == 303, exc.code
        ticket = urllib.parse.urlsplit(exc.headers["Location"])
        exc.close()
    shop = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    shop.open(f"{app}{ticket.path}?{ticket.query}", timeout=60).read()       # on the copy, never the range
    query = urllib.parse.urlencode({"order": target_order, "email[$ne]": "x"})
    page = shop.open(f"{app}/orders/track?{query}", timeout=60).read().decode()
    assert target_order in page, "the exploit did not open the order"


# ---------------------------------------------------------------------- a small DevTools client (stdlib)
def find_chromium() -> str:
    for name in (os.environ.get("NEXAMART2_CHROMIUM", ""), "chromium", "chromium-browser", "google-chrome",
                 "google-chrome-stable"):
        path = shutil.which(name) if name else None
        if path:
            return path
    raise AssertionError("No Chromium found: install chromium (or Google Chrome) or set NEXAMART2_CHROMIUM")


class DevTools:
    """One headless Chromium with a new profile, spoken to over its browser WebSocket."""

    def __init__(self):
        self.profile = tempfile.TemporaryDirectory(prefix="nexamart2-browser-")
        self.proc = subprocess.Popen([find_chromium(), "--headless=new", "--remote-debugging-port=0",
                                      f"--user-data-dir={self.profile.name}", "--no-first-run",
                                      "--no-default-browser-check", "--disable-gpu", "--disable-extensions",
                                      "--window-size=1280,860", "about:blank"],
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        active = Path(self.profile.name) / "DevToolsActivePort"
        end = time.monotonic() + 20
        while not (active.is_file() and len(active.read_text().splitlines()) >= 2):
            if time.monotonic() > end or self.proc.poll() is not None:
                self.close()
                raise AssertionError("Chromium did not start its DevTools endpoint")
            time.sleep(0.1)
        port, path = active.read_text().splitlines()[:2]
        self.sock = socket.create_connection(("127.0.0.1", int(port)), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\n"
                           f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n")
                          .encode())
        self.buf = b""
        while b"\r\n\r\n" not in self.buf:
            self.buf += self.sock.recv(4096)
        head, self.buf = self.buf.split(b"\r\n\r\n", 1)
        assert b" 101 " in head.split(b"\r\n")[0], head[:200]
        self.next_id = 0

    def _exact(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("DevTools connection closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _send_frame(self, opcode: int, data: bytes) -> None:
        head = bytearray([0x80 | opcode])
        n = len(data)
        if n < 126:
            head.append(0x80 | n)
        elif n < 65536:
            head.append(0x80 | 126)
            head += n.to_bytes(2, "big")
        else:
            head.append(0x80 | 127)
            head += n.to_bytes(8, "big")
        mask = os.urandom(4)
        self.sock.sendall(bytes(head) + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def _message(self) -> dict:
        parts = b""
        while True:
            b0, b1 = self._exact(2)
            n = b1 & 0x7F
            if n == 126:
                n = int.from_bytes(self._exact(2), "big")
            elif n == 127:
                n = int.from_bytes(self._exact(8), "big")
            payload = self._exact(n)
            opcode = b0 & 0x0F
            if opcode == 0x8:
                raise ConnectionError("DevTools connection closed")
            if opcode == 0x9:
                self._send_frame(0xA, payload)
                continue
            if opcode in (0x0, 0x1, 0x2):
                parts += payload
                if b0 & 0x80:
                    return json.loads(parts)

    def call(self, method: str, params: dict | None = None, session: str | None = None) -> dict:
        self.next_id += 1
        msg = {"id": self.next_id, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        self._send_frame(0x1, json.dumps(msg).encode())
        while True:
            reply = self._message()
            if reply.get("id") == self.next_id:
                if "error" in reply:
                    raise AssertionError(f"{method}: {reply['error']}")
                return reply.get("result", {})

    def fresh_context(self) -> str:
        """A new browser context: its own cookies and storage, like a browser that never opened the app."""
        return self.call("Target.createBrowserContext")["browserContextId"]

    def tab(self, context: str) -> "Tab":
        target = self.call("Target.createTarget", {"url": "about:blank", "browserContextId": context})["targetId"]
        session = self.call("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
        self.call("Page.enable", session=session)
        self.call("Runtime.enable", session=session)
        return Tab(self, session)

    def close(self) -> None:
        try:
            self.sock.close()
        except (AttributeError, OSError):
            pass
        self.proc.terminate()
        try:
            self.proc.wait(10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait(10)
        self.profile.cleanup()


STATE_JS = """(() => {
  const top = document.querySelector('solve-notify-banner'), end = document.querySelector('solve-notify');
  const banner = top && top.shadowRoot && top.shadowRoot.querySelector('.banner');
  const root = end && end.shadowRoot;
  let launched = null, first = null;
  try { launched = localStorage.getItem('%s'); first = sessionStorage.getItem('%s'); } catch (e) {}
  return {ready: !!(top && end), path: location.pathname,
          pill: root ? [...root.querySelectorAll('.pill .pill-btn')].map(b => b.textContent + '=' + b.getAttribute('aria-pressed')) : null,
          hasPill: !!(root && root.querySelector('.pill')),
          toasts: root ? [...root.querySelectorAll('.toast')].map(t => t.textContent) : [],
          banner: banner && !banner.hidden ? banner.textContent : null, launched, first};
})()""" % (KEY_LAUNCHED, KEY_FIRST_LAUNCH)


def wait_for(predicate, timeout: float, what: str):
    end = time.monotonic() + timeout
    last = None
    while time.monotonic() < end:
        last = predicate()
        if last:
            return last
        time.sleep(0.2)
    raise AssertionError(f"timed out waiting for {what}")


class Tab:
    def __init__(self, devtools: DevTools, session: str):
        self.dt, self.session = devtools, session

    def js(self, expression: str):
        """Runs one of this file's own fixed expressions in the page (DevTools Runtime.evaluate); None while the
        page is between documents."""
        try:
            r = self.dt.call("Runtime.evaluate", {"expression": expression, "returnByValue": True}, self.session)
        except AssertionError:          # "Execution context was destroyed" during a navigation
            return None
        if "exceptionDetails" in r:
            return None
        return r["result"].get("value")

    def _loaded(self, path: str) -> dict:
        def ready():
            if self.js("document.readyState") != "complete":
                return None
            state = self.state()
            return state if state and state["ready"] and state["path"] == path else None
        return wait_for(ready, 30, f"{path} with the solve script")

    def open(self, url: str) -> dict:
        self.dt.call("Page.navigate", {"url": url}, self.session)
        return self._loaded(urllib.parse.urlsplit(url).path or "/")

    def reload(self) -> dict:
        path = self.js("location.pathname")
        self.js("window.__before_reload = 1")
        self.dt.call("Page.reload", {"ignoreCache": False}, self.session)
        wait_for(lambda: self.js("window.__before_reload === undefined"), 30, "the reload")
        return self._loaded(path)

    def state(self) -> dict | None:
        return self.js(STATE_JS)

    def click_pill(self, label: str) -> None:
        """A real mouse click (DevTools Input events) in the middle of the pill's On or Off button."""
        rect = self.js("""(() => {
          const root = document.querySelector('solve-notify').shadowRoot;
          const b = [...root.querySelectorAll('.pill .pill-btn')].find(x => x.textContent === %s);
          if (!b) return null;
          const r = b.getBoundingClientRect();
          return {x: r.left + r.width / 2, y: r.top + r.height / 2};
        })()""" % json.dumps(label))
        assert rect, f"no {label} button in the pill"
        for kind in ("mouseMoved", "mousePressed", "mouseReleased"):
            self.dt.call("Input.dispatchMouseEvent", {"type": kind, "x": rect["x"], "y": rect["y"], "button": "left",
                                                      "buttons": 1 if kind == "mousePressed" else 0,
                                                      "clickCount": 0 if kind == "mouseMoved" else 1}, self.session)


# ---------------------------------------------------------------------- the tests
@unittest.skipUnless(PROJECT, "set NEXAMART2_TEST_PROJECT to the disposable copy ./nexamart2 test starts")
class AppPillFirstLaunchOnly(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        assert PROJECT != "nexamart2-nosqli-range", "never drive the running range"
        cls.app, cls.academy = published("8080"), published("8090")
        set_in_app(cls.app, True)
        cls.dt = DevTools()

    @classmethod
    def tearDownClass(cls):
        cls.dt.close()
        set_in_app(cls.app, True)

    def has_pill(self, state: dict, where: str) -> None:
        self.assertTrue(state["hasPill"], f"{where}: the pill should show")
        self.assertEqual([p.split("=")[0] for p in state["pill"]], ["On", "Off"], where)

    def no_pill(self, state: dict, where: str) -> None:
        self.assertFalse(state["hasPill"], f"{where}: no pill after the first launch")

    def test_1_pill_on_every_page_of_the_first_tab_and_not_in_a_later_tab(self):
        context = self.dt.fresh_context()
        first = self.dt.tab(context)
        state = first.open(self.app + "/")
        self.has_pill(state, "first tab, first page")
        wait_for(lambda: (first.state() or {}).get("pill") == ["On=true", "Off=false"], 10, "the pill to show On")
        self.assertEqual((state["launched"], state["first"]), ("1", "1"), "the first launch is remembered")
        self.has_pill(first.reload(), "first tab, after a reload")
        self.has_pill(first.open(self.app + "/products"), "first tab, a second page")

        later = self.dt.tab(context)
        state = later.open(self.app + "/")
        self.no_pill(state, "a tab opened after the first")
        self.assertEqual((state["launched"], state["first"]), ("1", None))
        self.no_pill(later.open(self.app + "/products"), "the later tab, a second page")
        self.no_pill(later.reload(), "the later tab, after a reload")

        self.has_pill(first.open(self.app + "/account/login"), "the first tab keeps it on its other pages")

        other = self.dt.tab(self.dt.fresh_context())
        self.has_pill(other.open(self.app + "/"), "a fresh browser's first launch")

    def test_2_a_later_tab_without_the_pill_shows_the_toast_and_the_banner(self):
        set_in_app(self.app, True)
        facts = reset_lab()["facts"]
        try:
            context = self.dt.fresh_context()
            first = self.dt.tab(context)
            self.has_pill(first.open(self.app + "/"), "first tab")
            later = self.dt.tab(context)
            self.no_pill(later.open(self.app + "/products"), "later tab")

            solve_outside_the_browser(self.app, self.academy, facts["target_order"])
            state = wait_for(lambda: (lambda s: s if s and s["toasts"] and s["banner"] else None)(later.state()), 15,
                             "the toast and the banner in the later tab")
            self.assertIn(f"Lab solved: {LAB_TITLE}", state["toasts"][-1])
            self.assertIn("Congratulations, you solved the lab!", state["banner"])
            self.assertIn(LAB_TITLE, state["banner"])
            self.no_pill(state, "later tab after the solve")
            self.assertTrue(validator("GET", f"/v1/labs/{LAB}")["solved"])
        finally:
            reset_lab()

    def test_3_picking_off_in_the_pill_sets_the_switch_and_the_pill_goes_for_good(self):
        set_in_app(self.app, True)
        try:
            tab = self.dt.tab(self.dt.fresh_context())
            self.has_pill(tab.open(self.app + "/"), "first launch")
            wait_for(lambda: (tab.state() or {}).get("pill") == ["On=true", "Off=false"], 10, "the pill to show On")
            tab.click_pill("Off")
            wait_for(lambda: in_app(self.app) is False, 5, "GET /__solve/settings to answer in_app false")
            state = wait_for(lambda: (lambda s: s if s and not s["hasPill"] else None)(tab.state()), 5,
                             "the pill to go after the pick")
            self.assertEqual((state["launched"], state["first"]), ("1", None), "the tab's first-launch mark is cleared")
            self.no_pill(tab.reload(), "a reload of that tab")
            self.no_pill(tab.open(self.app + "/products"), "another page of that tab")
            self.assertIs(in_app(self.app), False, "the pick stands")
        finally:
            set_in_app(self.app, True)

    def test_4_picking_on_in_the_pill_removes_it_and_a_solve_still_shows_the_toast_and_the_banner(self):
        set_in_app(self.app, False)                   # so that the click is what turns it On
        facts = reset_lab()["facts"]
        try:
            tab = self.dt.tab(self.dt.fresh_context())
            self.has_pill(tab.open(self.app + "/"), "first launch")
            wait_for(lambda: (tab.state() or {}).get("pill") == ["On=false", "Off=true"], 10, "the pill to show Off")
            tab.click_pill("On")
            wait_for(lambda: in_app(self.app) is True, 5, "GET /__solve/settings to answer in_app true")
            wait_for(lambda: (lambda s: s if s and not s["hasPill"] else None)(tab.state()), 5, "the pill to go")
            self.no_pill(tab.reload(), "a reload of that tab")

            solve_outside_the_browser(self.app, self.academy, facts["target_order"])
            state = wait_for(lambda: (lambda s: s if s and s["toasts"] and s["banner"] else None)(tab.state()), 15,
                             "the toast and the banner after the pill went")
            self.assertIn(f"Lab solved: {LAB_TITLE}", state["toasts"][-1])
            self.assertIn("Congratulations, you solved the lab!", state["banner"])
            self.no_pill(state, "after the solve")
        finally:
            set_in_app(self.app, True)
            reset_lab()


if __name__ == "__main__":
    unittest.main(verbosity=2)
