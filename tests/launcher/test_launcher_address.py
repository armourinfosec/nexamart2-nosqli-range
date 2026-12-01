#!/usr/bin/env python3
"""The launcher's address switch: `./nexamart2 up [address]` (host side, standard library only).

Most tests run a temporary copy of the launcher with stand-in `docker`, `curl` and `ss` commands first on PATH, so
nothing is built or started: the stand-ins record every call together with the BIND_ADDRESS compose would see.
`ip` is the real one, so "an address on this machine" means this machine. The last test reads the real compose
configuration (`docker compose config`) with and without an address.

    python3 tests/launcher/test_launcher_address.py      (./nexamart2 test runs it)
"""
from __future__ import annotations

import ipaddress
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[2]

FAKE_DOCKER = r"""#!/usr/bin/env bash
printf '%s\tBIND_ADDRESS=%s\n' "$*" "${BIND_ADDRESS-<unset>}" >> "$FAKE_LOG"
case "$*" in
  "version --format"*) echo 28.1.1 ;;
  "compose up"*) printf '%s' "${BIND_ADDRESS-}" > "$FAKE_STATE" ;;
  "compose port gateway 8080") [ -s "$FAKE_STATE" ] || exit 1; echo "$(cat "$FAKE_STATE"):8680" ;;
  "compose port gateway 8090") [ -s "$FAKE_STATE" ] || exit 1; echo "$(cat "$FAKE_STATE"):8690" ;;
esac
exit 0
"""
FAKE_CURL = """#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_CURL_LOG"
exit 0
"""
FAKE_SS = "#!/usr/bin/env bash\nexit 0\n"


def machine_addresses() -> list[str]:
    out = subprocess.run(["ip", "-4", "-o", "addr", "show"], capture_output=True, text=True, check=False).stdout
    return [line.split()[3].split("/")[0] for line in out.splitlines() if len(line.split()) > 3]


def lan_address() -> str | None:
    """A non-loopback IPv4 address on this machine (eth0's when there is one)."""
    out = subprocess.run(["ip", "-4", "-o", "addr", "show"], capture_output=True, text=True, check=False).stdout
    rows = [(line.split()[1], line.split()[3].split("/")[0]) for line in out.splitlines() if len(line.split()) > 3]
    rows = [(dev, addr) for dev, addr in rows if not ipaddress.ip_address(addr).is_loopback]
    rows.sort(key=lambda r: (r[0] != "eth0", r[0].startswith(("docker", "br-", "veth")), r[0]))
    return rows[0][1] if rows else None


def foreign_address() -> str:
    """An IPv4 address that is not on this machine (TEST-NET-3, never assigned in practice)."""
    mine = set(machine_addresses())
    return next(a for a in (f"203.0.113.{n}" for n in range(7, 250)) if a not in mine)


