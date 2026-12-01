"""gunicorn entry point: `gunicorn nexamart2_academy.wsgi:app` (NEXAMART2_PREVIEW=1 runs without the validator)."""
import os

from . import create_app
from .clients import PreviewClient

if os.environ.get("NEXAMART2_PREVIEW") == "1":
    from .config import load_settings

    _settings = load_settings()
    app = create_app(client=PreviewClient(shop_public_url=_settings.shop_public_url,
                                          max_query_ms=_settings.max_query_ms))
else:
    app = create_app()
