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


ORIGINAL = 22  # the labs before the API labs; their mix must not change
API_SPLIT = {"rest": {"Beginner": 3, "Intermediate": 3, "Advanced": 3},  # templates/api-labs.md
             "soap": {"Beginner": 3, "Intermediate": 3, "Advanced": 2},
             "graphql": {"Beginner": 2, "Intermediate": 3, "Advanced": 3}}
HARD_LEVELS = ("Very Hard", "Insane")
HARD_SPLIT = {api: {"Very Hard": 4, "Insane": 4} for api in ("rest", "soap", "graphql")}  # templates/hard-labs.md
TECHNIQUES = {"operator", "auth", "boolean", "blind", "json-api", "aggregation", "second-order", "engine"}
LEVELS = ["Beginner", "Intermediate", "Advanced", "Very Hard", "Insane"]


def hard(d):
    return d["difficulty"] in HARD_LEVELS


def test_manifests_match_the_validator_registry():
    m = manifests()
    assert sorted(m) == sorted(LAB_IDS)
    assert len(m) == ORIGINAL + sum(sum(s.values()) for s in API_SPLIT.values()) + sum(sum(s.values()) for s in HARD_SPLIT.values())
    for lab_id, doc in m.items():
        assert doc["id"] == lab_id
        assert doc["title"] == LABS[lab_id].title
        assert doc["completion"]["rule"] == LABS[lab_id].rule
        assert doc["application"]["start"] == LABS[lab_id].start
        assert doc["engine"] == LABS[lab_id].engine


def test_difficulty_engine_and_cwe_mix():
    m = manifests().values()
    original = [d for d in m if "api" not in d]
    assert len(original) == ORIGINAL
    assert [d["difficulty"] for d in original].count("Beginner") == 5
    assert [d["difficulty"] for d in original].count("Intermediate") == 10
    assert [d["difficulty"] for d in original].count("Advanced") == 7
    assert [d["engine"] for d in original].count("mongodb") == 18
    for d in m:
        assert d["cwe"]["primary"] == "CWE-943"
        assert "CWE-89" not in (d["cwe"].get("related") or [])
        assert len(d["hints"]) >= 3


def test_api_labs_follow_the_split_and_name_their_technique():
    m = manifests()
    api = {k: d for k, d in m.items() if "api" in d and not hard(d)}
    for kind, split in API_SPLIT.items():
        labs = [d for d in api.values() if d["api"] == kind]
        assert {lvl: [d["difficulty"] for d in labs].count(lvl) for lvl in split} == split, kind
    prefix = {"rest": "REST", "soap": "SOAP", "graphql": "GQL"}
    after = max(d["order"] for d in m.values() if "api" not in d)
    ranks = {"rest": 0, "soap": 1, "graphql": 2}
    ordered = sorted(api.values(), key=lambda d: d["order"])
    assert [d["order"] for d in ordered] == list(range(after + 1, after + 1 + len(ordered)))
    levels = ["Beginner", "Intermediate", "Advanced"]
    assert ordered == sorted(ordered, key=lambda d: (ranks[d["api"]], levels.index(d["difficulty"]), d["id"]))
    for lab_id, d in api.items():
        assert lab_id.startswith(prefix[d["api"]] + "-") and d["category"] == f"{d['api']}-api"
        assert d["technique"] in TECHNIQUES and d["api_entry"].strip()


def test_api_labs_use_every_category_as_a_technique_and_each_api_every_engine():
    api = [d for d in manifests().values() if "api" in d and not hard(d)]
    assert {d["technique"] for d in api} == TECHNIQUES
    for kind in API_SPLIT:
        assert {d["engine"] for d in api if d["api"] == kind} == {"mongodb", "redis", "couchdb"}, kind


def test_hard_labs_follow_the_split_order_and_chain_rules():
    m = manifests()
    hard_labs = {k: d for k, d in m.items() if hard(d)}
    for kind, split in HARD_SPLIT.items():
        labs = [d for d in hard_labs.values() if d["api"] == kind]
        assert {lvl: [d["difficulty"] for d in labs].count(lvl) for lvl in split} == split, kind
    prefix = {"rest": "REST", "soap": "SOAP", "graphql": "GQL"}
    ranks = {"rest": 0, "soap": 1, "graphql": 2}
    after = max(d["order"] for d in m.values() if not hard(d))
    ordered = sorted(hard_labs.values(), key=lambda d: d["order"])
    assert [d["order"] for d in ordered] == list(range(after + 1, after + 1 + len(ordered)))
    assert ordered == sorted(ordered, key=lambda d: (ranks[d["api"]], LEVELS.index(d["difficulty"]), d["id"]))
    for lab_id, d in hard_labs.items():
        level = "VH" if d["difficulty"] == "Very Hard" else "INS"
        assert re.fullmatch(rf"{prefix[d['api']]}-{level}-0[1-4]", lab_id), lab_id
        assert d["category"] == f"{d['api']}-api" and d["technique"] in TECHNIQUES and d["api_entry"].strip()
        if d["difficulty"] == "Insane":
            chain = d["chain_techniques"]
            assert len(set(chain)) >= 2 and set(chain) <= TECHNIQUES and d["technique"] in chain, lab_id
            assert len(d["source_to_sink"]) >= 4, f"{lab_id}: the way in and at least three steps"
        else:
            assert "chain_techniques" not in d
        last = d["solution"]["walkthrough"][-1]
        assert "solution script" in last["text"] and "NM2_COOKIE" in last["code"], lab_id


def test_hard_labs_use_every_category_as_a_technique_and_each_api_every_engine():
    hard_labs = [d for d in manifests().values() if hard(d)]
    assert len(hard_labs) == 24
    assert {d["technique"] for d in hard_labs} == TECHNIQUES  # templates/hard-labs.md: every category at least once
    for kind in HARD_SPLIT:
        assert {d["engine"] for d in hard_labs if d["api"] == kind} == {"mongodb", "redis", "couchdb"}, kind


def test_regression_tests_named_in_manifests_exist():
    source = (TESTS_DIR / "test_labs.py").read_text()
    assert "def test_exploit(" in source
    for lab_id, d in manifests().items():
        path, node = d["regression_test"].split("::")
        assert path == "tests/e2e/test_labs.py"
        assert node == f"test_exploit[{lab_id}-vulnerable]"
        if hard(d):  # the walkthrough's own solution script is the exploit (x_script)
            assert "EXPLOITS.update({lab: x_script for lab in HARD_LABS})" in source
        else:
            assert f'"{lab_id}": x_' in source, f"no exploit for {lab_id}"


def test_code_regions_exist_for_both_implementations():
    for lab_id, d in manifests().items():
        region = d["code"]["region"]
        for kind in ("vulnerable", "secure"):
            rel = d["code"][kind].replace("services/shop/src/", "")
            text = (CODE_DIR / "src" / rel).read_text()
            assert re.search(rf"// #region {re.escape(region)} {kind}\b", text), f"{lab_id}: no {kind} region in {rel}"
