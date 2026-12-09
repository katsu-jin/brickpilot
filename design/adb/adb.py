"""ADB book 5 of 5: the ASSEMBLY of LEGO Education's Advanced Driving Base, from the official
advanced-driving-base-bi-pdf-book5of5.pdf (19 steps; page 23 is the port map).
https://education.lego.com/en-us/product-resources/spike-prime/downloads/building-instructions/

The four books are submodels in their own LOCAL frames (front.py, side.py, rear.py), placed here
with whole-stud rotations; the hub and book 5's own parts are placed directly.

TWO FRAMES (LDU):
  W, the book-1 frame (front.py): the azure 15x11 frame at the origin, +x = the robot's FRONT,
    +z = the robot's LEFT, y down. All poses below are written in W.
  APP, the frame this model is written in (the app's 3D view and design/mule/mule.py use it):
    x = the robot's LEFT, y DOWN, z = BACK (the robot drives along -z), origin = the centre of
    the drive axle. APP = Q * W - Q * AXLE_W.

POSES (how the books join, read from book 5 and the books' own reports):
  * Hub 45601, identity: lies flat, ports A/C/E on the rear long face, the centre button at the
    robot's right (E/F end). Its bottom rests on the drive motors' top faces; their upward pins
    (side.py step 1) enter its bottom holes at hub (x +-60, z +-100).
  * Left side = book 2 (local +x up, wheel side -y out to +z, +z toward book 1); right side =
    book 3 (its mirror). Book 2 is on the robot's LEFT: the other way round would need a mirror
    matrix. (LEGO's download page calls book 2 "Right side"; its cable goes to port A, which is on
    the left of the robot here.)
  * Rear = book 4, identity: its 63869 rows take the sides' blue pins, its magenta frame's two
    axle pins enter the hub's rear holes (hub x -70, z +-80, 1 stud above its bottom).
  * Front = book 1 at the origin. SIDE_W (below) places the rigid {sides, rear, hub} cluster on
    it.

WHEELS: side.py tags the 7 parts that turn with each wheel ("0 // [wheel]"). They are moved into
the submodels wheel-l / wheel-r: origin on the axle at the wheel's centre, identity rotation in
the APP frame, so the app spins each about its own x axis (as for design/mule/mule.py).
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import front  # noqa: E402
import rear  # noqa: E402
import side  # noqa: E402
from common import (  # noqa: E402
    BLACK,
    IDENTITY,
    LBG,
    MAGENTA,
    RBROWN,
    RED,
    RY90,
    RY180,
    RZ270,
    YELLOW,
    apply_rot,
    ldu,
    matmul,
)
from front import PIN_UP, XBLOCK  # noqa: E402
from ldr import Model  # noqa: E402

REQS = ()

# W -> APP rotation: APP x = W z (left), APP y = W y, APP z = -W x (back)
Q = (0, 0, 1, 0, 1, 0, -1, 0, 0)

# Book 2 (left side) in W: local x -> up (-y), local y -> -z (wheel side out to +z), local z -> +x
R_LEFT = (0, 0, 1, -1, 0, 0, 0, -1, 0)
# Book 3 (right side, side.py's mirror of book 2): the mirror of R_LEFT across z = 0
R_RIGHT = (0, 0, 1, 1, 0, 0, 0, 1, 0)

# The {sides, rear, hub} cluster on the front frame: the left side's origin (its motor) in W.
SIDE_W = (-80, -60, 120)


def cluster(sw):
    """Poses in W of everything that rides with the sides, from the left side's origin."""
    x, y, z = sw
    return {
        "left": (R_LEFT, (x, y, z)),
        "right": (R_RIGHT, (x, y, -z)),
        "rear": (IDENTITY, (x - 120, y + 20, -60)),  # rows at rear z -60 / 180 -> W z -+120
        "hub": (IDENTITY, (x + 40, y - 50, 0)),
        "axle": (x, y, 0),  # the drive axle's centre (both wheel centres at z = +-(z + 60))
    }


def add(a, b):
    return tuple(p + q for p, q in zip(a, b, strict=True))


def sub(a, b):
    return tuple(p - q for p, q in zip(a, b, strict=True))


class Assembly:
    """Writes parts and submodels given in W into a Model in the APP frame."""

    def __init__(self, m, sw=SIDE_W):
        self.m = m
        self.poses = cluster(sw)
        self.t = tuple(-c for c in apply_rot(Q, self.poses["axle"]))

    def to_app(self, pos_w):
        return add(apply_rot(Q, pos_w), self.t)

    def put(self, part, colour, pos_w, rot_w=IDENTITY, angled=False):
        self.m.place(part, colour, ldu(*self.to_app(pos_w)), matmul(Q, rot_w), angled=angled)

    def place_sub(self, name, rot_w, pos_w):
        self.put(name + ".ldr", 16, pos_w, rot_w)


def split_wheel(sm):
    """Take the parts tagged '0 // [wheel]' out of side model sm -> [(line, angled)]."""
    keep, wheel, tagged, angled = [], [], False, False
    for s in sm.lines:
        if s == "0 // [wheel]":
            tagged = True
            continue
        if s == "0 !SS ANGLED":
            angled = True
            continue
        if s.startswith("1 ") and tagged:
            wheel.append((s, angled))
        else:
            if angled:
                keep.append("0 !SS ANGLED")
            keep.append(s)
        if s.startswith("1 "):
            tagged = angled = False
    sm.lines[:] = keep
    return wheel


