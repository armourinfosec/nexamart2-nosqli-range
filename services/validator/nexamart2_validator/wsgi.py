"""gunicorn entry point: nexamart2_validator.wsgi:app (one worker, many threads)."""
from __future__ import annotations

import logging
import threading
import time

from .api import create_app
from .config import SETTINGS
from .provision import Provisioner
from . import watchdog

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("nexamart2.validator")


def _boot(prov: Provisioner) -> None:
    for attempt in range(60):
        try:
            prov.startup()
            log.info("all lab instances prepared")
            return
        except Exception:  # noqa: BLE001 - engines may still be starting
            log.exception("startup attempt %d failed; retrying", attempt + 1)
            time.sleep(5)


prov = Provisioner(SETTINGS)
app = create_app(prov, SETTINGS)
if SETTINGS.provision_on_start:
    threading.Thread(target=_boot, args=(prov,), daemon=True, name="boot").start()
    watchdog.start(prov, SETTINGS.watchdog_kill_after_s)
