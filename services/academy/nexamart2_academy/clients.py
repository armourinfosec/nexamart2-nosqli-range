"""The validator API client (the academy's only data source) and an offline PreviewClient.

Standard library only (urllib), so the academy also runs on a bare host Python for previews.
"""
from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from .catalog import LAB_IDS

MODES = ("vulnerable", "secure")
PROGRESS_EVENTS = ("started", "hint", "solution")


class ServiceError(Exception):
    """The validator was unreachable or answered with an error."""

    def __init__(self, message: str, status: int | None = None, error: str | None = None):
        super().__init__(message)
        self.status = status
        self.error = error  # the validator's {"error": ...} value, for example "preparing"


def _quote(lab_id: str) -> str:
    return urllib.parse.quote(lab_id, safe="")


class ValidatorClient:
    """GET/POST/DELETE the validator's academy API with the X-Academy-Token header."""

    def __init__(self, base_url: str, token: str, timeout: float = 10.0, reset_timeout: float = 120.0):
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout = timeout
        self.reset_timeout = reset_timeout

    def _call(self, method: str, path: str, body: dict | None = None, timeout: float | None = None) -> dict:
        headers = {"Accept": "application/json", "X-Academy-Token": self.token}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout) as resp:
                raw = resp.read()
        except urllib.error.HTTPError as exc:
            error = None
            try:
                error = (json.loads(exc.read() or b"{}") or {}).get("error")
            except (ValueError, AttributeError, OSError):
                pass
            raise ServiceError(f"validator answered HTTP {exc.code}" + (f" ({error})" if error else ""),
                               status=exc.code, error=error) from None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            raise ServiceError(f"validator unreachable ({reason})") from None
        try:
            payload = json.loads(raw or b"{}")
        except ValueError:
            raise ServiceError("validator sent invalid JSON") from None
        if not isinstance(payload, dict):
            raise ServiceError("validator sent an unexpected answer")
        return payload

    # ---------------------------------------------------------------- labs
    def labs(self) -> dict:
        return self._call("GET", "/v1/labs")

    # ---------------------------------------------------------------- solve notification (announcing only)
    def solve_feed(self, seconds: int = 600) -> dict:
        return self._call("GET", f"/v1/solve?seconds={int(seconds)}", timeout=5)

    def set_solve_settings(self, in_app: bool) -> dict:
        return self._call("POST", "/v1/solve/settings", {"in_app": bool(in_app)}, timeout=5)

    def lab(self, lab_id: str) -> dict:
        return self._call("GET", f"/v1/labs/{_quote(lab_id)}")

    def launch(self, lab_id: str, mode: str) -> dict:
        if mode not in MODES:
            raise ValueError("mode must be vulnerable or secure")
        return self._call("POST", f"/v1/labs/{_quote(lab_id)}/launch", {"mode": mode})

    def reset(self, lab_id: str) -> dict:
        return self._call("POST", f"/v1/labs/{_quote(lab_id)}/reset", {}, timeout=self.reset_timeout)

    def reset_all(self) -> dict:
        return self._call("POST", "/v1/reset-all", {}, timeout=self.reset_timeout)

    def stop(self) -> dict:
        return self._call("POST", "/v1/stop", {})

    # ---------------------------------------------------------------- progress, activity, mail, environment
    def progress_event(self, lab_id: str, event: str, index: int | None = None) -> dict:
        if event not in PROGRESS_EVENTS:
            raise ValueError("unknown progress event")
        body: dict = {"event": event}
        if index is not None:
            body["index"] = int(index)
        return self._call("POST", f"/v1/labs/{_quote(lab_id)}/progress", body)

    def progress(self) -> dict:
        return self._call("GET", "/v1/progress")

    def clear_progress(self) -> dict:
        return self._call("DELETE", "/v1/progress")

    def activity(self, lab_id: str | None = None) -> dict:
        query = f"?lab={_quote(lab_id)}" if lab_id else ""
        return self._call("GET", "/v1/activity" + query)

    def mailbox(self, lab_id: str | None = None) -> dict:
        query = f"?lab={_quote(lab_id)}" if lab_id else ""
        return self._call("GET", "/v1/mailbox" + query)

    def environment(self) -> dict:
        return self._call("GET", "/v1/environment")