def wheel_model(asm, name, lines, rot_side, pos_side):
    """Submodel `name`: the wheel parts in APP axes, origin on the wheel centre."""
    centre_w = add(apply_rot(rot_side, side.WHEEL_CENTRE), pos_side)
    centre = asm.to_app(centre_w)
    w = asm.m.submodel(name)
    w.comment("wheel and the parts that turn with it, origin on the axle at the wheel centre")
    for s, angled in lines:
        tok = s.split(None, 14)
        local = tuple(float(t) for t in tok[2:5])
        r = tuple(float(t) for t in tok[5:14])
        pos = sub(asm.to_app(add(apply_rot(rot_side, local), pos_side)), centre)
        w.place(tok[14], int(tok[1]), ldu(*pos), matmul(Q, matmul(rot_side, r)), angled=angled)
    asm.m.place(name + ".ldr", 16, ldu(*centre), IDENTITY)
    return centre


def build(m, sw=SIDE_W, rear_motor=True):
    """Add the whole ADB to Model m (APP frame). Returns the Assembly (poses, to_app)."""
    asm = Assembly(m, sw)
    P = asm.poses

    m.comment("book 5 steps 1-5: hub and the cables (not modelled); book 1, the front part")
    f = m.submodel("adb-front")
    front.build(f)
    asm.place_sub("adb-front", IDENTITY, (0, 0, 0))
    m.step()

    for k, (book, name) in enumerate((("left", "wheel-l"), ("right", "wheel-r"))):
        m.comment("book 5 step %d: %s side (book %d) onto the front part"
                  % (6 if k == 0 else 8, book, 2 if k == 0 else 3))
        s = m.submodel("adb-side-" + book[0])
        # side.py names the books by LEGO's titles: book 2 "right", book 3 "left". Book 2 is
        # the robot's LEFT side here (see the docstring), so the names cross over.
        side.build(s, "right" if book == "left" else "left")
        wheel = split_wheel(s)
        rot, pos = P[book]
        asm.place_sub("adb-side-" + book[0], rot, pos)
        wheel_model(asm, name, wheel, rot, pos)
        if k == 0:
            m.step()
            m.comment("book 5 step 7: hub on the left motor's pins")
            asm.put("45601", YELLOW, P["hub"][1])
        m.step()

    m.comment("book 5 steps 9-10: book 4, the rear part, onto the sides' pins and the hub")
    r = m.submodel("adb-rear")
    rear.build(r, with_motor=rear_motor)
    asm.place_sub("adb-rear", *P["rear"])
    m.step()

    m.comment("book 5 steps 11-12: magenta 11x7 frame on the front uprights' pins, 2 red pins")
    asm.put("39794", MAGENTA, (120, -120, 0))
    for z in (-40, 40):
        asm.put("32054", RED, (200, -120, z), RY180)  # pin in the front edge, bush out to +x
    m.step()

    x, y, z = sw
    m.comment("book 5 step 13: 2 brown 5L axles with stop, down through each side's arch-2 stack"
              " (63869/32009/63869, side local y -20, z 180) into the frame's front corner hole")
    for zs in (1, -1):
        # stop on top of the stack (W y - 90); the axle ends flush with the frame's underside
        asm.put("15462", RBROWN, (x + 180, y + 20, (z + 20) * zs), RZ270)
    m.step()
    m.comment("book 5 step 14 (turned over): 2 bushes on the rear's lower axle pins, whose axle"
              " ends come through the frame's rear rail (W x -100) into its opening")
    for zs in (1, -1):
        # the rear's axle pin at rear (100, 40, z): its axle tip is 1.5 studs further forward, so
        # the bush sits on its last stud (rear x + 20), against the rail's inner face (W x -90)
        rx, ry, _ = P["rear"][1]
        asm.put("3713", LBG, (rx + 120, ry + 40, 80 * zs), RY90)
    m.step()

    # Steps 15-18, the skid: two 7x5 frames joined across their long edges by a cross block, a pin
    # up in each outer corner, hung under the azure frame (it keeps the cables off the floor).
    # The 7x11 skid's 10-stud hole span matches the frame's front and rear rails (W x +-100), so
    # its corner pins go into the rails at z +-60; centred in z, as in step 18's picture.
    m.comment("book 5 step 15: 7x5 frame (7 along z), cross block with 4 pins in its long edge")
    asm.put("64179", BLACK, (-60, 20, 0))
    asm.put("48989", LBG, (0, 20, 0), XBLOCK)
    m.step()
    m.comment("book 5 step 16: second 7x5 frame on the cross block's other two pins")
    asm.put("64179", BLACK, (60, 20, 0))
    m.step()
    m.comment("book 5 step 17: 4 friction pins up in the skid's outer corner holes")
    for px in (-100, 100):
        for pz in (-60, 60):
            asm.put("61332", BLACK, (px, 10, pz), PIN_UP)
    m.step()
    m.comment("book 5 step 18 (turned over): skid onto the frame's underside; no new parts")
    m.step()
    return asm


def main():
    m = Model("adb", requirements=REQS)
    m.comment("LEGO Education SPIKE Prime Advanced Driving Base (books 1-5), APP frame")
    build(m)
    print("wrote", m.write(os.path.join(HERE, "adb.mpd")))


if __name__ == "__main__":
    main()
