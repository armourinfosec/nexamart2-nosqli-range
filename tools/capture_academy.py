#!/usr/bin/env python3
"""Screenshots of the academy in both themes at 1280 and 390 px (preview mode, no Docker).

    python3 tools/capture_academy.py [out-dir]     default out-dir: shots/academy (git-ignored)

The theme follows prefers-color-scheme until the learner clicks the toggle, so Chromium's preferred colour scheme
selects light or dark here.
"""
from __future__ import annotations

import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE / "services" / "academy"))
sys.path.insert(0, str(HERE))

PAGES = {"catalog": "/", "lab": "/labs/BLIND-02", "progress": "/progress", "environment": "/environment"}


def main() -> int:
    from werkzeug.serving import make_server
    from main import _browser, _free_port
    from nexamart2_academy import create_app
    from nexamart2_academy.clients import PreviewClient

    out = Path(sys.argv[1] if len(sys.argv) > 1 else HERE / "shots" / "academy").resolve()
    out.mkdir(parents=True, exist_ok=True)
    port = _free_port()
    app = create_app(client=PreviewClient(shop_public_url="http://127.0.0.1:8680", max_query_ms=4000), config={
        "labs_dir": str(HERE / "labs"), "docs_dir": str(HERE / "docs"), "code_dir": str(HERE / "services" / "shop"),
        "academy_public_url": f"http://127.0.0.1:{port}", "secret_key": secrets.token_hex(16)})
    server = make_server("127.0.0.1", port, app, threaded=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = _browser()
    written = []
    try:
        for theme, scheme in (("light", "1"), ("dark", "0")):
            for width, height in ((1280, 900), (390, 1600)):
                for name, path in PAGES.items():
                    target = out / f"{name}-{theme}-{width}.png"
                    profile = tempfile.mkdtemp(prefix="nm2-cap-")
                    subprocess.run([browser, "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
                                    "--force-color-profile=srgb", f"--user-data-dir={profile}",
                                    f"--blink-settings=preferredColorScheme={scheme}", f"--window-size={width},{height}",
                                    "--virtual-time-budget=3000", f"--screenshot={target}", f"http://127.0.0.1:{port}{path}"],
                                   check=False, timeout=90, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    shutil.rmtree(profile, ignore_errors=True)
                    if target.exists():
                        written.append(target.name)
    finally:
        server.shutdown()
    print(f"{len(written)} screenshots in {out}")
    return 0 if len(written) == len(PAGES) * 4 else 1


if __name__ == "__main__":
    raise SystemExit(main())
