"""Lab catalogue: loads and validates labs/<LAB-ID>/lab-manifest.yaml.

The academy refuses to start when any manifest is broken: every problem raises ManifestError naming the file.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

import yaml

MANIFEST_NAME = "lab-manifest.yaml"

LAB_IDS = (
    "OPR-01", "OPR-02", "OPR-03", "AUTH-01", "AUTH-02", "AUTH-03", "BOOL-01", "BOOL-02", "BLIND-01", "BLIND-02",
    "API-01", "API-02", "AGG-01", "AGG-02", "AGG-03", "SEC-01", "SEC-02", "MDB-01", "RED-01", "RED-02",
    "CDB-01", "CDB-02",
    # API labs (templates/api-labs.md)
    "REST-01", "REST-02", "REST-03", "REST-04", "REST-05", "REST-06", "REST-07", "REST-08", "REST-09",
    "SOAP-01", "SOAP-02", "SOAP-03", "SOAP-04", "SOAP-05", "SOAP-06", "SOAP-07", "SOAP-08",
    "GQL-01", "GQL-02", "GQL-03", "GQL-04", "GQL-05", "GQL-06", "GQL-07", "GQL-08",
    # Very Hard and Insane API labs (templates/hard-labs.md)
    "REST-VH-01", "REST-VH-02", "REST-VH-03", "REST-VH-04", "REST-INS-01", "REST-INS-02", "REST-INS-03", "REST-INS-04",
    "SOAP-VH-01", "SOAP-VH-02", "SOAP-VH-03", "SOAP-VH-04", "SOAP-INS-01", "SOAP-INS-02", "SOAP-INS-03", "SOAP-INS-04",
    "GQL-VH-01", "GQL-VH-02", "GQL-VH-03", "GQL-VH-04", "GQL-INS-01", "GQL-INS-02", "GQL-INS-03", "GQL-INS-04",
)

CATEGORIES = {
    "operator": "MongoDB operator injection",
    "auth": "Authentication bypass",
    "boolean": "Boolean-based injection",
    "blind": "Blind injection",
    "json-api": "Injection in JSON APIs",
    "aggregation": "Aggregation pipeline injection",
    "second-order": "Second-order injection",
    "engine": "Database-specific behaviour",
    # API labs: the category is the API; `technique` names one of the categories above.
    "rest-api": "REST API",
    "soap-api": "SOAP API",
    "graphql-api": "GraphQL API",
}
TECHNIQUES = ("operator", "auth", "boolean", "blind", "json-api", "aggregation", "second-order", "engine")
API_CATEGORIES = {"rest-api": "rest", "soap-api": "soap", "graphql-api": "graphql"}
API_TYPES = {"rest": "REST", "soap": "SOAP", "graphql": "GraphQL"}
DIFFICULTIES = ("Beginner", "Intermediate", "Advanced", "Very Hard", "Insane")
# At these levels the lab page does not name the vulnerable input or the query context (templates/hard-labs.md).
HARD_LEVELS = ("Very Hard", "Insane")
ENGINES = {"mongodb": "MongoDB", "redis": "Redis", "couchdb": "CouchDB"}
PRIMARY_CWE = "CWE-943"
CODE_PREFIX = "services/shop/src/"

# Text placeholders filled from the lab instance's facts (reported by the validator).
PLACEHOLDERS = ("target_order", "licence_order", "seller_api_key", "admin_email", "learner_ref", "northwind", "pin_tracking")

_ID_PATTERN = re.compile(r"^[A-Z]{2,8}(?:-(?:VH|INS))?-\d{2}$")

# (dotted key, accepted types). Strings must be non-empty, lists non-empty.
_STR = (str,)
_LIST = (list,)
_TEXT_OR_LIST = (str, list)
REQUIRED_FIELDS = (
    ("id", _STR), ("order", (int,)), ("title", _STR), ("category", _STR), ("difficulty", _STR),
    ("engine", _STR), ("engine_version", _STR), ("cwe.primary", _STR),
    ("summary", _STR), ("scenario", _STR), ("objective", _STR),
    ("application.feature", _STR), ("application.route", _STR), ("application.vulnerable_parameter", _STR),
    ("application.query_context", _STR), ("application.start", _STR),
    ("query.vulnerable", _STR), ("query.secure", _STR),
    ("learning_objectives", _LIST), ("prerequisites", _LIST), ("accounts", _LIST),
    ("completion.rule", _STR), ("completion.condition", _STR), ("completion.evidence", _STR),
    ("reset.procedure", _TEXT_OR_LIST),
    ("secure_implementation.reference", _STR), ("secure_implementation.summary", _STR),
    ("code.region", _STR), ("code.vulnerable", _STR), ("code.secure", _STR),
    ("source_to_sink", _LIST), ("root_cause", _STR), ("remediation", _LIST), ("hints", _LIST),
    ("solution.walkthrough", _LIST), ("database_notes", _TEXT_OR_LIST), ("regression_test", _STR),
)
_STRING_LISTS = ("learning_objectives", "prerequisites", "source_to_sink", "remediation", "hints")


class ManifestError(ValueError):
    """A lab manifest is missing, unreadable or invalid."""


def _lookup(data: dict, dotted: str):
    node = data
    for part in dotted.split("."):
        if not isinstance(node, dict) or part not in node:
            raise KeyError(dotted)
        node = node[part]
    return node


def _type_name(types: tuple) -> str:
    return " or ".join({str: "text", int: "an integer", list: "a list"}[t] for t in types)


def validate_manifest(data, source: str, folder: str | None = None) -> None:
    """Raise ManifestError("<source>: <problem>") on the first problem found."""

    def fail(problem: str):
        raise ManifestError(f"{source}: {problem}")

    if not isinstance(data, dict):
        fail("the manifest is not a YAML mapping")
    for key, types in REQUIRED_FIELDS:
        try:
            value = _lookup(data, key)
        except KeyError:
            fail(f"missing required key '{key}'")
        if isinstance(value, bool) or not isinstance(value, types):
            fail(f"'{key}' must be {_type_name(types)}")
        if isinstance(value, str) and not value.strip():
            fail(f"'{key}' is empty")
        if isinstance(value, list) and not value:
            fail(f"'{key}' is an empty list")
        if isinstance(value, list) and str in types and not all(isinstance(v, str) and v.strip() for v in value):
            fail(f"'{key}' must be text or a list of non-empty strings")

    lab_id = data["id"]
    if not _ID_PATTERN.match(lab_id):
        fail(f"id '{lab_id}' does not look like a lab id (for example OPR-01)")
    if folder is not None and lab_id != folder:
        fail(f"id '{lab_id}' does not match its folder name '{folder}'")
    if data["order"] < 1:
        fail("'order' must be 1 or more")
    if data["category"] not in CATEGORIES:
        fail(f"unknown category '{data['category']}' (expected one of {', '.join(CATEGORIES)})")
    if data["difficulty"] not in DIFFICULTIES:
        fail(f"unknown difficulty '{data['difficulty']}' (expected one of {', '.join(DIFFICULTIES)})")
    if data["engine"] not in ENGINES:
        fail(f"unknown engine '{data['engine']}' (expected one of {', '.join(ENGINES)})")
    if data["cwe"]["primary"] != PRIMARY_CWE:
        fail(f"cwe.primary must be {PRIMARY_CWE}, not '{data['cwe']['primary']}'")
    related = data["cwe"].get("related", [])
    if not isinstance(related, list) or not all(isinstance(c, str) and c.startswith("CWE-") for c in related):
        fail("cwe.related must be a list of CWE ids")
    if not data["application"]["start"].startswith("/"):
        fail("application.start must be a path starting with /")
    others = data["application"].get("other_parameters", [])
    if not isinstance(others, list) or not all(isinstance(p, str) for p in others):
        fail("application.other_parameters must be a list of strings")
    for key in _STRING_LISTS:
        if not all(isinstance(item, str) and item.strip() for item in data[key]):
            fail(f"every item of '{key}' must be non-empty text")
    if len(data["hints"]) < 3:
        fail(f"at least 3 hints are required ({len(data['hints'])} given)")
    for n, account in enumerate(data["accounts"], 1):
        if not isinstance(account, dict):
            fail(f"accounts[{n}] must be a mapping with username, password and role")
        for field in ("username", "password", "role"):
            value = account.get(field)
            if value is None or isinstance(value, (dict, list)) or not str(value).strip():
                fail(f"accounts[{n}].{field} is missing or empty")
    for n, step in enumerate(data["solution"]["walkthrough"], 1):
        if not isinstance(step, dict) or not isinstance(step.get("text"), str) or not step["text"].strip():
            fail(f"solution.walkthrough[{n}] must be a mapping with non-empty 'text'")
        if "code" in step and not isinstance(step["code"], str):
            fail(f"solution.walkthrough[{n}].code must be text")
    for kind in ("vulnerable", "secure"):
        path = data["code"][kind]
        if not path.startswith(CODE_PREFIX) or ".." in Path(path).parts or "\\" in path:
            fail(f"code.{kind} must be a path under {CODE_PREFIX} (got '{path}')")
    scope = data["reset"].get("scope", [])
    if not isinstance(scope, list):
        fail("reset.scope must be a list")
    api = API_CATEGORIES.get(data["category"])
    if api:
        if data.get("technique") not in TECHNIQUES:
            fail(f"an API lab needs 'technique', one of {', '.join(TECHNIQUES)} (got '{data.get('technique')}')")
        if data.get("api") != api:
            fail(f"'api' must be '{api}' for category {data['category']} (got '{data.get('api')}')")
        entry = data.get("api_entry")
        if not isinstance(entry, str) or not entry.strip():
            fail("an API lab needs 'api_entry' (its base URL, WSDL or GraphQL endpoint)")
    elif any(k in data for k in ("technique", "api", "api_entry")):
        fail("'technique', 'api' and 'api_entry' belong to API labs only")
    if data["difficulty"] in HARD_LEVELS and not api:
        fail(f"{data['difficulty']} labs are API labs (templates/hard-labs.md)")
    chain = data.get("chain_techniques")
    if data["difficulty"] == "Insane":
        if not isinstance(chain, list) or len(set(chain)) < 2 or not all(t in TECHNIQUES for t in chain) \
                or data.get("technique") not in chain:
            fail("an Insane lab needs 'chain_techniques': two or more techniques, its own 'technique' among them")
    elif chain is not None:
        fail("'chain_techniques' belongs to Insane labs only")


def fill_placeholders(value, facts):
    """Replace the known {placeholders} with the instance's facts, recursively.

    Only the known keys are replaced, by plain string replacement, so stray braces (JSON in code samples) are left
    alone; a missing fact leaves its placeholder as written.
    """
    if isinstance(value, str):
        if "{" not in value or not isinstance(facts, dict):
            return value
        for key in PLACEHOLDERS:
            token = "{" + key + "}"
            fact = facts.get(key)
            if token in value and fact is not None and str(fact) != "":
                value = value.replace(token, str(fact))
        return value
    if isinstance(value, dict):
        return {k: fill_placeholders(v, facts) for k, v in value.items()}
    if isinstance(value, list):
        return [fill_placeholders(v, facts) for v in value]
    return value


@dataclass
class Lab:
    data: dict
    path: Path

    def __getattr__(self, item):  # template access: lab.title, lab.hints, ...
        try:
            return self.data[item]
        except KeyError as exc:
            raise AttributeError(item) from exc

    @property
    def category_label(self) -> str:
        return CATEGORIES[self.data["category"]]

    @property
    def engine_label(self) -> str:
        return ENGINES[self.data["engine"]]

    @property
    def technique_label(self) -> str | None:
        """API labs: the technique, shown as a second category badge after the API category."""
        technique = self.data.get("technique")
        return CATEGORIES[technique] if technique else None

    @property
    def api_label(self) -> str | None:
        api = self.data.get("api")
        return f"{API_TYPES[api]} API" if api else None

    @property
    def difficulty_class(self) -> str:
        """The badge class suffix: b-beginner … b-very-hard, b-insane."""
        return self.data["difficulty"].lower().replace(" ", "-")

    @property
    def hard(self) -> bool:
        return self.data["difficulty"] in HARD_LEVELS

    @property
    def chain_labels(self) -> list[str]:
        """Insane labs: the chain's other techniques, shown after the lab's own technique badge."""
        return [CATEGORIES[t] for t in self.data.get("chain_techniques", []) if t != self.data.get("technique")]

    @property
    def related_cwes(self) -> list[str]:
        return list(self.data["cwe"].get("related", []))

    @property
    def walkthrough(self) -> list[dict]:
        return self.data["solution"]["walkthrough"]

    @property
    def reset_steps(self) -> list[str]:
        procedure = self.data["reset"]["procedure"]
        return [procedure] if isinstance(procedure, str) else list(procedure)

    @property
    def notes(self) -> list[str]:
        notes = self.data["database_notes"]
        return [notes] if isinstance(notes, str) else list(notes)

    def with_facts(self, facts) -> "Lab":
        return Lab(fill_placeholders(self.data, facts or {}), self.path)

    def search_text(self) -> str:
        app = self.data["application"]
        hidden = self.hard  # not searchable at these levels: finding them is part of the lab
        parts = [self.data["id"], self.data["title"], self.data["summary"], app["route"], app["feature"],
                 "" if hidden else app["vulnerable_parameter"], "" if hidden else app["query_context"],
                 self.category_label, self.engine_label,
                 self.technique_label or "", self.api_label or "",
                 self.data["engine_version"], self.data["cwe"]["primary"], *self.related_cwes, self.data["difficulty"]]
        return " ".join(str(p) for p in parts).lower()


def load_manifest(path: Path, folder: str | None = None) -> Lab:
    path = Path(path)
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        raise ManifestError(f"{path}: cannot read the manifest ({exc})") from None
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        raise ManifestError(f"{path}: invalid YAML ({exc})") from None
    validate_manifest(data, str(path), folder)
    return Lab(data, path)


def load_labs(labs_dir: Path) -> list[Lab]:
    labs_dir = Path(labs_dir)
    if not labs_dir.is_dir():
        raise ManifestError(f"{labs_dir}: the labs folder does not exist")
    labs: list[Lab] = []
    for entry in sorted(labs_dir.iterdir()):
        if not entry.is_dir() or not _ID_PATTERN.match(entry.name):
            continue  # README files, shared folders
        manifest = entry / MANIFEST_NAME
        if not manifest.is_file():
            raise ManifestError(f"{manifest}: missing (every lab folder needs a {MANIFEST_NAME})")
        labs.append(load_manifest(manifest, entry.name))
    if not labs:
        raise ManifestError(f"{labs_dir}: no lab manifests found")
    seen_orders: dict[int, str] = {}
    for lab in labs:
        if lab.order in seen_orders:
            raise ManifestError(f"{lab.path}: order {lab.order} is also used by {seen_orders[lab.order]}")
        seen_orders[lab.order] = lab.id
    return sorted(labs, key=lambda lab: lab.order)


class Catalog:
    def __init__(self, labs_dir: Path):
        self.labs = load_labs(labs_dir)
        self._by_id = {lab.id: lab for lab in self.labs}

    def get(self, lab_id: str) -> Lab | None:
        return self._by_id.get(lab_id)

    @property
    def ids(self) -> list[str]:
        return [lab.id for lab in self.labs]

    def neighbours(self, lab: Lab) -> tuple[Lab | None, Lab | None]:
        index = self.labs.index(lab)
        return (self.labs[index - 1] if index > 0 else None,
                self.labs[index + 1] if index + 1 < len(self.labs) else None)
