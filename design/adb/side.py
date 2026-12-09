"""ADB books 2 and 3: the two drive sides (motor + wheel + arches), transcribed from LEGO's PDFs.

Source: LEGO Education SPIKE Prime "Advanced Driving Base" building instructions,
  book 2 of 5 = "Right Side" (advanced-driving-base-bi-pdf-book2of5.pdf, 24 steps): "right"
  book 3 of 5 = "Left Side" (advanced-driving-base-bi-pdf-book3of5.pdf, 24 steps): "left"
https://education.lego.com/en-us/product-resources/spike-prime/downloads/building-instructions/
One m.step() per PDF step, an m.comment("step N: ...") per step.

Book 3 is the mirror image of book 2, page for page (same parts, same steps), except that its cable
clip (step 23) is yellow where book 2's is magenta. It is built here as
the mirror of book 2 across the plane x = 0 of the LOCAL frame, with real rotations: every mirrored
part gets S*R*T, where S = diag(-1, 1, 1) and T is a mirror plane of the part itself (see _SYM),
so no part has a negative-determinant matrix.

LOCAL frame (LDU, LDraw axes: x right, y DOWN, z toward the viewer):
  * Drive motor 54675 (Large Angular Motor) at the origin, identity rotation. Its output hub is on
    its top face (y = -50), its axle line is x = 0, z = 0 (vertical). The body runs along +z:
    front end face (hub end) at z = -30, back end face (cable end) at z = +150, side faces at
    x = +-50, top face y = -40, bottom face y = +30.
  * Wheel 49295p01 lies flat on the hub: centre (0, -60, 0), axle line x = 0, z = 0, along y.
    Its own axle is the black 4L axle 3705 at (0, -70, 0) from y = -110 to y = -30.
    WHEEL SUBMODEL = the wheel line plus everything that turns with it: the 2 black hub pins,
    the 2 blue 3L pins, the magenta 3x3 block 39793 and the 4L axle. Each of these 7 lines is
    preceded by the LDraw comment "0 // [wheel]" so they can be cut out into a submodel that
    spins about WHEEL_AXIS through WHEEL_CENTRE. (The motor's hub turns too, but it is part of
    the 54675 shortcut and cannot be split off.)
  * The 7x5 frame 64179 lies flat in front of the motor (z = -30 ... -130).
  * Arch 1 (steps 7-14): two 32009 double-bent beams in the planes x = -20 and x = +20, legs down
    at z = -140 on a 5L axle along x, long arms over the wheel at y = -100 meeting the wheel axle.
  * Arch 2 (steps 16-22): one 32009 in the plane x = 0, from the wheel axle back over the motor and
    down behind its back face (z = 180), with an H-beam 14720 on the motor's back-face pins.
For the left side (book 3) every x above changes sign.

Unidentified / uncertain parts: see the report. The 3x1 pin cross block of step 9 is drawn as
48989 (the set also has the look-alike 65489).
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from common import (  # noqa: E402
    AZURE,
    BLACK,
    BLUE,
    IDENTITY,
    LBG,
    MAGENTA,
    RED,
    RX270,
    RY90,
    RY270,
    RZ90,
    RZ270,
    YELLOW,
    ldu,
    matmul,
)

# 32009 beam in a vertical plane: its short arm points down (+y), its long arm toward +z or -z.
ARCH_FWD = (0, 1, 0, 1, 0, 0, 0, 0, -1)  # long arm runs toward +z from its corner (arch 1)
ARCH_BACK = RZ90                          # long arm runs toward -z from its corner (arch 2)
# local x -> y, local y -> z, local z -> x (48989, 14720, 63869 below)
CYCLIC = (0, 0, 1, 1, 0, 0, 0, 1, 0)
# cable clip 49283: its axle hole (local z) along +y, its cable holder (local -y) toward +x
CLIP = (0, -1, 0, 0, 0, 1, -1, 0, 0)

S = (-1, 0, 0, 0, 1, 0, 0, 0, 1)
MX, MY, MZ = S, (1, 0, 0, 0, -1, 0, 0, 0, 1), (1, 0, 0, 0, 1, 0, 0, 0, -1)
# A mirror plane of each part in its own frame (the part looks the same after it).
_SYM = {
    "54675": MX, "61332": MX, "64179": MX, "32054": MZ, "6558": MZ, "43093": MZ, "11214": MZ,
    "49295p01": MX, "39793": MX, "32009": MY, "6536": MX, "32073": MX, "4519": MX, "3705": MX,
    "48989": MX, "63869": MZ, "14720": MY, "32523": MX, "49283": MX,
}

# Parts whose bounding box is much bigger than the part (45-degree bends, a round wheel, an H):
# their box overlaps are only warnings in check.py ("check in Studio"), not errors.
LOOSE = ("32009", "49295p01", "14720")

# The wheel turns about this line (LOCAL frame, LDU; the same for both sides).
WHEEL_CENTRE = (0, -60, 0)
WHEEL_AXIS = (0, 1, 0)


def build(m, side):
    if side not in ("left", "right"):
        raise ValueError("side must be 'left' or 'right'")
    left = side == "left"

    def put(part, colour, pos, rot=IDENTITY, wheel=False):
        """pos in LDU (book 2 = right side frame); mirrored across x = 0 for the left side."""
        if wheel:
            m.comment("[wheel]")
        if left:
            pos = (-pos[0], pos[1], pos[2])
            rot = matmul(matmul(S, rot), _SYM[part])
        # LOOSE parts get '0 !SS ANGLED' so check.py treats their bounding box as loose
        m.place(part, colour, ldu(*pos), rot, angled=part in LOOSE)

    m.comment("ADB %s side (book %d)" % (side, 3 if left else 2))

    m.comment("step 1: large angular motor; 5 black pins: 2 in its front face, 3 in side x = +50")
    put("54675", AZURE, (0, 0, 0))
    put("61332", BLACK, (-40, 0, -30), RY90)  # front face, along z
    put("61332", BLACK, (40, 0, -30), RY90)
    put("61332", BLACK, (50, 20, -20))        # side face x = +50, lower row, along x
    put("61332", BLACK, (50, 20, 100))
    put("61332", BLACK, (50, 20, 140))
    m.step()

    m.comment("step 2: 7x5 frame flat on the two front pins")
    put("64179", BLACK, (0, 0, -80), RY90)  # 7 along x, 5 along z; holes vertical
    m.step()

    m.comment("step 3: 2 black pins up in the hub, grey 3L stop-bush pin up in the frame, "
              "2 blue 3L pins out of the frame's far side")
    put("61332", BLACK, (0, -50, -20), RZ90, wheel=True)  # hub pin -z (marked hole)
    put("61332", BLACK, (0, -50, 20), RZ90, wheel=True)   # hub pin +z
    put("32054", LBG, (60, -20, -120), RZ90)  # bush up, pin flush with the frame's underside
    put("6558", BLUE, (-40, 0, -140), RY90)   # 1L in the frame, 2L out toward -z
    put("6558", BLUE, (0, 0, -140), RY90)
    m.step()

    m.comment("step 4: wheel 49295p01 flat on the hub pins")
    # WHEEL: centre (0,-60,0), axle line x=0,z=0 along y (the motor's output axis)
    put("49295p01", BLACK, (0, -60, 0), RX270, wheel=True)
    m.step()

    m.comment("step 5: 2 blue 3L pins down through the wheel into the hub, 1L sticking up")
    put("6558", BLUE, (-20, -60, 0), RZ90, wheel=True)
    put("6558", BLUE, (20, -60, 0), RZ90, wheel=True)
    m.step()

    m.comment("step 6: magenta 3x3 connector block on the two blue pins")
    put("39793", MAGENTA, (0, -80, 0), RY90, wheel=True)
    m.step()

    m.comment("step 7: arch 1 sub-assembly: 5L axle through a cross block")
    put("32073", LBG, (0, -20, -140))
    put("6536", BLACK, (-40, -20, -140))  # pin hole below, along z
    m.step()

    m.comment("step 8: double-bent beam on the axle, second cross block")
    put("32009", BLACK, (-20, -100, -140), ARCH_FWD)
    put("6536", BLACK, (0, -20, -140))
    m.step()

    m.comment("step 9: grey cross block with 4 pins on the beam, yellow 3L axle in the arm's end")
    put("48989", LBG, (0, -100, -20), CYCLIC)
    # The PDF shows this axle sticking 2L out of the beam toward -x until step 22 pushes it
    # through the arch-2 beam into the other arch-1 beam; it is placed at its final spot here.
    put("4519", YELLOW, (0, -100, 20))
    m.step()

    m.comment("step 10: second double-bent beam")
    put("32009", BLACK, (20, -100, -140), ARCH_FWD)
    m.step()

    m.comment("step 11: third cross block on the axle")
    put("6536", BLACK, (40, -20, -140))
    m.step()

    m.comment("step 12: grey 3L stop-bush pin in its pin hole, bush toward -z")
    put("32054", LBG, (40, 0, -140), RY270)
    m.step()

    m.comment("step 13: arch 1 onto the blue pins; push the stop-bush pin into the frame")
    m.step()

    m.comment("step 14: black 4L axle down through the arch into the wheel (the wheel's axle)")
    put("3705", BLACK, (0, -70, 0), RZ90, wheel=True)  # wheel axle line x=0,z=0, y -110..-30
    m.step()

    m.comment("step 15: (turn around) 2 black pins in the motor's back face")
    put("61332", BLACK, (40, 0, 150), RY90)
    put("61332", BLACK, (-40, 0, 150), RY90)
    m.step()

    m.comment("step 16: arch 2 sub-assembly: 2 blue 3L pins in a 3x2 cross block")
    put("63869", LBG, (-20, -40, 160), CYCLIC)  # holes along x at y -60,-40,-20; bush at z 160
    put("6558", BLUE, (0, -60, 180))  # 1L in this block, then beam, then the next block
    put("6558", BLUE, (0, -40, 180))
    m.step()

    m.comment("step 17: double-bent beam on the pins")
    put("32009", BLACK, (0, -100, 180), ARCH_BACK)
    m.step()

    m.comment("step 18: second 3x2 cross block")
    put("63869", LBG, (20, -40, 160), CYCLIC)
    m.step()

    m.comment("step 19: 2 red axle pins, axle end up in the cross blocks' bushes")
    put("11214", RED, (-20, -20, 160), RZ270)
    put("11214", RED, (20, -20, 160), RZ270)
    m.step()

    m.comment("step 20: 5x3 H-beam on the red pins")
    put("14720", LBG, (0, -20, 160), CYCLIC)
    m.step()

    m.comment("step 21: yellow 3L beam on the red pins' ends")
    put("32523", YELLOW, (0, 0, 160), RY90)
    m.step()

    m.comment("step 22: arch 2 onto the motor's back-face pins; push the yellow axle through")
    m.step()

    # book 2 has a magenta clip, book 3 a yellow one (the only non-mirror difference)
    m.comment("step 23: %s cable clip on a blue axle pin" % ("yellow" if left else "magenta"))
    put("43093", BLUE, (-40, 30, 0), RZ270)  # pin up into the motor's bottom face
    put("49283", YELLOW if left else MAGENTA, (-40, 40, 0), CLIP)  # holder toward +x
    m.step()

    m.comment("step 24: (turn over) clip into the motor's bottom face")
    m.step()
    return m
