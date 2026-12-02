"""Solve notification: the academy's half of the /__solve/ contract (templates/solve-notification.md).

It only announces solves; it never decides one. The validator records a solve when NexaMart2 reports what it did
(no academy page needs to be open, so there is no solve-check timer anywhere) and keeps each lab's current solve and
the range-wide in-app switch in its MongoDB. That store is the one source of truth: a stream held by any academy
process hears a solve recorded by any validator process.

    GET  /__solve/notify.js, notify-worker.js, notify.css   the shared files, unchanged, Cache-Control max-age=3600
    GET  /__solve/settings                                    {"in_app": true|false}
    POST /__solve/settings                                    JSON {"in_app": bool} -> 204; other types 415; 400
    GET  /__solve/events                                      text/event-stream: settings, solved, ": keepalive"

Each academy process has one reader (Feed) that, while any of its streams is open, reads the store through the
validator's /v1/solve every POLL_SECONDS and wakes its streams; it holds only the latest read. At most
STREAM_LIMIT streams are open per process (the rest of the gunicorn threads stay for pages), and a stream whose
client left gives its thread back within a poll. The gateway proxies NexaMart2's own /__solve/ here too. These
routes sit outside the academy's CSRF and session handling (see create_app) and set no cookie and no CORS header.
"""
from __future__ import annotations

import json
import select
import socket
import threading
import time
from pathlib import Path
from urllib.parse import quote, urlsplit

from flask import Blueprint, Response, abort, current_app, request

from .clients import ServiceError

REPLAY_SECONDS = 600       # a page opened up to 10 minutes after a solve still hears about it
KEEPALIVE_SECONDS = 15.0   # a comment line this often keeps proxies from closing the stream
POLL_SECONDS = 0.5         # how often a process's reader reads the shared store while a stream is open
STREAM_LIMIT = 32          # open streams per academy process; gunicorn runs 48 threads, the rest serve pages
FILES_DIR = Path(__file__).resolve().parent / "solve_notification"
FILES = {"notify.js": "text/javascript; charset=utf-8", "notify-worker.js": "text/javascript; charset=utf-8",
         "notify.css": "text/css; charset=utf-8"}
FILES_CACHE = "max-age=3600"   # one fetch an hour, not a revalidation per page load in the learner's proxy history
FEED = "nexamart2_solve_feed"
_FEED_LOCK = threading.Lock()

bp = Blueprint("solve", __name__)


def _academy():
    from . import EXTENSION
    return current_app.extensions[EXTENSION]


def _read(client) -> tuple[bool, list[dict]]:
    """The switch and each lab's solve of the replay window (current generation only), from the shared store."""
    data = client.solve_feed(REPLAY_SECONDS)
    in_app = data.get("in_app") if isinstance(data.get("in_app"), bool) else True
    solves = [s for s in data.get("solves") or [] if isinstance(s, dict) and isinstance(s.get("lab"), str)]
    return in_app, solves


def _key(solve: dict) -> tuple:
    """How the script tells solves apart: lab, generation and solved_at."""
    return solve.get("lab"), solve.get("generation"), solve.get("solvedAt")


class Feed:
    """This process's one reader of the shared store, fanned out to this process's open streams."""

    def __init__(self, client, poll: float, limit: int):
        self.client, self.poll, self.limit = client, poll, limit
        self.cond = threading.Condition()
        self.read_lock = threading.Lock()   # reads are serialised, so a higher version is always a later read
        self.wake = threading.Event()
        self.version = 0
        self.snapshot: tuple[bool, list[dict]] = (True, [])
        self.streams = 0
        self.reader: threading.Thread | None = None

    def join(self) -> bool:
        with self.cond:
            if self.streams >= self.limit:
                return False
            self.streams += 1
            if self.reader is None:
                self.reader = threading.Thread(target=self._run, name="solve-feed", daemon=True)
                self.reader.start()
            return True

    def leave(self) -> None:
        with self.cond:
            self.streams -= 1

    def refresh(self) -> tuple[int, tuple[bool, list[dict]]]:
        """Read the store now. If it cannot be read, the last read stands."""
        with self.read_lock:
            try:
                snapshot = _read(self.client)
            except ServiceError:
                snapshot = None
            with self.cond:
                if snapshot is not None and snapshot != self.snapshot:
                    self.snapshot = snapshot
                    self.version += 1
                    self.cond.notify_all()
                return self.version, self.snapshot

    def kick(self) -> None:
        """Read again now instead of at the next poll (the switch was just changed through this process)."""
        self.wake.set()

    def wait(self, version: int, timeout: float) -> tuple[int, tuple[bool, list[dict]]]:
        with self.cond:
            self.cond.wait_for(lambda: self.version != version, timeout)
            return self.version, self.snapshot

    def _run(self) -> None:
        while True:
            with self.cond:
                if self.streams <= 0:
                    self.reader = None
                    return
            self.refresh()
            self.wake.wait(self.poll)
            self.wake.clear()


