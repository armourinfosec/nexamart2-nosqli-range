"""Runtime configuration of the NexaMart2 Security Academy (environment variables only)."""
from __future__ import annotations

import os
import secrets
from dataclasses import dataclass, fields
from pathlib import Path
from urllib.parse import urlsplit

_PKG_DIR = Path(__file__).resolve().parent
# services/academy/nexamart2_academy -> app/
_REPO_ROOT = _PKG_DIR.parent.parent.parent


def _dir(env_name: str, container_path: str, repo_fallback: Path) -> Path:
    """The env var when set; otherwise the container path, or the repository copy on a host run."""
    value = os.environ.get(env_name, "").strip()
    if value:
        return Path(value)
    container = Path(container_path)
    if container.is_dir() or not repo_fallback.is_dir():
        return container
    return repo_fallback


def origin_of(url: str) -> str:
    """scheme://host[:port] of an absolute URL, or "" when it has none."""
    parts = urlsplit(url or "")
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return ""
    return f"{parts.scheme}://{parts.netloc}"


@dataclass
class Settings:
    validator_url: str
    academy_token: str
    secret_key: str
    shop_public_url: str
    academy_public_url: str
    labs_dir: Path
    docs_dir: Path
    code_dir: Path
    max_query_ms: int
    max_js_queries: int = 2
    timeout: float = 10.0
    reset_timeout: float = 120.0

    @property
    def shop_origin(self) -> str:
        return origin_of(self.shop_public_url)

    @property
    def shop_address(self) -> str:
        """host:port of NexaMart2 as the browser reaches it, for example 127.0.0.1:8680."""
        return urlsplit(self.shop_public_url).netloc

    @property
    def bind_host(self) -> str:
        """The address the range is published on (SHOP_PUBLIC_URL's host: 127.0.0.1 unless `up` got one)."""
        return urlsplit(self.shop_public_url).hostname or ""

    @property
    def loopback(self) -> bool:
        return self.bind_host in ("127.0.0.1", "localhost", "")


def _int(value: str | None, default: int) -> int:
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return default


def load_settings(overrides: dict | None = None) -> Settings:
    env = os.environ
    settings = Settings(
        validator_url=env.get("VALIDATOR_URL", "http://validator:7100").strip().rstrip("/"),
        academy_token=env.get("ACADEMY_TOKEN", ""),
        secret_key=env.get("ACADEMY_SECRET_KEY") or secrets.token_hex(32),
        shop_public_url=(env.get("SHOP_PUBLIC_URL") or "http://127.0.0.1:8680").strip().rstrip("/"),
        academy_public_url=(env.get("ACADEMY_PUBLIC_URL") or "").strip().rstrip("/"),
        labs_dir=_dir("NEXAMART2_LABS_DIR", "/srv/labs", _REPO_ROOT / "labs"),
        docs_dir=_dir("NEXAMART2_DOCS_DIR", "/srv/docs", _REPO_ROOT / "docs"),
        code_dir=_dir("NEXAMART2_CODE_DIR", "/srv/code", _REPO_ROOT / "services" / "shop"),
        max_query_ms=_int(env.get("LAB_MAX_QUERY_MS"), 4000),
        max_js_queries=_int(env.get("LAB_MAX_JS_QUERIES"), 2),
    )
    names = {f.name for f in fields(Settings)}
    for key, value in (overrides or {}).items():
        if key in names:
            if key.endswith("_dir"):
                value = Path(value)
            setattr(settings, key, value)
    settings.shop_public_url = settings.shop_public_url.rstrip("/")
    return settings
