#!/usr/bin/env python3
"""NexaMart2 NoSQLi Range: launcher.

    python3 main.py                       build and start the range in Docker (./nexamart2 up), then open the academy
    python3 main.py --screenshot out.png  render the academy's Labs page on this computer (Flask + headless Chromium,
                                          no Docker: a preview stub replaces the validator) and save a picture
    python3 main.py --self-test out.json  start a throwaway copy of the range (project nexamart2-selftest-<n>), play lab
                                          OPR-01 end to end, check the patched build, reset and isolation, write the
                                          results and remove the copy again (about 3-5 minutes)

INTENTIONALLY VULNERABLE TRAINING ENVIRONMENT. It binds to 127.0.0.1 (the self-test copy always does; only
`./nexamart2 up <address>` publishes it elsewhere, for a trusted lab network). Stop and remove the range with
./nexamart2 down.
"""
from __future__ import annotations

import argparse
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from pathlib import Path

HERE = Path(__file__).resolve().parent
SELFTEST_PROJECT = "nexamart2-selftest"  # each run appends its own suffix, so overlapping runs never collide


def _used_subnets() -> set[str]:
    try:
        ids = subprocess.run(["docker", "network", "ls", "-q"], capture_output=True, text=True, timeout=30).stdout.split()
        out = subprocess.run(["docker", "network", "inspect", "--format", "{{range .IPAM.Config}}{{.Subnet}} {{end}}", *ids],
                             capture_output=True, text=True, timeout=30).stdout
        return set(out.split())
    except (OSError, subprocess.SubprocessError):
        return set()


def selftest_settings() -> tuple[str, dict]:
    """A project name and four free /24 subnets (172.30.100-251.x) for this run only. Random loopback ports."""
    used = _used_subnets()
    import random
    bases = list(range(100, 248, 4))
    random.shuffle(bases)
    for b in bases:
        nets = [f"172.30.{b + i}.0/24" for i in range(4)]
        if not used.intersection(nets):
            env = {"EDGE_SUBNET": nets[0], "FRONT_SUBNET": nets[1], "CORE_SUBNET": nets[2], "DATA_SUBNET": nets[3],
                   "APP_PORT": "", "DASHBOARD_PORT": "", "BIND_ADDRESS": "127.0.0.1"}  # always loopback
            return f"{SELFTEST_PROJECT}-{b}", env
    raise RuntimeError("no free subnet block for the self-test copy")


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _browser() -> str | None:
    for name in ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "msedge", "chrome"):
        path = shutil.which(name)
        if path:
            return path
    return None


def ensure_env() -> None:
    """Same as the launcher: create .env from .env.example with random internal secrets."""
    env = HERE / ".env"
    if env.exists():
        return
    lines = []
    for line in (HERE / ".env.example").read_text().splitlines():
        if line.endswith("=change-me"):
            line = line.split("=", 1)[0] + "=" + secrets.token_hex(24)
        lines.append(line)
    env.write_text("\n".join(lines) + "\n")
    env.chmod(0o600)


# ------------------------------------------------------------------------------------------------ screenshot
def screenshot(out: Path) -> int:
    sys.path.insert(0, str(HERE / "services" / "academy"))
    from werkzeug.serving import make_server
    from nexamart2_academy import create_app
    from nexamart2_academy.clients import PreviewClient

    port = _free_port()
    app = create_app(client=PreviewClient(shop_public_url="http://127.0.0.1:8680", max_query_ms=4000), config={
        "labs_dir": str(HERE / "labs"), "docs_dir": str(HERE / "docs"), "code_dir": str(HERE / "services" / "shop"),
        "academy_public_url": f"http://127.0.0.1:{port}", "secret_key": secrets.token_hex(16)})
    server = make_server("127.0.0.1", port, app, threaded=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = _browser()
    if not browser:
        print("Headless Chromium or Chrome is needed for --screenshot.", file=sys.stderr)
        return 2
    out = out.resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    profile = tempfile.mkdtemp(prefix="nexamart2-shot-")
    try:
        subprocess.run([browser, "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
                        "--force-color-profile=srgb", f"--user-data-dir={profile}", "--window-size=1280,800",
                        "--virtual-time-budget=4000", f"--screenshot={out}", f"http://127.0.0.1:{port}/"],
                       check=False, timeout=90, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    finally:
        server.shutdown()
        shutil.rmtree(profile, ignore_errors=True)
    if not out.exists() or out.stat().st_size < 1000:
        print("The screenshot was not written.", file=sys.stderr)
        return 1
    print(f"Saved {out}")
    return 0


# ------------------------------------------------------------------------------------------------ self-test
def _compose(project: str, *args: str, env: dict | None = None, timeout: int = 900, capture: bool = False):
    return subprocess.run(["docker", "compose", "-p", project, *args], cwd=HERE, env=env, timeout=timeout,
                          text=True, capture_output=capture, check=False)


def self_test(out: Path) -> int:
    started = time.time()
    steps: list[dict] = []
    result = {"version": 1, "steps": steps}
    out = out.resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    if not shutil.which("docker"):
        steps.append({"step": "start", "passed": False, "detail": "Docker is not installed"})
        out.write_text(json.dumps(result, indent=2))
        return 1
    ensure_env()
    project, extra = selftest_settings()
    env = {**os.environ, **extra}
    try:
        build = _compose(project, "--profile", "test", "build", env=env, capture=True)
        up = _compose(project, "up", "-d", "--wait", "--wait-timeout", "420", env=env, capture=True) if build.returncode == 0 else build
        if up.returncode != 0:
            steps.append({"step": "start", "passed": False, "detail": (up.stderr or up.stdout or "")[-400:]})
        else:
            steps.append({"step": "start", "passed": True,
                          "detail": f"throwaway copy {project} built and healthy in {time.time() - started:.0f} s"})
            run = _compose(project, "--profile", "test", "run", "--rm", "--no-deps", "tests", "python", "/srv/tests/selftest.py",
                           env=env, capture=True, timeout=900)
            line = next((l for l in reversed((run.stdout or "").splitlines()) if l.startswith("{")), "")
            try:
                steps.extend(json.loads(line)["steps"])
            except ValueError:
                steps.append({"step": "act", "passed": False, "detail": ((run.stderr or "") + (run.stdout or ""))[-400:]})
    finally:
        _compose(project, "--profile", "*", "down", "--volumes", "--remove-orphans", env=env, capture=True)
    out.write_text(json.dumps(result, indent=2))
    ok = bool(steps) and all(s["passed"] for s in steps)
    print(json.dumps(result, indent=2))
    return 0 if ok else 1


# ------------------------------------------------------------------------------------------------ main
def main() -> int:
    p = argparse.ArgumentParser(description="NexaMart2 NoSQLi Range (intentionally vulnerable; 127.0.0.1 only)")
    p.add_argument("--screenshot", type=Path, help="render the academy's Labs page and save it as a PNG")
    p.add_argument("--self-test", type=Path, help="play one lab end to end in a throwaway copy and write JSON results")
    a = p.parse_args()
    if a.screenshot:
        return screenshot(a.screenshot)
    if a.self_test:
        return self_test(a.self_test)
    code = subprocess.call([str(HERE / "nexamart2"), "up"], cwd=HERE)
    if code == 0:
        webbrowser.open("http://127.0.0.1:8690/")
    return code


if __name__ == "__main__":
    raise SystemExit(main())