def _feed() -> Feed:
    app = current_app._get_current_object()
    with _FEED_LOCK:
        feed = app.extensions.get(FEED)
        if feed is None:
            feed = app.extensions[FEED] = Feed(_academy().client,
                                               float(app.config.get("SOLVE_POLL_SECONDS", POLL_SECONDS)),
                                               int(app.config.get("SOLVE_STREAM_LIMIT", STREAM_LIMIT)))
        return feed


def _client_gone(sock) -> bool:
    """True once the client (the gateway) has closed the connection. Only where the server hands over the socket
    (gunicorn); elsewhere the next write finds out."""
    if sock is None:
        return False
    try:
        poller = select.poll()
        poller.register(sock, select.POLLIN | select.POLLRDHUP)
        ready = poller.poll(0)
        if not ready:
            return False
        if ready[0][1] & (select.POLLHUP | select.POLLERR | select.POLLRDHUP | select.POLLNVAL):
            return True
        return sock.recv(1, socket.MSG_PEEK) == b""
    except (OSError, ValueError):
        return True


def _host_only(host_header: str) -> str:
    """'192.168.1.7:8680' -> '192.168.1.7', '[::1]:8680' -> '[::1]'."""
    if host_header.startswith("["):
        return host_header[: host_header.index("]") + 1]
    return host_header.rsplit(":", 1)[0] if ":" in host_header else host_header


def _academy_base() -> str:
    """The academy on the address this request used: the page's host with the academy's published port."""
    public = urlsplit(_academy().settings.academy_public_url)
    host = _host_only(request.host or "")
    if public.port and host:
        return f"http://{host}:{public.port}"
    return f"http://{request.host}"


def _plain(status: int, text: str, headers: dict | None = None) -> Response:
    return Response(text + "\n", status=status, mimetype="text/plain",
                    headers={"Cache-Control": "no-store", **(headers or {})})


@bp.get("/__solve/<name>")
def files(name: str):
    if name == "settings":
        return settings_get()
    if name == "events":
        return events()
    path = FILES_DIR / name
    if name not in FILES or not path.is_file():
        abort(404)
    return Response(path.read_bytes(), content_type=FILES[name], headers={"Cache-Control": FILES_CACHE})


def settings_get():
    try:
        in_app, _ = _read(_academy().client)
    except ServiceError as exc:
        return _plain(503, f"settings unavailable: {exc}")
    return Response(json.dumps({"in_app": in_app}), mimetype="application/json", headers={"Cache-Control": "no-store"})


@bp.post("/__solve/settings")
def settings_post():
    if (request.headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
        return _plain(415, "send application/json")
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or not isinstance(body.get("in_app"), bool):
        return _plain(400, '{"in_app": true|false}')
    try:
        _academy().client.set_solve_settings(body["in_app"])
    except ServiceError as exc:
        return _plain(503, f"settings unavailable: {exc}")
    _feed().kick()
    return Response(status=204, headers={"Cache-Control": "no-store"})


def events():
    feed = _feed()
    base = _academy_base()
    titles = {lab.id: lab.title for lab in _academy().catalog.labs}
    keepalive = float(current_app.config.get("SOLVE_KEEPALIVE_SECONDS", KEEPALIVE_SECONDS))
    sock = request.environ.get("gunicorn.socket")
    if not feed.join():
        return _plain(503, "too many open solve streams, try again shortly", {"Retry-After": "5"})
    try:
        version, (in_app, solves) = feed.refresh()
    except BaseException:
        feed.leave()
        raise

    def public(solve: dict) -> dict:
        lab = solve["lab"]
        return {"lab": lab, "title": titles.get(lab, lab), "generation": solve.get("generation"),
                "solved_at": solve.get("solvedAt"), "academy_url": f"{base}/labs/{quote(lab, safe='')}"}

    def event(name: str, data: dict) -> str:
        return f"event: {name}\ndata: {json.dumps(data)}\n\n"

    def stream():
        seen_version, current = version, in_app
        sent = {_key(s) for s in solves}
        yield "".join([event("settings", {"in_app": in_app})] + [event("solved", public(s)) for s in solves])
        last = time.monotonic()
        while True:
            timeout = min(feed.poll, max(0.05, keepalive - (time.monotonic() - last)))
            now_version, (now_in_app, now_solves) = feed.wait(seen_version, timeout)
            if _client_gone(sock):
                return
            out = []
            if now_version != seen_version:
                seen_version = now_version
                if now_in_app != current:
                    current = now_in_app
                    out.append(event("settings", {"in_app": current}))
                for s in now_solves:
                    if _key(s) not in sent:
                        sent.add(_key(s))
                        out.append(event("solved", public(s)))
            if out:
                yield "".join(out)
                last = time.monotonic()
            elif time.monotonic() - last >= keepalive:
                yield ": keepalive\n\n"
                last = time.monotonic()

    response = Response(stream(), mimetype="text/event-stream",
                        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
    response.call_on_close(feed.leave)
    return response


@bp.route("/__solve/", defaults={"rest": ""}, methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
@bp.route("/__solve/<path:rest>", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
def unknown(rest: str):
    abort(404)
