import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
# The Pybricks mock must win over anything else called `pybricks` (08-TESTING §1).
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "mock"))