PREVIEW_FACTS = {
    "target_order": "NM2-118342",
    "licence_order": "NM2-120117",
    "seller_api_key": "nm2_sk_preview0000000000000000000000",
    "admin_email": "admin@nexamart2.example",
    "learner_ref": "C-104233",
    "northwind": "Northwind Pottery (S-1187)",
}
PREVIEW_ENGINES = {
    "mongodb": {"ok": True, "version": "8.0.38"},
    "redis-search": {"ok": True, "version": "8.2.11"},
    "redis-drops": {"ok": True, "version": "8.2.11"},
    "couchdb": {"ok": True, "version": "3.5.3"},
}


class PreviewClient:
    """Same methods as ValidatorClient, no network: every lab ready and unsolved, no activity or mail.

    Progress events (started, hints, solution) are kept in memory so the hint flow can be previewed.
    """

    preview = True

    def __init__(self, lab_ids=LAB_IDS, shop_public_url: str = "http://127.0.0.1:8680", max_query_ms: int = 4000):
        self.lab_ids = list(lab_ids)
        self.shop_public_url = shop_public_url.rstrip("/")
        self.max_query_ms = max_query_ms
        self._progress: dict[str, dict] = {}
        self._lock = threading.Lock()
        self._in_app = True
        self._solves: dict[str, dict] = {}   # like the validator's lab_state: each lab's current solve only

    @staticmethod
    def _state(lab_id: str) -> dict:
        return {"id": lab_id, "status": "ready", "generation": 1, "solved": False, "solvedAt": None,
                "lastMode": None, "evidence": [], "error": None}

    def labs(self) -> dict:
        return {"labs": [self._state(i) for i in self.lab_ids], "running": None, "live": self._state("LIVE")}

    def lab(self, lab_id: str) -> dict:
        with self._lock:
            progress = dict(self._progress.get(lab_id, {}))
        return {**self._state(lab_id), "facts": dict(PREVIEW_FACTS), "progress": progress}

    def launch(self, lab_id: str, mode: str) -> dict:
        if mode not in MODES:
            raise ValueError("mode must be vulnerable or secure")
        self.progress_event(lab_id, "started")
        return {"url": f"{self.shop_public_url}/session/start?ticket=preview", "start": "/"}

    def reset(self, lab_id: str) -> dict:
        with self._lock:
            self._solves.pop(lab_id, None)
        return {"ok": True, "generation": 1}

    def reset_all(self) -> dict:
        return {"ok": True}

    def stop(self) -> dict:
        return {"ok": True}

    def progress_event(self, lab_id: str, event: str, index: int | None = None) -> dict:
        if event not in PROGRESS_EVENTS:
            raise ValueError("unknown progress event")
        with self._lock:
            entry = self._progress.setdefault(lab_id, {})
            entry["started"] = True
            if event == "hint":
                entry["hintsRevealed"] = max(int(entry.get("hintsRevealed", 0)), int(index or 0))
            elif event == "solution":
                entry["solutionViewed"] = True
        return {"ok": True}

    def progress(self) -> dict:
        with self._lock:
            return {"progress": {k: dict(v) for k, v in self._progress.items()}}

    def clear_progress(self) -> dict:
        with self._lock:
            self._progress.clear()
            self._solves.clear()
        return {"ok": True}

    def activity(self, lab_id: str | None = None) -> dict:
        return {"activity": []}

    def mailbox(self, lab_id: str | None = None) -> dict:
        return {"lab": lab_id or "LIVE", "mail": []}

    def environment(self) -> dict:
        return {"engines": {k: dict(v) for k, v in PREVIEW_ENGINES.items()}, "running": None,
                "maxQueryMs": self.max_query_ms}

    def solve_feed(self, seconds: int = 600) -> dict:
        since = time.time() - seconds
        with self._lock:
            recent = sorted((s for s in self._solves.values() if s["at"] >= since), key=lambda s: s["at"])
            return {"in_app": self._in_app, "solves": [{k: v for k, v in s.items() if k != "at"} for s in recent]}

    def set_solve_settings(self, in_app: bool) -> dict:
        with self._lock:
            self._in_app = bool(in_app)
            return {"in_app": self._in_app}

    def record_solve(self, lab_id: str, generation: int = 1, at: float | None = None) -> dict:
        """Preview only: what the validator's lab_state holds after a solve (tests and previews use it)."""
        at = time.time() if at is None else at
        solve = {"lab": lab_id, "generation": generation,
                 "solvedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(at)), "at": at}
        with self._lock:
            self._solves[lab_id] = solve
        return solve
