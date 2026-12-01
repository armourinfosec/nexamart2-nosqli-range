#!/usr/bin/env python3
"""Host-side checks of the compose configuration (./nexamart2 test runs this first; standard library only).

Reads `docker compose --profile "*" config --format json` and fails when:
  * any service other than `gateway` publishes a port, or a port is bound to anything but 127.0.0.1;
  * SHOP_PUBLIC_URL or ACADEMY_PUBLIC_URL points anywhere but the address the gateway publishes on;
  * a service uses network_mode host, mounts the Docker socket or any host directory;
  * front, core or data is not an internal network with an isolated bridge gateway;
  * a service misses cap_drop ALL, no-new-privileges, a memory limit or a PID limit;
  * the CouchDB image still ships the Fauxton web UI.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent.parent
problems: list[str] = []


def fail(msg: str) -> None:
    problems.append(msg)


def main() -> int:
    out = subprocess.run(["docker", "compose", "--profile", "*", "config", "--format", "json"], cwd=HERE,
                         capture_output=True, text=True, check=False)
    if out.returncode != 0:
        print(out.stderr, file=sys.stderr)
        return 1
    cfg = json.loads(out.stdout)
    services = cfg["services"]
    for name, svc in services.items():
        for port in svc.get("ports", []) or []:
            if name != "gateway":
                fail(f"{name} publishes a port ({port})")
            if port.get("host_ip") != "127.0.0.1":
                fail(f"{name} publishes {port.get('target')} on {port.get('host_ip') or 'all interfaces'}")
        if svc.get("network_mode") == "host":
            fail(f"{name} uses network_mode host")
        for vol in svc.get("volumes", []) or []:
            if vol.get("type") == "bind":
                fail(f"{name} bind-mounts {vol.get('source')}")
            if "docker.sock" in str(vol.get("source", "")):
                fail(f"{name} mounts the Docker socket")
        if "ALL" not in (svc.get("cap_drop") or []):
            fail(f"{name} does not drop all capabilities")
        if "no-new-privileges:true" not in (svc.get("security_opt") or []):
            fail(f"{name} lacks no-new-privileges")
        if not svc.get("mem_limit"):
            fail(f"{name} has no memory limit")
        if not svc.get("pids_limit"):
            fail(f"{name} has no PID limit")
        if name != "gateway" and "edge" in (svc.get("networks") or {}):
            fail(f"{name} is on the edge network")
    bound = {p.get("host_ip") for p in (services.get("gateway", {}).get("ports") or [])}
    for name, svc in services.items():
        env = svc.get("environment") or {}
        for key in ("SHOP_PUBLIC_URL", "ACADEMY_PUBLIC_URL"):
            if key in env and urlsplit(str(env[key])).hostname not in bound:
                fail(f"{name}: {key}={env[key]} is not on the published address ({', '.join(sorted(map(str, bound)))})")
    for net in ("front", "core", "data"):
        n = cfg["networks"].get(net, {})
        if not n.get("internal"):
            fail(f"network {net} is not internal")
        if (n.get("driver_opts") or {}).get("com.docker.network.bridge.gateway_mode_ipv4") != "isolated":
            fail(f"network {net} has no isolated bridge gateway")
    ls = subprocess.run(["docker", "image", "inspect", "nexamart2-nosqli-range/couchdb:3.5"], capture_output=True, check=False)
    if ls.returncode == 0:
        www = subprocess.run(["docker", "run", "--rm", "--network", "none", "--entrypoint", "sh",
                              "nexamart2-nosqli-range/couchdb:3.5", "-c", "test -e /opt/couchdb/share/www && echo present || echo absent"],
                             capture_output=True, text=True, check=False).stdout.strip()
        if www != "absent":
            fail("the CouchDB image still ships Fauxton (/opt/couchdb/share/www)")
    published = [p for s in services.values() for p in (s.get("ports") or [])]
    print(f"{len(services)} services, {len(published)} published ports (gateway only, 127.0.0.1)")
    for p in problems:
        print("FAIL", p)
    print("compose checks passed" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
