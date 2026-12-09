"""Smoke model for the design pipeline (task D0): a 7L beam, two axles and a
12T + 20T gear pair meshing 2 studs apart. `make design-check PART=_smoke` must pass."""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "tools", "cad"))
from ldr import ROT_X90, ROT_Z90, Model  # noqa: E402

BLACK, GREY, AZURE, TAN = 0, 71, 322, 19


def build():
    m = Model("smoke")
    m.comment("beam 7 lies flat along z; its holes run vertically (y)")
    m.place("32524", AZURE, (0, 0, 0))
    m.step()
    m.place("3705", BLACK, (0, -1, -1), ROT_Z90)  # axle 4, vertical, through hole z=-1
    m.place("3705", BLACK, (0, -1, 1), ROT_Z90)  # axle 4, vertical, through hole z=+1
    m.step()
    m.place("32270", BLACK, (0, -1, -1), ROT_X90)  # 12T on top of the beam
    m.place("18575", TAN, (0, -1, 1), ROT_X90)  # 20T: (12+20)/16 = 2 studs
    m.step()
    return m


if __name__ == "__main__":
    print("wrote", build().write(os.path.join(HERE, "smoke.mpd")))
