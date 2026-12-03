"""Isolation (PLAN.md §8): no egress from the shops, internal APIs need tokens, the gateway hides /internal/, and the
networks the academy shares with this test runner do not reach the databases."""
from __future__ import annotations

import socket

import pytest
import requests

from conftest import ACADEMY, CONTROL, CONTROL_TOKEN, SHOP, VALIDATOR


@pytest.mark.parametrize("base", CONTROL)
def test_shop_selfcheck(base):
    d = requests.get(base + "/internal/selfcheck", headers={"X-Shop-Control-Token": CONTROL_TOKEN}, timeout=20).json()
    assert d["egress"] == {"internet": "unreachable", "dnsName": "unreachable", "metadata": "unreachable"}
    assert d["uid"] == 10001 and d["readOnlyRoot"] is True
    if "secure" in base:
        assert d["build"] == "secure" and d["vulnerableModulesLoaded"] == 0
    else:
        assert d["build"] == "vulnerable" and d["vulnerableModulesLoaded"] >= 71


@pytest.mark.parametrize("base", CONTROL)
def test_shop_control_api_needs_its_token(base):
    assert requests.get(base + "/internal/selfcheck", timeout=10).status_code == 403


def test_validator_api_needs_a_token():
    assert requests.get(VALIDATOR + "/v1/labs", timeout=10).status_code == 403
    assert requests.post(VALIDATOR + "/v1/observations", json={}, timeout=10).status_code == 403


def test_gateway_never_proxies_internal_paths():
    assert requests.get(SHOP + "/internal/selfcheck", timeout=10).status_code == 404
    assert requests.get(ACADEMY + "/internal/anything", timeout=10).status_code == 404


@pytest.mark.parametrize("host,port", [("mongo", 27017), ("redis-search", 6379), ("redis-drops", 6379), ("docstore", 5984)])
def test_front_and_core_networks_do_not_reach_the_databases(host, port):
    with pytest.raises(OSError):
        socket.create_connection((host, port), timeout=3).close()


def test_no_route_to_the_internet_or_metadata():
    for target in (("1.1.1.1", 80), ("169.254.169.254", 80)):
        with pytest.raises(OSError):
            socket.create_connection(target, timeout=3).close()
