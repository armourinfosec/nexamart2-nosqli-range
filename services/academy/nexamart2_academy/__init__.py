"""NexaMart2 Security Academy: the training dashboard of the NoSQLi Range.

The academy reads the lab catalogue from the manifests and every piece of lab state from the validator's API; it
keeps no state of its own besides the signed session cookie (CSRF token and flash messages). The solve
notification's in-app switch is kept by the validator too (see solve.py).
"""
from __future__ import annotations

import hmac
import secrets
import threading
import time

from flask import Flask, abort, request, session

from .catalog import Catalog
from .clients import PreviewClient, ServiceError, ValidatorClient
from .config import Settings, load_settings, origin_of

__all__ = ["create_app", "PreviewClient", "ValidatorClient"]

EXTENSION = "nexamart2_academy"
SAFE_METHODS = ("GET", "HEAD", "OPTIONS")


class EnvironmentCache:
    """The validator's /v1/environment answer, cached briefly: it feeds the top-bar pills on every page."""

    def __init__(self, client, ttl: float = 5.0):
        self.client = client
        self.ttl = ttl
        self._lock = threading.Lock()
        self._at = 0.0
        self._value: tuple[dict | None, str | None] = (None, None)

    def get(self) -> tuple[dict | None, str | None]:
        with self._lock:
            if self._at and time.monotonic() - self._at < self.ttl:
                return self._value
        try:
            value: tuple[dict | None, str | None] = (self.client.environment(), None)
        except ServiceError as exc:
            value = (None, str(exc))
        with self._lock:
            self._value, self._at = value, time.monotonic()
        return value

    def put(self, env: dict) -> None:
        with self._lock:
            self._value, self._at = (env, None), time.monotonic()

    def invalidate(self) -> None:
        with self._lock:
            self._at = 0.0


class Academy:
    """Everything the views need, stored on app.extensions[EXTENSION]."""

    def __init__(self, settings: Settings, catalog: Catalog, client):
        self.settings = settings
        self.catalog = catalog
        self.client = client
        self.env = EnvironmentCache(client)
        self.reset_all_lock = threading.Lock()
        self.reset_all_state: dict = {"running": False, "finished_at": None, "error": None}


def csrf_token() -> str:
    token = session.get("csrf")
    if not token:
        token = session["csrf"] = secrets.token_urlsafe(32)
    return token


def create_app(client=None, config: dict | None = None) -> Flask:
    """Build the academy. `client` defaults to a ValidatorClient; tests and previews pass a PreviewClient.

    `config` overrides Settings fields by name (labs_dir, docs_dir, code_dir, shop_public_url, secret_key, …);
    UPPER-CASE keys go to Flask's app.config. A broken manifest raises ManifestError: the academy does not start.
    """
    config = dict(config or {})
    settings = load_settings(config)
    catalog = Catalog(settings.labs_dir)
    if client is None:
        client = ValidatorClient(settings.validator_url, settings.academy_token, timeout=settings.timeout,
                                 reset_timeout=settings.reset_timeout)

    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=settings.secret_key,
        SESSION_COOKIE_NAME="nexamart2_academy_sid",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        MAX_CONTENT_LENGTH=64 * 1024,
    )
    app.config.update({k: v for k, v in config.items() if k.isupper()})
    app.extensions[EXTENSION] = Academy(settings, catalog, client)

    def allowed_origins() -> set[str]:
        origins = {request.host_url.rstrip("/")}
        public = origin_of(settings.academy_public_url)
        if public:
            origins.add(public)
        return origins

    @app.before_request
    def _protect_writes():
        if request.method in SAFE_METHODS:
            return None
        if request.path.startswith("/__solve/"):
            # The solve-notification switch is also flipped from NexaMart2's origin. It takes JSON only (another
            # site cannot send that without a CORS preflight this app never answers) and changes nothing else.
            return None
        origin = request.headers.get("Origin")
        if origin is not None and origin not in allowed_origins():
            abort(403, description="Cross-origin request refused.")
        expected = session.get("csrf", "")
        supplied = request.form.get("csrf_token") or request.headers.get("X-CSRF-Token", "")
        if not expected or not supplied or not hmac.compare_digest(str(expected), str(supplied)):
            abort(400, description="Your session expired. Reload the page and try again.")
        return None

    @app.after_request
    def _security_headers(response):
        form_action = "'self'" + (f" {settings.shop_origin}" if settings.shop_origin else "")
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; "
            f"object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action {form_action}")
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "same-origin"
        if not request.path.startswith(("/static/", "/__solve/")):
            response.headers["Cache-Control"] = "no-store"
        return response

    from .solve import bp as solve_bp
    from .views import bp

    app.register_blueprint(bp)
    app.register_blueprint(solve_bp)
    return app
