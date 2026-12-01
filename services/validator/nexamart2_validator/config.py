"""Settings from the environment (docker-compose.yml)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default)


@dataclass(frozen=True)
class Settings:
    mongo_uri: str = field(default_factory=lambda: _env("MONGO_URI", "mongodb://127.0.0.1:27017"))
    mongo_host: str = field(default_factory=lambda: _env("MONGO_HOST", "mongo:27017"))
    redis_search_url: str = field(default_factory=lambda: _env("REDIS_SEARCH_URL", ""))
    redis_drops_url: str = field(default_factory=lambda: _env("REDIS_DROPS_URL", ""))
    redis_shop_password: str = field(default_factory=lambda: _env("REDIS_SHOP_PASSWORD", "nexamart2-local-redis-shop"))
    couch_url: str = field(default_factory=lambda: _env("COUCHDB_URL", "http://docstore:5984"))
    couch_admin_user: str = field(default_factory=lambda: _env("COUCHDB_ADMIN_USER", "nm2_admin"))
    couch_admin_password: str = field(default_factory=lambda: _env("COUCHDB_ADMIN_PASSWORD", ""))
    observer_token: str = field(default_factory=lambda: _env("OBSERVER_TOKEN", "nexamart2-local-observer-token"))
    academy_token: str = field(default_factory=lambda: _env("ACADEMY_TOKEN", "nexamart2-local-academy-token"))
    shop_control_token: str = field(default_factory=lambda: _env("SHOP_CONTROL_TOKEN", "nexamart2-local-shop-control-token"))
    ticket_key: str = field(default_factory=lambda: _env("TICKET_KEY", "nexamart2-local-ticket-key"))
    shop_control_urls: tuple = field(default_factory=lambda: tuple(u for u in _env("SHOP_CONTROL_URLS", "").split(",") if u))
    shop_public_url: str = field(default_factory=lambda: _env("SHOP_PUBLIC_URL", "http://127.0.0.1:8680"))
    max_query_ms: int = field(default_factory=lambda: int(_env("LAB_MAX_QUERY_MS", "4000")))
    watchdog_kill_after_s: int = 10
    provision_on_start: bool = field(default_factory=lambda: _env("NEXAMART2_PROVISION_ON_START", "1") == "1")


SETTINGS = Settings()
