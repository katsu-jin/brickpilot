"""ADB book 4 ("rear part", 31 steps): the rear motor module, transcribed step by step.

Source: LEGO Education SPIKE Prime "Advanced Driving Base" building instructions, book 4 of 5
(advanced-driving-base-bi-pdf-book4of5.pdf). One m.step() per PDF step; steps 9, 12, 15, 19, 21,
24, 26, 29 and 31 only join sub-assemblies, so their LDraw step adds no new part.

LOCAL frame (LDU, LDraw axes: y down): the Medium Angular Motor (54696p01) sits at the origin with
identity rotation. Its output hub is on top (y -50..-30) at the "front" end (hub centre x 0, z 0);
the body spans x -30..30, y -30..30, z -30..150 (the azure back, with the cable, at +z).
  * Under the motor, two black 9L beams (x = +-20, y = 40, holes along x) hold it by two pins.
  * Up the sides: grey H-beams (x = +-40) at z 40..80; on +x two black 9L beams (x = 60, y = +-20)
    on grey long pins; on -x two white 1x3 blocks per end on yellow 3L axles, joined by two azure
    13L beams (x = -60, y = +-20) that run z -60..180.
  * On top: the grey 28T gear on the hub (y -70..-50) and the magenta 11x7 frame (y -90..-70,
    centred x 0, z 60), held by two yellow round pin joiners on -x and two azure 7L beams on +x
    that hang down to y 40 (x = 80).
Motor type: medium angular motor (54696p01), not the large one: the PDF motor is 3 studs wide
(the same width as the pair of 9L beams under it) and 9 studs long (the same length as the
beams), and its bottom pin holes at z -20 and 140 match the two pins of steps 3-5. The large
angular motor is 5 studs wide.
Cables are not modelled; book 4 has no cable clip (the azure 2L liftarm of steps 14-15 guides
the cable).
Every part was identified; uncertain readings are listed in the agent report, not here.
"""

from common import (BLACK, BLUE, RED, YELLOW, WHITE, MAGENTA, LBG, AZURE,  # noqa: F401
                    IDENTITY, RX90, RY270, RZ90, ldu)

# Rotations (row-major LDraw). Beams: holes along local y, length along local z.
BEAM_HX = RZ90                       # lying beam, holes along x, length along z
BEAM_UP = (0, 1, 0, 0, 0, 1, 1, 0, 0)  # standing beam, holes along x, length along y
XBLK = (0, 0, 1, 1, 0, 0, 0, 1, 0)   # 48989 / 32184: end holes vertical, length along z, pins/centre hole along x
H_SIDE = (0, 1, 0, 0, 0, 1, 1, 0, 0)  # 14720: long axis vertical, end-bar holes along x, bars along z
UP = RZ90                            # pins, axles, joiners (local x) standing vertical
G_PLUS_Z = (0, 0, 1, 1, 0, 0, 0, 1, 0)    # 63869: axle hole vertical, pin-hole row 20 LDU toward +z
G_MINUS_Z = (0, 0, -1, 1, 0, 0, 0, -1, 0)  # 63869: same, row toward -z


