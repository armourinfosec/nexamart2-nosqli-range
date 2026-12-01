#!/usr/bin/env python3
"""tools/count_tests.py: the per-suite counts behind ./nexamart2 test's TOTAL line (standard library only).

Every sample below is the real output format of the runner it stands for. The point of these tests is that a
failure, a skip or a crash can never be counted as a pass.
"""
from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[2]


def count(kind: str, text: str, code: int = 0) -> tuple[int, int, int]:
    with tempfile.NamedTemporaryFile("w", suffix=".log", delete=False) as f:
        f.write(text)
    try:
        out = subprocess.run([sys.executable, str(APP / "tools" / "count_tests.py"), kind, f.name, str(code)],
                             capture_output=True, text=True, check=True).stdout.split()
    finally:
        Path(f.name).unlink()
    return tuple(int(n) for n in out)


class Pytest(unittest.TestCase):
    def test_all_passed(self):
        self.assertEqual(count("pytest", "....\n141 passed in 16.46s\n"), (141, 0, 0))

    def test_skips_and_failures_are_counted(self):
        text = "..s.F\n=========== 1 failed, 139 passed, 1 skipped, 2 xfailed in 18.02s ===========\n"
        self.assertEqual(count("pytest", text, 1), (139, 1, 3))

    def test_errors_and_deselected(self):
        self.assertEqual(count("pytest", "1 passed, 2 errors, 4 deselected in 0.5s\n", 1), (1, 2, 4))

    def test_crash_without_a_summary_is_a_failure(self):
        self.assertEqual(count("pytest", "ImportError: no module named x\n", 4), (0, 1, 0))


class Node(unittest.TestCase):
    SAMPLE = "ℹ tests 27\nℹ suites 0\nℹ pass {p}\nℹ fail {f}\nℹ cancelled {c}\nℹ skipped {s}\nℹ todo {t}\nℹ duration_ms 1200\n"

    def test_all_passed(self):
        self.assertEqual(count("node", self.SAMPLE.format(p=27, f=0, c=0, s=0, t=0)), (27, 0, 0))

    def test_failed_cancelled_skipped_todo(self):
        self.assertEqual(count("node", self.SAMPLE.format(p=20, f=2, c=1, s=3, t=1), 1), (20, 3, 4))


class Unittest(unittest.TestCase):
    def test_ok(self):
        self.assertEqual(count("unittest", "----\nRan 12 tests in 0.6s\n\nOK\n"), (12, 0, 0))

    def test_ok_with_skips(self):
        self.assertEqual(count("unittest", "Ran 12 tests in 0.6s\n\nOK (skipped=2)\n"), (10, 0, 2))

    def test_failed(self):
        self.assertEqual(count("unittest", "Ran 12 tests in 0.6s\n\nFAILED (failures=1, errors=1, skipped=1)\n", 1),
                         (9, 2, 1))


class Other(unittest.TestCase):
    def test_selftest_steps(self):
        line = '{"version": 1, "steps": [{"step": "move", "passed": true}, {"step": "act", "passed": false}]}'
        self.assertEqual(count("selftest", "noise\n" + line + "\n"), (1, 1, 0))

    def test_selftest_without_json_is_a_failure(self):
        self.assertEqual(count("selftest", "Traceback ...\n", 1), (0, 1, 0))

    def test_check(self):
        self.assertEqual(count("check", "compose checks passed\n", 0), (1, 0, 0))
        self.assertEqual(count("check", "FAIL x\n", 1), (0, 1, 0))

    def test_nonzero_exit_with_clean_counts_is_a_failure(self):
        self.assertEqual(count("pytest", "3 passed in 1.0s\n", 2), (3, 1, 0))


if __name__ == "__main__":
    unittest.main(verbosity=2)