class Launcher(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="nexamart2-launcher-"))
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.app = self.dir / "app"
        self.app.mkdir()
        shutil.copy2(APP / "nexamart2", self.app / "nexamart2")
        shutil.copy2(APP / ".env.example", self.app / ".env.example")
        (self.app / "tools").mkdir()
        shutil.copy2(APP / "tools" / "count_tests.py", self.app / "tools" / "count_tests.py")
        env_text = (APP / ".env.example").read_text().replace("=change-me", "=0123456789abcdef")
        (self.app / ".env").write_text(env_text)
        bin_dir = self.dir / "bin"
        bin_dir.mkdir()
        for name, body in (("docker", FAKE_DOCKER), ("curl", FAKE_CURL), ("ss", FAKE_SS)):
            (bin_dir / name).write_text(body)
            (bin_dir / name).chmod(0o755)
        self.log, self.state, self.curl_log = self.dir / "docker.log", self.dir / "bound", self.dir / "curl.log"
        self.env = {k: v for k, v in os.environ.items() if k not in ("BIND_ADDRESS", "TEST_PROJECT")}
        self.env.update(PATH=f"{bin_dir}:{os.environ.get('PATH', '/usr/bin:/bin')}", FAKE_LOG=str(self.log),
                        FAKE_STATE=str(self.state), FAKE_CURL_LOG=str(self.curl_log))

    def run_launcher(self, *args, **env):
        return subprocess.run([str(self.app / "nexamart2"), *args], cwd=self.dir, env={**self.env, **env},
                              capture_output=True, text=True, timeout=120, check=False)

    def docker_calls(self) -> list[tuple[str, str]]:
        if not self.log.exists():
            return []
        return [tuple(line.split("\t", 1)) for line in self.log.read_text().splitlines()]

    def env_snapshot(self):
        p = self.app / ".env"
        return (p.read_bytes(), p.stat().st_mtime_ns) if p.exists() else None

    # ------------------------------------------------------------------ refused addresses
    def test_bad_addresses_are_refused_before_anything_starts(self):
        for address in ("0.0.0.0", "999.1.1.1", "example.com", foreign_address(), "192.168.1.07", "10.0.0.0/8"):
            with self.subTest(address=address):
                before = self.env_snapshot()
                r = self.run_launcher("up", address)
                self.assertEqual(r.returncode, 2, r.stderr)
                lines = r.stderr.strip().splitlines()
                self.assertEqual(len(lines), 1, r.stderr)
                self.assertTrue(lines[0].startswith(f"Refusing address '{address}':"), lines[0])
                self.assertEqual(self.docker_calls(), [], "nothing may be built or started")
                self.assertFalse(self.curl_log.exists())
                self.assertEqual(self.env_snapshot(), before, ".env must be unchanged")

    def test_refusal_reasons(self):
        reasons = {"0.0.0.0": "every interface", "999.1.1.1": "not a dotted-decimal IPv4 address",
                   "example.com": "hostnames are not accepted", foreign_address(): "not on any of this machine's"}
        for address, reason in reasons.items():
            with self.subTest(address=address):
                self.assertIn(reason, self.run_launcher("up", address).stderr)

    def test_refused_address_does_not_create_env(self):
        (self.app / ".env").unlink()
        r = self.run_launcher("up", "0.0.0.0")
        self.assertEqual(r.returncode, 2)
        self.assertFalse((self.app / ".env").exists())

    def test_extra_arguments_are_refused(self):
        r = self.run_launcher("up", "127.0.0.1", "extra")
        self.assertEqual(r.returncode, 2)
        self.assertIn("Usage: ./nexamart2 up [address]", r.stderr)
        self.assertEqual(self.docker_calls(), [])

    # ------------------------------------------------------------------ loopback by default
    def test_no_address_binds_loopback_even_when_the_environment_says_otherwise(self):
        for args, extra in (((), {}), (("127.0.0.1",), {}), (("localhost",), {}),
                            ((), {"BIND_ADDRESS": lan_address() or "192.168.1.7"})):
            with self.subTest(args=args, env=extra):
                self.log.unlink(missing_ok=True)
                self.curl_log.unlink(missing_ok=True)
                before = self.env_snapshot()
                r = self.run_launcher("up", *args, **extra)
                self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
                ups = [env for call, env in self.docker_calls() if call.startswith("compose up")]
                self.assertEqual(ups, ["BIND_ADDRESS=127.0.0.1"])
                self.assertIn("http://127.0.0.1:8680", r.stdout)
                self.assertIn("http://127.0.0.1:8690", r.stdout)
                self.assertIn("published on 127.0.0.1 only", r.stdout)
                self.assertNotIn("trusted, isolated lab network", r.stdout + r.stderr)
                probes = self.curl_log.read_text()
                self.assertIn("http://127.0.0.1:8680/healthz", probes)
                self.assertIn("http://127.0.0.1:8690/healthz", probes)
                self.assertEqual(self.env_snapshot(), before, ".env must be unchanged")

    # ------------------------------------------------------------------ an address on this machine
    def test_address_on_this_machine_is_used_for_that_run_only(self):
        address = lan_address()
        if not address:
            self.skipTest("this machine has no non-loopback IPv4 address")
        before = self.env_snapshot()
        r = self.run_launcher("up", address)
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        calls = self.docker_calls()
        self.assertEqual([env for call, env in calls if call.startswith("compose up")], [f"BIND_ADDRESS={address}"])
        self.assertIn(f"http://{address}:8680", r.stdout)
        self.assertIn(f"http://{address}:8690", r.stdout)
        self.assertNotIn("http://127.0.0.1:", r.stdout)
        probes = self.curl_log.read_text()
        self.assertIn(f"http://{address}:8680/healthz", probes)
        self.assertIn(f"http://{address}:8690/healthz", probes)
        self.assertNotIn("127.0.0.1", probes)
        warning = " ".join((r.stderr + r.stdout).split())
        for text in ("INTENTIONALLY VULNERABLE", f"published on {address}", "trusted, isolated lab network",
                     "./nexamart2 up (no address) to put it back on 127.0.0.1"):
            self.assertIn(text, warning)
        self.assertEqual(self.env_snapshot(), before, ".env must be unchanged")
        self.assertNotIn(address, (self.app / ".env").read_text())
        self.assertEqual(sorted(p.name for p in self.app.iterdir()), [".env", ".env.example", "nexamart2", "tools"])

        # Back to loopback with a plain `up`.
        r = self.run_launcher("up")
        self.assertEqual(r.returncode, 0, r.stderr)
        ups = [env for call, env in self.docker_calls() if call.startswith("compose up")]
        self.assertEqual(ups[-1], "BIND_ADDRESS=127.0.0.1")
        self.assertIn("http://127.0.0.1:8680", r.stdout)

    def test_status_reads_the_address_from_the_running_gateway(self):
        address = lan_address() or "192.168.1.7"
        self.state.write_text(address)
        r = self.run_launcher("status")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn(f"http://{address}:8680", r.stdout)
        self.assertIn(f"http://{address}:8690", r.stdout)
        self.assertNotIn("http://127.0.0.1:", r.stdout)
        self.assertIn("compose port gateway 8080", [call for call, _ in self.docker_calls()])
        self.state.unlink()
        r = self.run_launcher("status")
        self.assertIn("The range is not running", r.stdout)

    def test_test_copy_stays_on_loopback(self):
        r = self.run_launcher("test", BIND_ADDRESS=lan_address() or "192.168.1.7")
        iso = [env for call, env in self.docker_calls() if call.startswith("compose -p nexamart2-nosqli-test")]
        self.assertTrue(iso, r.stdout + r.stderr)
        self.assertEqual(set(iso), {"BIND_ADDRESS=127.0.0.1"})

    def test_help_shows_the_address(self):
        self.assertIn("./nexamart2 up [address]", self.run_launcher("help").stdout)


