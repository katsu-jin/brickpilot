"""Phase 0 smoke test: proves pytest and the dev toolchain are wired up.

Replaced by real hub tests from Phase 1 (T1.4, T1.5).
"""

import shutil
import sys


def test_python_version():
    assert sys.version_info >= (3, 10)


def test_mpy_cross_available():
    assert shutil.which("mpy-cross") is not None, "mpy-cross missing: run `make setup`"
