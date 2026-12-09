"""Load hub/lib/studio_core.py as a module against the Pybricks mock (for unit tests)."""

import importlib.util
from pathlib import Path

CORE = Path(__file__).resolve().parents[2] / "hub" / "lib" / "studio_core.py"


def load_studio_core():
    spec = importlib.util.spec_from_file_location("studio_core", CORE)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod
