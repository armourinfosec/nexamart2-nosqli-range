"""./nexamart2 reset [<LAB-ID>|all] -> runs inside the validator container and calls its own API."""
from __future__ import annotations

import json
import sys
import urllib.request

from .config import SETTINGS
from .labs import LAB_IDS


def call(path: str) -> dict:
    req = urllib.request.Request("http://127.0.0.1:7100" + path, method="POST", data=b"{}",
                                 headers={"X-Academy-Token": SETTINGS.academy_token, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=900) as r:
        return json.loads(r.read())


def main(argv: list[str]) -> int:
    target = (argv[1] if len(argv) > 1 else "all").upper()
    if target == "ALL":
        call("/v1/reset-all")
        print(f"Every lab ({len(LAB_IDS)}) and the live store were restored. Academy progress is kept.")
        return 0
    if target not in LAB_IDS:
        print(f"Unknown lab id: {argv[1]}. Known labs: {', '.join(LAB_IDS)}", file=sys.stderr)
        return 2
    out = call(f"/v1/labs/{target}/reset")
    print(f"Lab {target} restored (generation {out['generation']}). Academy progress is kept.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