def build(m, with_motor=True):
    """with_motor=False leaves the medium motor out (MULE moves it to claw A)."""
    def P(part, col, x, y, z, r=IDENTITY):
        m.place(part, col, ldu(x, y, z), r)

    m.comment("step 1: 9L beam + two 1x3 cross blocks with 4 pins (pins in beam holes 1,3 and 7,9)")
    P("40490", BLACK, -20, 40, 60, BEAM_HX)
    P("48989", LBG, 0, 40, 0, XBLK)
    P("48989", LBG, 0, 40, 120, XBLK)
    m.step()
    m.comment("step 2: second 9L beam on the other pins of the cross blocks")
    P("40490", BLACK, 20, 40, 60, BEAM_HX)
    m.step()
    m.comment("step 3: 2 pins up, in the outer end holes of the cross blocks")
    if with_motor:  # they only hold the motor
        P("61332", BLACK, 0, 30, -20, UP)
        P("61332", BLACK, 0, 30, 140, UP)
    m.step()
    m.comment("step 4: 4 pins in the outer faces of both 9L beams, holes 4 and 6")
    for x in (-30, 30):
        for z in (40, 80):
            P("61332", BLACK, x, 40, z)
    m.step()
    m.comment("step 5: medium angular motor on the two upright pins (origin of this frame)")
    if with_motor:
        P("54696p01", AZURE, 0, 0, 0)
    else:
        # MULE ("do a"): the motor moves to claw A. Four black 9L beams fill its sides, holes along
        # x, so the pins of steps 6 and 11-12 (motor side holes, y +-20, z -20 and 140) still land
        # in holes 1 and 9. The block, H-beams and bottom beams tie the two sides together.
        for x in (-20, 20):
            for y in (-20, 20):
                P("40490", BLACK, x, y, 60, BEAM_HX)
    m.step()
    m.comment("step 6: 4 pins in the motor's -x side, front and back end holes")
    for y in (-20, 20):
        for z in (-20, 140):
            P("61332", BLACK, -30, y, z)
    m.step()
    m.comment("step 7: magenta 3x3 connector block with 4 pins in its side holes")
    P("39793", MAGENTA, 0, -40, 60)
    for x in (-30, 30):
        for z in (40, 80):
            P("61332", BLACK, x, -40, z)
    m.step()
    m.comment("step 8: grey 5x3 H-beam on the block's -x pins")
    P("14720", LBG, -40, 0, 60, H_SIDE)
    m.step()
    m.comment("step 9: block on top of the motor behind the hub; H-beam's lower bar on the beam pins")
    m.step()
    m.comment("step 10 (turned around): second H-beam on the +x side")
    P("14720", LBG, 40, 0, 60, H_SIDE)
    m.step()
    m.comment("step 11: 4 blue axle pins into 4 grey long pins with stop bush")
    for y in (-20, 20):
        for z in (-20, 140):
            P("43093", BLUE, 30, y, z)
            P("32054", LBG, 60, y, z)
    m.step()
    m.comment("step 12: the 4 pin pairs into the motor's +x side, front and back end holes")
    m.step()
    m.comment("step 13: two 9L beams on the grey long pins")
    P("40490", BLACK, 60, -20, 60, BEAM_HX)
    P("40490", BLACK, 60, 20, 60, BEAM_HX)
    m.step()
    m.comment("step 14: blue axle pin into an azure 2L liftarm")
    P("43093", BLUE, 70, -20, 80)
    P("60483", AZURE, 80, -20, 80, BEAM_UP)  # axle hole on the pin, pin hole hangs down
    m.step()
    m.comment("step 15: liftarm on the upper 9L beam, hole 6 (cable guide), hanging down")
    m.step()
    m.comment("step 16: two white 1x3 axle/pin/axle blocks, each with two yellow 3L axles")
    for zc in (-20, 140):
        P("32184", WHITE, -40, 20, zc, XBLK)
        for dz in (-20, 20):
            P("4519", YELLOW, -40, 0, zc + dz, UP)
    m.step()
    m.comment("step 17: grey 3x2 axle/triple-pin blocks on the outer axles, azure 2L on the inner axles")
    P("63869", LBG, -40, 0, -40, G_MINUS_Z)
    P("60483", AZURE, -40, 0, 0, RY270)
    P("63869", LBG, -40, 0, 160, G_PLUS_Z)
    P("60483", AZURE, -40, 0, 120, RY270)
    m.step()
    m.comment("step 18: second white 1x3 block on top of each axle pair")
    P("32184", WHITE, -40, -20, -20, XBLK)
    P("32184", WHITE, -40, -20, 140, XBLK)
    m.step()
    m.comment("step 19: both stacks onto the motor's -x pins of step 6")
    m.step()
    m.comment("step 20: azure 13L beam with 2 blue 3L pins in holes 4 and 10")
    P("41239", AZURE, -60, 20, 60)
    P("6558", BLUE, -60, 0, 0, UP)
    P("6558", BLUE, -60, 0, 120, UP)
    m.step()
    m.comment("step 21: 13L beam under the stacks, pins up through the azure liftarms")
    m.step()
    m.comment("step 22: second azure 13L beam on top of the pins")
    P("41239", AZURE, -60, -20, 60)
    m.step()
    m.comment("step 23: 2 yellow round pin joiners, a pin in each end")
    for z in (-40, 160):
        P("62462", YELLOW, -60, -50, z, UP)
        P("61332", BLACK, -60, -30, z, UP)
        P("61332", BLACK, -60, -70, z, UP)
    m.step()
    m.comment("step 24: joiners upright in holes 2 and 12 of the upper 13L beam")
    m.step()
    m.comment("step 25: grey 28T gear with 2 pins in opposite holes")
    if with_motor:  # the gear rides on the motor hub; without the motor it has no axle
        P("46372", LBG, 0, -60, 0, RX90)
        P("61332", BLACK, -20, -50, 0, UP)
        P("61332", BLACK, 20, -50, 0, UP)
    m.step()
    m.comment("step 26: gear pinned onto the motor hub")
    m.step()
    m.comment("step 27: magenta 11x7 open frame, 2 red long pins with stop bush in the -x side, holes 2 and 4")
    P("39794", MAGENTA, 0, -80, 60)
    P("32054", RED, -80, -80, 20)
    P("32054", RED, -80, -80, 100)
    m.step()
    m.comment("step 28: 2 black axle pins (2L axle out) in the +x side, holes 1 and 5")
    P("18651", BLACK, 80, -80, -20)
    P("18651", BLACK, 80, -80, 140)
    m.step()
    m.comment("step 29: frame on top: -x corner holes on the yellow joiners' pins")
    m.step()
    m.comment("step 30: two azure 7L beams, an axle pin in the end hole of each")
    for z in (-20, 140):
        P("32524", AZURE, 80, -20, z, BEAM_UP)
        P("18651", BLACK, 100, 40, z)
    m.step()
    m.comment("step 31 (turned around): 7L beams hang from the frame's axle pins, holes 4 and 6 on the grey pins")
    m.step()
