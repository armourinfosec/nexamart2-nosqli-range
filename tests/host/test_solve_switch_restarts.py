#!/usr/bin/env python3
"""The solve notification's in-app switch survives restarts, stop and up, and a lab reset (standard library only).

The switch lives in the validator's MongoDB (nm2_training.meta). This restarts the services of the DISPOSABLE test
copy that ./nexamart2 test starts (NEXAMART2_TEST_PROJECT, for example nexamart2-nosqli-test) and reads the switch
through the gateway each time. It never touches the running range. ./nexamart2 test runs it last; `down --volumes`
then removes the copy, which is also what returns the switch to On.

    NEXAMART2_TEST_PROJECT=nexamart2-nosqli-test python3 tests/host/test_solve_switch_restarts.py
"""
from __future__ import annotations

import json
import os
import subprocess
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

APP = Path(__file__).resolve().parents[2]
PROJECT = os.environ.get("NEXAMART2_TEST_PROJECT", "")


def compose(*args: str, timeout: int = 600) -> str:
    out = subprocess.run(["docker", "compose", "-p", PROJECT, *args], cwd=APP, capture_output=True, text=True,
                         timeout=timeout, check=False)
    if out.returncode != 0:
        raise AssertionError(f"docker compose {' '.join(args)} failed: {out.stderr[-800:]}")
    return out.stdout


def shop_base() -> str:
    hostport = compose("port", "gateway", "8080").strip().splitlines()[0]
    assert hostport.startswith("127.0.0.1:"), f"the test copy must be on loopback, not {hostport}"
    return f"http://{hostport}"


def in_app(timeout: float = 180.0) -> bool:
    """GET /__solve/settings through the gateway, waiting while the restarted services come back."""
    end = time.monotonic() + timeout
    last = ""
    while time.monotonic() < end:
        try:
            with urllib.request.urlopen(shop_base() + "/__solve/settings", timeout=5) as r:
                value = json.load(r)["in_app"]
                assert isinstance(value, bool)
                return value
        except (urllib.error.URLError, OSError, AssertionError, ValueError, KeyError) as exc:
            if isinstance(exc, urllib.error.HTTPError):
                exc.close()
            last = repr(exc)
            time.sleep(2)
    raise AssertionError(f"/__solve/settings did not answer: {last}")


def set_in_app(value: bool) -> None:
    req = urllib.request.Request(shop_base() + "/__solve/settings", data=json.dumps({"in_app": value}).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=10) as r:
        assert r.status == 204


@unittest.skipUnless(PROJECT, "set NEXAMART2_TEST_PROJECT to the disposable copy ./nexamart2 test starts")
class SwitchSurvives(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        assert PROJECT != "nexamart2-nosqli-range", "never restart the running range"
        assert in_app() is True, "the switch starts On"
        set_in_app(False)

    @classmethod
    def tearDownClass(cls):
        try:
            set_in_app(True)
        except (urllib.error.URLError, OSError, AssertionError):
            pass

    def test_1_restart_of_the_validator_and_the_academy(self):
        compose("restart", "validator", "academy")
        self.assertIs(in_app(), False)

    def test_2_restart_of_mongodb(self):
        compose("restart", "mongo")
        self.assertIs(in_app(), False)

    def test_3_lab_reset(self):
        out = compose("exec", "-T", "validator", "python", "-m", "nexamart2_validator.reset_cli", "OPR-01", timeout=300)
        self.assertIn("OPR-01", out)
        self.assertIs(in_app(), False)

    def test_4_stop_and_up(self):
        compose("stop")
        compose("up", "-d", "--wait", "--wait-timeout", "420", timeout=900)
        self.assertIs(in_app(), False)


if __name__ == "__main__":
    unittest.main(verbosity=2)
