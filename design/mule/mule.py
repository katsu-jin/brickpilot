"""MULE (Build 01) for the app's 3D view: LEGO's Advanced Driving Base + LEGO's Lift Arm tool +
claw A, from the transcribed books (design/adb, design/lift, design/claw). See notes.md.

MULE decision "do a" (7 Dec 2026): the Lift Arm takes the ADB's FRONT tool motor (port
C, lift); the rear tool motor moves onto claw A (port D), so book 4 is built with_motor=False.

Moving groups, so the app can animate the robot (LDrawLoader names a submodel's group by its
file name and places it by its type-1 matrix). Every group has identity rotation in APP axes:
  arm.ldr          the Lift Arm's turning parts, origin ON the pivot axle (along APP x), and
                   claw A's body pinned to the arm tip
  jaw-a / jaw-b    claw A's jaws (claw.mpd step 8), origin ON each jaw axle, jaws open
  wheel-l / wheel-r  from adb.build: a wheel and the parts that turn with it, origin on the axle

Claw A replaces the Lift Arm's 1x7 gear rack and its 3L axle (the rack would sit inside claw
motor D). Its two 11L rails (claw x +-2 studs) lie on the outer faces of the arm's two tip bent
beams (arm x +-1 stud): rail hole 11 on the tip beams' pin hole 196 LDU out from the pivot (a
friction pin), hole 10 on their end axle hole 216 (a blue axle pin, axle end in the beam). The
back of motor D then just meets the tip beams' ends (z -226). The claw rides the angled arm, so
its parts are marked PITCHED (off the world grid on every axis; tools/cad/ldr.py).

Coordinates (APP, LDU): x toward the robot's LEFT, y DOWN, z toward the back; the robot drives
along -z. Origin: centre of the drive axle (adb.py). The floor is at y = +110 (88 mm wheels).
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "..")
sys.path.insert(0, os.path.join(ROOT, "tools", "cad"))
sys.path.insert(0, os.path.join(ROOT, "design", "adb"))
sys.path.insert(0, os.path.join(ROOT, "design", "lift"))
import adb  # noqa: E402
import lift  # noqa: E402
from common import RY180, apply_rot, ldu, matmul  # noqa: E402
from ldr import IDENTITY, ROT_Z90, Model, flatten  # noqa: E402

BLACK, BLUE, YELLOW, WHITE, AZURE = 0, 1, 14, 15, 322
REQS = ("M1", "M2", "M3", "D1", "D4")

# distance sensor 37316 (identity: face toward -z, end pin holes along x at +-3 studs, y +-1;
# its origin is on those holes): claw frame studs, centred on the motor (x 0), under it (top
# y 1.55 against motor D's bottom at 1.5), holes at z 11
SENSOR = (0, 3, 11)
HANGER = (0, -1, 0, 0, 0, 1, -1, 0, 0)  # 32140: 4-leg down (+y), 2-leg toward -z, holes along x

CLAW_MPD = os.path.join(ROOT, "design", "claw", "claw.mpd")
CLAW_JAW_STEP = 7  # claw.mpd step 8 (0-based): the jaws and their links
JAW_PIVOTS = {"a": (0, -20), "b": (50, -20)}  # claw frame (x, z) LDU: jaw A, jaw B axles

LIFT_W = (120, -120, 0)  # the Lift Arm's frame origin in W (adb.py), identity rotation
RACK = "87761.dat"  # the Lift Arm's gear rack: claw A takes its place
RACK_AXLE = ("4519.dat", 216)  # its 3L axle in the tip beams' end axle holes (arm x 216)
# claw.mpd origin in the arm frame (APP axes, LDU from the pivot): rail holes z 10/11 studs on the
# tip beams' holes 216/196 (arm z -216/-196), rail row y 1 stud on the tip line (arm y 128)
CLAW_IN_ARM = (0, 108, -416)


def add(a, b):
    return tuple(x + y for x, y in zip(a, b, strict=True))


def parse(lines):
    """Type-1 lines of an ldr.Model -> (colour, pos LDU, rot, part, angled); STEP/comments kept."""
    angled = False
    for s in lines:
        if s == "0 !SS ANGLED":
            angled = True
        elif s.startswith("1 "):
            t = s.split(None, 14)
            yield (int(t[1]), tuple(float(v) for v in t[2:5]),
                   tuple(float(v) for v in t[5:14]), t[14], angled)
            angled = False
        else:
            yield s


def strip(part):
    return part[:-4] if part.endswith(".dat") else part


def lift_arm(m, asm):
    """The Lift Arm: base parts into m (via W), turning parts into the "arm" submodel (APP)."""
    lm = Model("lift")
    lift_sub = lift.build(lm)
    m.comment("Lift Arm tool (design/lift), pushed down into the ADB's magenta 11x7 frame")
    pivot_w = None
    for e in parse(lm.lines):
        if isinstance(e, str):
            if e.startswith("0 //"):
                m.lines.append(e)
            continue
        col, pos, rot, part, angled = e
        if part == lift_sub.filename:
            pivot_w = add(LIFT_W, pos)
            continue
        asm.put(strip(part), col, add(LIFT_W, pos), rot, angled=angled)
    m.step()

    a = m.submodel("arm")
    a.comment("Lift Arm turning parts (design/lift 'lift-arm'), origin on the pivot axle;"
              " the 1x7 rack is left out: claw A takes its place")
    for e in parse(lift_sub.lines):
        if isinstance(e, str):
            if e == "0 STEP" or e.startswith("0 //"):
                a.lines.append(e)
            continue
        col, pos, rot, part, angled = e
        if part == RACK or (part == RACK_AXLE[0] and abs(pos[0] - RACK_AXLE[1]) < 1):
            continue
        a.place(strip(part), col, ldu(*apply_rot(adb.Q, pos)), matmul(adb.Q, rot), angled=angled)
    return a, asm.to_app(pivot_w)


def claw_parts():
    """claw.mpd's parts in the claw frame, split into body and the two jaws."""
    body, jaws = [], {"a": [], "b": []}
    for p in flatten(CLAW_MPD):
        if p.step < CLAW_JAW_STEP:
            body.append(p)
        else:
            jaws["a" if p.pos[0] < 25 else "b"].append(p)
    return body, jaws


