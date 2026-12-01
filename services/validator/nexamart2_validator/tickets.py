"""Signed, short-lived, single-use launch tickets (academy -> browser -> shop).

Format: base64url(json payload) "." base64url(HMAC-SHA256(TICKET_KEY, payload part)). The shop verifies the
signature with the same key, then redeems the nonce here so a ticket works only once.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time

TICKET_TTL = 300


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def make(key: str, lab: str, generation: int, mode: str, now: float | None = None) -> tuple[str, str]:
    nonce = secrets.token_urlsafe(16)
    payload = {"l": lab, "g": generation, "m": mode, "n": nonce, "e": int((now or time.time()) + TICKET_TTL)}
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    sig = _b64(hmac.new(key.encode(), body.encode(), hashlib.sha256).digest())
    return f"{body}.{sig}", nonce


def verify(key: str, ticket: str, now: float | None = None) -> dict | None:
    try:
        body, sig = ticket.split(".", 1)
        want = _b64(hmac.new(key.encode(), body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(want, sig):
            return None
        payload = json.loads(_unb64(body))
    except (ValueError, TypeError):
        return None
    if not isinstance(payload, dict) or payload.get("e", 0) < (now or time.time()):
        return None
    if payload.get("m") not in ("vulnerable", "secure"):
        return None
    return payload