class ComposeConfig(unittest.TestCase):
    """The real compose file: the address reaches the published ports and the public URLs, nothing else."""

    def config(self, **env):
        if shutil.which("docker") is None:
            self.skipTest("docker is not installed")
        base = {k: v for k, v in os.environ.items() if k not in ("BIND_ADDRESS", "APP_PORT", "DASHBOARD_PORT")}
        out = subprocess.run(["docker", "compose", "--profile", "*", "config", "--format", "json"], cwd=APP,
                             env={**base, **env}, capture_output=True, text=True, timeout=120, check=False)
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)["services"]

    def check(self, services, address):
        published = {(name, p.get("host_ip"), str(p.get("published"))) for name, s in services.items()
                     for p in (s.get("ports") or [])}
        self.assertEqual(published, {("gateway", address, "8680"), ("gateway", address, "8690")})
        for name in ("shop", "shop-secure", "academy", "validator"):
            env = services[name]["environment"]
            self.assertEqual(env["SHOP_PUBLIC_URL"], f"http://{address}:8680", name)
            self.assertEqual(env["ACADEMY_PUBLIC_URL"], f"http://{address}:8690", name)

    def test_default_is_loopback(self):
        self.check(self.config(), "127.0.0.1")

    def test_address_reaches_ports_and_public_urls(self):
        self.check(self.config(BIND_ADDRESS="192.168.1.7"), "192.168.1.7")

    def test_files_keep_the_loopback_default(self):
        self.assertIn('"${BIND_ADDRESS:-127.0.0.1}:${APP_PORT-8680}:8080"', (APP / "docker-compose.yml").read_text())
        self.assertIn("\nBIND_ADDRESS=127.0.0.1\n", (APP / ".env.example").read_text())


if __name__ == "__main__":
    unittest.main(verbosity=2)
