#!/usr/bin/env python3
"""Count the tests in one suite's output for ./nexamart2 test (standard library only).

    python3 tools/count_tests.py <kind> <log file> <exit code>

Prints "<passed> <failed> <skipped>". Kinds: pytest, node (node --test), unittest, selftest (tests/selftest.py's
JSON line) and check (a script that reports pass or fail as a whole: one test). Skipped counts every test that did
not run (skipped, todo, xfail, deselected). A suite that exits non-zero without a failure in its counts, or whose
output has no counts at all, counts one failure, so a crash can never read as green.
"""
from __future__ import annotations

import json
import re
import sys


def pytest_counts(text: str) -> tuple[int, int, int] | None:
    # The last summary line, for example "140 passed, 1 skipped in 16.46s" (with or without "=" padding).
    lines = [l for l in text.splitlines() if re.search(r"\b\d+ (passed|failed|skipped|errors?|xfailed|xpassed|deselected)\b", l)
             and re.search(r" in [\d.]+s", l)]
    if not lines:
        return None
    found = dict((k, int(n)) for n, k in re.findall(r"(\d+) (passed|failed|skipped|errors?|xfailed|xpassed|deselected)", lines[-1]))
    passed = found.get("passed", 0)
    failed = found.get("failed", 0) + found.get("error", 0) + found.get("errors", 0) + found.get("xpassed", 0)
    skipped = found.get("skipped", 0) + found.get("xfailed", 0) + found.get("deselected", 0)
    return passed, failed, skipped


def node_counts(text: str) -> tuple[int, int, int] | None:
    found = dict((k, int(n)) for k, n in re.findall(r"^\S*\s*(pass|fail|skipped|todo|cancelled) (\d+)\s*$", text, re.M))
    if "pass" not in found:
        return None
    return found["pass"], found.get("fail", 0) + found.get("cancelled", 0), found.get("skipped", 0) + found.get("todo", 0)


def unittest_counts(text: str) -> tuple[int, int, int] | None:
    ran = re.findall(r"^Ran (\d+) tests? in", text, re.M)
    verdict = re.findall(r"^(OK|FAILED)(?: \((.*)\))?\s*$", text, re.M)
    if not ran or not verdict:
        return None
    total = int(ran[-1])
    details = dict((k.strip(), int(v)) for k, v in re.findall(r"([a-z ]+)=(\d+)", verdict[-1][1] or ""))
    failed = details.get("failures", 0) + details.get("errors", 0) + details.get("unexpected successes", 0)
    skipped = details.get("skipped", 0) + details.get("expected failures", 0)
    return total - failed - skipped, failed, skipped


def selftest_counts(text: str) -> tuple[int, int, int] | None:
    for line in reversed(text.splitlines()):
        if line.startswith("{"):
            try:
                steps = json.loads(line)["steps"]
            except (ValueError, KeyError, TypeError):
                return None
            passed = sum(1 for s in steps if s.get("passed"))
            return passed, len(steps) - passed, 0
    return None


def main() -> int:
    kind, path, code = sys.argv[1], sys.argv[2], int(sys.argv[3])
    text = open(path, encoding="utf-8", errors="replace").read()
    parsers = {"pytest": pytest_counts, "node": node_counts, "unittest": unittest_counts, "selftest": selftest_counts,
               "check": lambda _t: (1, 0, 0) if code == 0 else (0, 1, 0)}
    counts = parsers[kind](text)
    if counts is None:
        counts = (0, 1, 0)
    passed, failed, skipped = counts
    if code != 0 and failed == 0:
        failed = 1
    print(passed, failed, skipped)
    return 0


if __name__ == "__main__":
    sys.exit(main())
