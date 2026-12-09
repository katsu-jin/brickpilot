"""LEGO Education SPIKE Prime "Lift Arm" tool for the Advanced Driving Base, transcribed part by
part from LEGO's official building-instruction PDF (24 pages: page 1 the finished tool, page 2 the
set box, pages 3-24 = steps 1-22; step 22 mounts the tool on the ADB).
https://education.lego.com/en-us/product-resources/spike-prime/downloads/building-instructions/

build(m) adds the tool to an ldr.Model with one m.step() and one m.comment() per PDF step 1-22.
The parts that turn with the arm go in the submodel "lift-arm" (built by build(), placed at step
16, when the PDF attaches the arm sub-build to the base). Its own STEP lines follow PDF steps
9-15 and 18-21; the main model's steps 9-15 and 18-21 are comment-only steps that name them.

LOCAL frame (LDU below; Model.place takes studs): the black 7x5 open frame 64179 at the origin,
identity rotation: it lies flat (holes vertical), long axis along z (z = -70..70), x = -50..50,
y = -10..10. LDraw axes: x right, y DOWN, z toward the viewer.
  -z end ("block end"): magenta 3x3 connector block 39793, centred (0, 0, -20).
  +z end ("joiner end"): two yellow round pin joiners 62462 at x = +-20, z = 30.
  Four blue 3L pins stick 1 stud out of both short ends (x = +-20, y = 0); the yellow T-beams
  60484 ride them: T1 at z = +80 (step 8), T2 at z = -80 (step 17), stems up.
  The arm swings on the +x side of the frame.

PIVOT AXLE: grey 9L axle 60485 on the line x = 0, y = -40 (2 studs above the frame's centre
plane), along z from -90 to +90, in the top stem holes of T1 and T2 (round holes: it turns).
The "lift-arm" submodel's origin is ON this line at (0, -40, 0); its parts are listed relative
to that point. Along the axle (z): T2 | 20T | 20T | bent beam | red cross block | bent beam |
bush | bush | T1 (each 1 stud, -90..90).

PDF POSE (the pose the build steps show, the submodel's rest pose): the two 4x4 bent beams
32348 leave the axle horizontally along +x (holes at x = 20, 40, bend 60), then bend 53.13 deg
down; the 9L beam 40490 continues that line down to (156, +88) world; two more bent beams turn
the tip horizontal again along +x and carry the 1x7 gear rack 87761 on a yellow 3L axle.
Arm tip (outer end of the rack) at world (326, 88, 0) LDU = (326, 128, 0) from the pivot.

GEAR TRAIN: input = black 36T double bevel 32498 under the frame on a vertical black 4L axle
(x = 0, z = -20, y from -30 to +50; 36T centred y = +20), through the connector block's centre
hole. On the same axle above the block: tan 12T single bevel 6589 (teeth up) and a yellow 1/2
bush on top. The 12T drives, at right angles, the tan 20T double bevel 18575 at z = -40 on the
pivot axle (the second 20T at z = -60 sits beside it; it meshes with nothing). Ratio 12:20: the
arm turns 0.6 x the input axle (and 36T) angle, 1.67:1 reduction. Direction: input axle turning
counter-clockwise seen from above (+ about -y) drives the arm tip outward and UP (arm raises);
clockwise lowers it. The ADB motor gear that meshes with the 36T sets the overall ratio.

MOUNT (step 22): the tool is pushed straight down into the ADB's magenta 11x7 open frame
(39794, 9x5 opening) at the attachment-motor end. The tool's footprint (T2 face to T1 face =
9 studs along z, frame width 5 studs along x) fills that 9x5 opening; the 36T on the vertical
axle x = 0, z = -20 meshes with the attachment motor's gear below. No extra pins join the tool
to the ADB in the PDF: it is a press fit (see the report's uncertainties).
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "tools", "cad"))
from ldr import IDENTITY  # noqa: E402

BLACK, BLUE, RED, YELLOW, TAN, MAGENTA, LBG = 0, 1, 4, 14, 19, 26, 71

RX90 = (1, 0, 0, 0, 0, -1, 0, 1, 0)  # local z -> -y (up)
RX270 = (1, 0, 0, 0, 0, 1, 0, -1, 0)  # local z -> +y (down)
RY90 = (0, 0, 1, 0, 1, 0, -1, 0, 0)  # local x -> -z: pins/axles along z
RZ90 = (0, -1, 0, 1, 0, 0, 0, 0, 1)  # local x -> +y: axles vertical
RY180 = (-1, 0, 0, 0, 1, 0, 0, 0, -1)  # rack: length reversed, teeth stay up

# 4x4 bent beam 32348 (axle hole at its origin, first arm along local +z, bent arm toward local +x)
BENT_UP = (0, 0, 1, 1, 0, 0, 0, 1, 0)  # first arm along +x from the pivot, bent arm 53.13 deg down
BENT_TIP = (0.8, 0, 0.6, -0.6, 0, 0.8, 0, -1, 0)  # first arm along the 9L beam, bent arm along +x
BEAM9 = (-0.8, 0, 0.6, 0.6, 0, 0.8, 0, 1, 0)  # 9L beam along (0.6, 0.8): 53.13 deg below +x

PIVOT = (0, -40, 0)  # LDU, local frame: the lift-arm submodel origin


def S(x, y, z):
    """LDU -> studs."""
    return (x / 20, y / 20, z / 20)


def build(m):
    """Add the Lift Arm tool to Model m (local frame above). Returns the lift-arm submodel."""
    arm = m.submodel("lift-arm")

    m.comment("step 1: magenta 3x3 connector block + 2 black pins in its holes at one end")
    m.place("39793", MAGENTA, S(0, 0, -20), RY90)
    for x in (-20, 20):
        m.place("61332", BLACK, S(x, 0, 10), RY90)
    m.step()

    m.comment("step 2: 2 yellow round pin joiners on those pins")
    for x in (-20, 20):
        m.place("62462", YELLOW, S(x, 0, 30), RY90)
    m.step()

    m.comment("step 3: black 7x5 open frame around them (the local origin)")
    m.place("64179", BLACK, (0, 0, 0), IDENTITY)
    m.step()

    m.comment("step 4: 4 blue 3L pins through both short ends, 1 stud sticking out")
    for z in (-60, 60):
        for x in (-20, 20):
            m.place("6558", BLUE, S(x, 0, z), RY90)
    m.step()

    m.comment("step 5: black 4L axle with a yellow 1/2 bush on its top end (sub-build)")
    m.place("3705", BLACK, S(0, 10, -20), RZ90)
    m.place("32123b", YELLOW, S(0, -25, -20), RX90)
    m.step()

    m.comment("step 6: tan 12T bevel gear under the bush, teeth up")
    m.place("6589", TAN, S(0, -12, -20), RX90)
    m.step()

    m.comment("step 7: axle down through the block's centre hole; black 36T under the frame")
    m.place("32498", BLACK, S(0, 20, -20), RX90)
    m.step()

    m.comment("step 8: yellow T-beam T1 on the joiner-end pins, stem up")
    m.place("60484", YELLOW, S(0, -40, 80), RX270)
    m.step()

    # ---------------- arm sub-build, PDF steps 9-15 (lift-arm, origin on the pivot axle)
    def a(part, colour, ldu, rot, angled=False):
        arm.place(part, colour, S(*ldu), rot, angled)

    arm.comment("step 9: grey 9L axle (the pivot) through the red cross block's axle hole")
    a("60485", LBG, (0, 0, 0), RY90)
    a("42003", RED, (0, -20, 0), (0, 0, 1, 0, -1, 0, 1, 0, 0))
    arm.step()
    arm.comment("step 10: black 4x4 bent beam on the axle, -z of the red block, first arm +x")
    a("32348", BLACK, (0, 0, -20), BENT_UP, True)
    arm.step()
    arm.comment("step 11: 2 tan 20T double bevel gears on the axle, -z of the bent beam")
    a("18575", TAN, (0, 0, -40), IDENTITY)
    a("18575", TAN, (0, 0, -60), IDENTITY)
    arm.step()
    arm.comment("step 12: black towball pin in the red block's top hole (ball toward -x);"
                " 2 blue 3L pins in the bent beam's bend hole and the hole after it")
    a("66906", BLACK, (-10, -40, 0), IDENTITY)
    a("6558", BLUE, (60, 0, 0), RY90)
    a("6558", BLUE, (84, 32, 0), RY90, True)
    arm.step()
    arm.comment("step 13: black 9L beam on the pins (its holes 1 and 3), down along the bent arm")
    a("40490", BLACK, (108, 64, 0), BEAM9, True)
    arm.step()
    arm.comment("step 14: second 4x4 bent beam on the axle (+z of the red block) and the pins")
    a("32348", BLACK, (0, 0, 20), BENT_UP, True)
    arm.step()
    arm.comment("step 15: 2 grey bushes on the axle's +z end")
    a("3713", LBG, (0, 0, 40), IDENTITY)
    a("3713", LBG, (0, 0, 60), IDENTITY)
    arm.step()

    for n, text in (
        (9, "9L pivot axle + red cross block (lift-arm)"),
        (10, "first 4x4 bent beam (lift-arm)"),
        (11, "two 20T double bevel gears (lift-arm)"),
        (12, "towball pin + 2 blue 3L pins (lift-arm)"),
        (13, "9L beam (lift-arm)"),
        (14, "second 4x4 bent beam (lift-arm)"),
        (15, "2 grey bushes (lift-arm)"),
    ):
        m.comment("step %d: %s" % (n, text))
        m.step()

    m.comment("step 16: the arm onto the base, pivot axle in T1's top hole")
    m.place("lift-arm.ldr", 16, S(*PIVOT), IDENTITY)
    m.step()

    m.comment("step 17: yellow T-beam T2 on the block-end pins, top hole on the pivot axle")
    m.place("60484", YELLOW, S(0, -40, -80), RX270)
    m.step()

    # ---------------- arm tip, PDF steps 18-21 (lift-arm)
    arm.comment("step 18: 2 blue 3L pins through the 9L beam's holes 7 and 9, centred")
    a("6558", BLUE, (132, 96, 0), RY90, True)
    a("6558", BLUE, (156, 128, 0), RY90, True)
    arm.step()
    arm.comment("step 19: bent beam on the -z pin ends (tip arm along +x) + yellow 3L axle in its end")
    a("32348", BLACK, (120, 80, -20), BENT_TIP, True)
    a("4519", YELLOW, (216, 128, 0), RY90, True)
    arm.step()
    arm.comment("step 20: black 1x7 gear rack on the 3L axle, teeth up, pointing out along +x")
    a("87761", BLACK, (256, 128, 0), RY180, True)
    arm.step()
    arm.comment("step 21: bent beam on the +z pin ends and the 3L axle")
    a("32348", BLACK, (120, 80, 20), BENT_TIP, True)
    arm.step()

    for n, text in (
        (18, "2 blue 3L pins in the 9L beam (lift-arm)"),
        (19, "tip bent beam + yellow 3L axle (lift-arm)"),
        (20, "1x7 gear rack (lift-arm)"),
        (21, "second tip bent beam (lift-arm)"),
    ):
        m.comment("step %d: %s" % (n, text))
        m.step()

    m.comment("step 22: push the tool down into the ADB's magenta 11x7 frame (assembly, no parts)")
    m.step()
    return arm