def place_raw(m, p, offset):
    """Re-place a flattened claw part (LDU) at offset, keeping its rotation; PITCHED (rides the arm)."""
    m.place(strip(p.part), p.colour, ldu(*add(p.pos, offset)), p.rot, angled="pitched")


def claw(a):
    """M3: claw A (claw.mpd) on the arm tip; jaws as their own groups."""
    a.comment("claw A: its 11L rails onto the tip bent beams: pins in hole 11 (beam hole 196),"
              " blue axle pins in hole 10 (axle end in the beam's end axle hole 216)")
    for x in (-30, 30):
        a.place("61332", BLACK, ldu(x, 128, -196), angled="pitched")
        # 43093 at identity: pin end toward +x, axle end toward -x
        a.place("43093", BLUE, ldu(x, 128, -216), IDENTITY if x > 0 else RY180,
                angled="pitched")
    a.step()
    a.comment("claw A body (claw.mpd steps 1-7)")
    body, jaws = claw_parts()
    for p in body:
        place_raw(a, p, CLAW_IN_ARM)
    a.step()
    for k in ("a", "b"):
        px, pz = JAW_PIVOTS[k]
        j = a.submodel("jaw-" + k)
        j.comment("claw A jaw %s, open, origin on its axle" % k.upper())
        for p in jaws[k]:
            place_raw(j, p, (-px, 0, -pz))
        a.place("jaw-%s.ldr" % k, 16, ldu(*add((px, 0, pz), CLAW_IN_ARM)), IDENTITY)
    a.step()


def at_claw(x, y, z):
    """Claw frame point (studs, claw.py) -> arm frame (studs)."""
    return ldu(*add((20 * x, 20 * y, 20 * z), CLAW_IN_ARM))


def distance_sensor(a):
    """D1/D4: the distance sensor hangs under motor D, eyes forward between the jaws (claw frame).

    It sits at jaw height (eyes y 3, jaw layers y 2-3): the only height that sees a crate
    between the jaws, since motor D and the gear cage fill y -3.5 .. 1.5 ahead of it. Its face
    is at z 7.55 (hole z SENSOR[2] - 3.45), 9 studs (72 mm) behind an object pushed against the
    cage (z -1.5): D4. Mount, each side x = +-:
      * a 7L beam along z at x 3, y 1 (outside the rail, above the sensor), pins into rail holes
        6 and 8 (both free);
      * a 2x4 L (32140) at x 4: its 4-leg hangs down at z 11 (holes y 1..4), its 2-leg runs
        along the 7L at y 1 (z 10, 11): two pins into the 7L, two into the sensor's end
        holes (y 2 and 4).
    """
    sx, sy, sz = SENSOR
    a.comment("distance sensor under motor D, looking forward between the jaws (D1, D4)")
    for side in (-1, 1):
        a.place("32524", AZURE, at_claw(3 * side, 1, 8), ROT_Z90, angled="pitched")
        for z in (6, 8):
            a.place("61332", BLACK, at_claw(2.5 * side, 1, z), angled="pitched")
    a.step()
    for side in (-1, 1):
        a.place("32140", YELLOW, at_claw(4 * side, 1, sz), HANGER, angled="pitched")
        for y, z in ((1, sz - 1), (1, sz)):
            a.place("61332", BLACK, at_claw(3.5 * side, y, z), angled="pitched")
    a.step()
    a.place("37316", WHITE, at_claw(sx, sy, sz), IDENTITY, angled="pitched")
    for side in (-1, 1):
        for y in (sy - 1, sy + 1):
            a.place("61332", BLACK, at_claw(3.5 * side, y, sz), angled="pitched")
    a.step()


def build(m):
    asm = adb.build(m, rear_motor=False)
    a, pivot = lift_arm(m, asm)
    claw(a)
    distance_sensor(a)
    m.place("arm.ldr", 16, ldu(*pivot), IDENTITY)
    m.step()
    return asm


def main():
    m = Model("mule", requirements=REQS)
    m.comment("MULE: ADB (rear motor moved to claw A) + Lift Arm + claw A, APP frame (notes.md)")
    build(m)
    print("wrote", m.write(os.path.join(HERE, "mule.mpd")))


if __name__ == "__main__":
    main()
