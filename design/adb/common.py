"""Shared helpers for the Advanced Driving Base (ADB) transcription.

The ADB is LEGO Education's own SPIKE Prime model (45678 + expansion set), transcribed part by part
from its official building-instruction PDFs (books 1-5):
https://education.lego.com/en-us/product-resources/spike-prime/downloads/building-instructions/

One module per book: front.py (book 1), side.py (books 2 and 3, left and right), rear.py (book 4).
Each has build(m), which adds its parts to an ldr.Model with one m.step() per PDF step, in the
book's own LOCAL frame (the module docstring names the origin part). adb.py (book 5) places the
books as submodels.

LDraw frame: x right, y DOWN, z toward the viewer. Model.place takes studs (1 stud = 20 LDU).
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "..")
sys.path.insert(0, os.path.join(ROOT, "tools", "cad"))
from ldr import IDENTITY, matmul  # noqa: E402,F401
from ldr import apply as apply_rot  # noqa: E402,F401

# LDraw colour codes, as design/inventory/owned.csv lists them
BLACK, BLUE, GREEN, RED, YELLOW, WHITE = 0, 1, 2, 4, 14, 15
TAN, MAGENTA, RBROWN, LBG, DBG, AZURE = 19, 26, 70, 71, 72, 322

# Axis-aligned rotations (row-major LDraw 3x3). Turns are right-handed about the named axis.
RX90 = (1, 0, 0, 0, 0, -1, 0, 1, 0)
RX180 = (1, 0, 0, 0, -1, 0, 0, 0, -1)
RX270 = (1, 0, 0, 0, 0, 1, 0, -1, 0)
RY90 = (0, 0, 1, 0, 1, 0, -1, 0, 0)
RY180 = (-1, 0, 0, 0, 1, 0, 0, 0, -1)
RY270 = (0, 0, -1, 0, 1, 0, 1, 0, 0)
RZ90 = (0, -1, 0, 1, 0, 0, 0, 0, 1)
RZ180 = (-1, 0, 0, 0, -1, 0, 0, 0, 1)
RZ270 = (0, 1, 0, -1, 0, 0, 0, 0, 1)


def rot(*mats):
    """Compose rotations: rot(A, B) applies B first, then A (as LDraw nests them)."""
    out = IDENTITY
    for mat in mats:
        out = matmul(out, mat)
    return out


def ldu(*v):
    """LDU -> studs, for Model.place: ldu(-10, 0, 30) == (-0.5, 0, 1.5)."""
    return tuple(c / 20 for c in v)
