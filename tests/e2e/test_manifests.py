"""The catalogue (labs/*/lab-manifest.yaml) agrees with the code: ids, rules, routes, code regions and tests."""
from __future__ import annotations

import os
import re
from pathlib import Path

import yaml

from nexamart2_validator.labs import LAB_IDS, LABS

LABS_DIR = Path(os.environ.get("NEXAMART2_LABS_DIR", "/srv/labs"))
CODE_DIR = Path(os.environ.get("NEXAMART2_CODE_DIR", "/srv/code"))
TESTS_DIR = Path(__file__).parent


def manifests():
    return {p.parent.name: yaml.safe_load(p.read_text()) for p in sorted(LABS_DIR.glob("*/lab-manifest.yaml"))}


def test_22_manifests_match_the_validator_registry():
    m = manifests()
    assert sorted(m) == sorted(LAB_IDS) and len(m) == 22
    for lab_id, doc in m.items():
        assert doc["id"] == lab_id
        assert doc["title"] == LABS[lab_id].title
        assert doc["completion"]["rule"] == LABS[lab_id].rule
        assert doc["application"]["start"] == LABS[lab_id].start
        assert doc["engine"] == LABS[lab_id].engine


def test_difficulty_engine_and_cwe_mix():
    m = manifests().values()
    assert sorted(d["difficulty"] for d in m).count("Beginner") == 5
    assert [d["difficulty"] for d in m].count("Intermediate") == 10
    assert [d["difficulty"] for d in m].count("Advanced") == 7
    assert [d["engine"] for d in m].count("mongodb") == 18
    for d in m:
        assert d["cwe"]["primary"] == "CWE-943"
        assert "CWE-89" not in (d["cwe"].get("related") or [])
        assert len(d["hints"]) >= 3


def test_regression_tests_named_in_manifests_exist():
    source = (TESTS_DIR / "test_labs.py").read_text()
    assert "def test_exploit(" in source
    for lab_id, d in manifests().items():
        path, node = d["regression_test"].split("::")
        assert path == "tests/e2e/test_labs.py"
        assert node == f"test_exploit[{lab_id}-vulnerable]"
        assert f'"{lab_id}": x_' in source, f"no exploit for {lab_id}"


def test_code_regions_exist_for_both_implementations():
    for lab_id, d in manifests().items():
        region = d["code"]["region"]
        for kind in ("vulnerable", "secure"):
            rel = d["code"][kind].replace("services/shop/src/", "")
            text = (CODE_DIR / "src" / rel).read_text()
            assert re.search(rf"// #region {re.escape(region)} {kind}\b", text), f"{lab_id}: no {kind} region in {rel}"
