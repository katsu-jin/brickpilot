"""ADB book 1 of 5: the FRONT PART (38 steps), transcribed from LEGO Education's
advanced-driving-base-bi-pdf-book1of5.pdf, one LDraw STEP per PDF step.

LOCAL frame (LDU in the comments, studs in Model.place): the Medium Azure 15x11 open frame 39790
sits at the origin with identity rotation: lying flat, holes vertical, long side (15) along z,
short side (11) along x, top face at y = -10, bottom face at y = +10.
  +x = the robot's FRONT (the 9L beam, the colour sensors, the castors and the 15L beam are on
       this side; book 5 puts the hub and the rear part on the -x side).
  +z = the robot's LEFT (book 2, left drive side, joins the z = +150 short side),
  -z = the robot's RIGHT (book 3, right drive side, joins the z = -150 short side).
  y  = LDraw down, so the attachment gear on the motor (y = -100) is the top of the part.

Steps that only attach an already-built sub-assembly (10, 14, 19, 22, 26, 29, 33, 35, 38) and the
view-turn page (36) add no parts: their parts are placed, at their final positions, in the step that
adds them, so each step's part count matches the PDF.

Motor: 54696p01 (Medium Angular Motor): the picture's body is 3 studs wide with a 3-stud output
disc, as in the LDraw medium motor (the large 54675 is 5 wide).
Not modelled: the three cables (motor + 2 colour sensors).
Every part is identified; the uncertain readings are listed in the transcription report (which two
of the motor hub's four holes take the gear pins; the cable clips' and sensors' roll about their
own axis).
"""
from common import (
    AZURE,
    BLACK,
    BLUE,
    GREEN,
    IDENTITY,
    LBG,
    MAGENTA,
    RED,
    RX90,
    RY90,
    RY180,
    RZ90,
    RZ270,
    WHITE,
    YELLOW,
    ldu,
)

# Part orientations (row-major LDraw matrices), named by where each local axis goes.
# 48989 / 32184 cross block: x->y (end holes vertical), y->z (length), z->x (pins)
XBLOCK = (0, 0, 1, 1, 0, 0, 0, 1, 0)
# 14720 H-beam upright: x->z (crossbars), y->x (crossbar holes), z->y (length)
HBEAM = (0, 1, 0, 0, 0, 1, 1, 0, 0)
SENSOR_R = (0, -1, 0, 0, 0, -1, 1, 0, 0)  # 37308 colour sensor: lens down (z->-y), x->+z
SENSOR_L = (0, 1, 0, 0, 0, -1, -1, 0, 0)  # 37308 mirrored: x->-z
LBEAM = (0, 0, 1, -1, 0, 0, 0, -1, 0)  # 32526 3x5 L: holes along z, long arm +x, short arm UP
UPRIGHT = (0, 1, 0, 1, 0, 0, 0, 0, -1)  # 39793 standing: corner holes vertical, faces +-x
PIN_UP = RZ90                              # 61332 / 6558 along y
AXLEPIN_UP = RZ270                         # 43093 / 11214: axle end up (-y), pin end down
AXLEPIN_IN = RY180                         # 43093: pin end toward +x, axle end toward -x
CLIP_X = RY90                              # 49283 cable clip: ring axis along x, clip up

# Parts whose bounding box is much bigger than the part: the H-beam (its shape is not modelled in
# check.py) and the castor (its ball socket bulges 1.7 studs to each side). Their box overlaps are
# only warnings in check.py ("check in Studio"). Open frames need no marker (check.py tests them
# as their rails). The 3x5 L-beam is tested as its two arms, but its short arm still sits inside
# the drive motor 54675's BOX; sampling the motor's faces found no surface inside the arm (7 Dec),
# so it stays LOOSE until check.py models the motor's shape too.
LOOSE = ("14720", "39370", "32526")
# Two System parts cannot sit on check.py's y grid at their true height; both are moved 2 LDU:
BRICK_TOP = -76  # true -74: the brick's bottom rests on the 15L beam/spacer/castor at y = -50
BALL_Y = 24      # true 26 = castor + 46 (LDraw's 39370c01); ball bottom truly at y = +50


def build(m):
    def put(part, colour, x, y, z, r=IDENTITY):
        # LOOSE parts get '0 !SS ANGLED': check.py treats their box as loose (as side.py does)
        m.place(part, colour, ldu(x, y, z), r, angled=part in LOOSE)

    def step(text):
        m.comment(text)

    # ---- front 9L beam with two 1x3 cross blocks (it ends up outside the frame's +x long side)
    step("step 1: black 9L beam (holes along x) + 2 friction pins in holes 4, 6, out to +x")
    put("40490", BLACK, 140, 0, 0, RZ90)
    put("61332", BLACK, 150, 0, 20)
    put("61332", BLACK, 150, 0, -20)
    m.step()
    step("step 2: 2 grey cross blocks 1x3 with 4 pins on the beam (beam holes 1+3 and 7+9)")
    put("48989", LBG, 120, 0, 60, XBLOCK)
    put("48989", LBG, 120, 0, -60, XBLOCK)
    m.step()
    step("step 3: 2 friction pins up in the cross blocks' outer end holes")
    put("61332", BLACK, 120, -10, 80, PIN_UP)
    put("61332", BLACK, 120, -10, -80, PIN_UP)
    m.step()

    # ---- the frame
    step("step 4: azure 15x11 frame (origin); cross block pins in its +x side holes z=+-40, +-80")
    put("39790", AZURE, 0, 0, 0)
    m.step()
    step("step 5: 5 friction pins: 2 out of each short side (x=40, 80), 1 inward at +x side z=0")
    for x in (40, 80):
        put("61332", BLACK, x, 0, 150, RY90)
        put("61332", BLACK, x, 0, -150, RY90)
    put("61332", BLACK, 90, 0, 0)
    m.step()
    step("step 6: 2x (white cross block 1x3 axle/pin/axle + blue axle pin in one end)")
    for z, zp in ((120, 100), (-120, -100)):
        put("32184", WHITE, 100, -20, z, XBLOCK)
        put("43093", BLUE, 100, -10, zp, AXLEPIN_UP)
    m.step()
    step("step 7: white blocks on the +x side's corners (pins in holes z=+-100); 6 pins up")
    for x, z in ((-100, 140), (-100, 100), (60, 140), (-100, -140), (-100, -100), (60, -140)):
        put("61332", BLACK, x, -10, z, PIN_UP)
    m.step()

    # ---- the attachment motor
    step("step 8: medium angular motor (output up, body to -z) + 2 blue axle pins in its -x face")
    put("54696p01", AZURE, 120, -40, 60, RY180)
    put("43093", BLUE, 90, -20, 80, AXLEPIN_IN)
    put("43093", BLUE, 90, -20, -80, AXLEPIN_IN)
    m.step()
    step("step 9: blue and green cable clips on the axle pins")
    put("49283", BLUE, 80, -20, 80, CLIP_X)
    put("49283", GREEN, 80, -20, -80, CLIP_X)
    m.step()
    step("step 10: motor onto the frame (bottom holes on the step 3 pins); no new parts")
    m.step()
    step("step 11: magenta 3x3 connector block + 4 friction pins in its corner holes")
    put("39793", MAGENTA, 120, -80, 0)
    for x in (90, 150):
        for z in (20, -20):
            put("61332", BLACK, x, -80, z)
    m.step()
    step("step 12: grey H-beam on the -x pins + blue axle pin in its top middle hole")
    put("14720", LBG, 80, -40, 0, HBEAM)
    put("43093", BLUE, 70, -80, 0, AXLEPIN_IN)
    m.step()
    step("step 13: red cable clip on the axle pin")
    put("49283", RED, 60, -80, 0, CLIP_X)
    m.step()
    step("step 14: block onto the motor top (H-beam bottom on the step 5 pin); no new parts")
    m.step()
    step("step 15: (view turned) 2nd H-beam on the +x pins; its bottom takes the step 1 pins")
    put("14720", LBG, 160, -40, 0, HBEAM)
    m.step()

    # ---- the two colour sensor + castor sub-assemblies (steps 16-22 right, 23-29 left)
    first = 16
    for zs in (-1, 1):
        side = "right" if zs < 0 else "left"
        n = first if zs < 0 else first + 7
        step("step %d: colour sensor (lens down) + 2 blue 3L pins up (%s)" % (n, side))
        put("37308", WHITE, 180, -20, 80 * zs, SENSOR_R if zs < 0 else SENSOR_L)
        put("6558", BLUE, 180, -40, 60 * zs, PIN_UP)
        put("6558", BLUE, 180, -40, 100 * zs, PIN_UP)
        m.step()
        step("step %d: grey cross block 1x3 with 4 pins on the sensor's side" % (n + 1))
        put("48989", LBG, 180, -20, 120 * zs, RZ270)
        m.step()
        step("step %d: ball castor (azure H-beam with socket) + white ball" % (n + 2))
        put("39370", AZURE, 160, -20, 140 * zs, RY90)
        put("52629", WHITE, 160, BALL_Y, 140 * zs)
        m.step()
        step("step %d: castor onto the cross block's pins; no new parts" % (n + 3))
        m.step()
        step("step %d: 2 friction pins in the castor's rear column, top + bottom" % (n + 4))
        put("61332", BLACK, 120, -40, 150 * zs, RY90)
        put("61332", BLACK, 120, 0, 150 * zs, RY90)
        m.step()
        step("step %d: azure 3x5 L-beam on those pins (corner down, short arm up)" % (n + 5))
        put("32526", AZURE, 40, 0, 160 * zs, LBEAM)
        m.step()
        step("step %d: onto the frame (L holes x=40, 80 on step 5 pins); no new parts" % (n + 6))
        m.step()

    # ---- the front 15L beam, corner bricks, uprights and the attachment gear
    step("step 30: black 15L beam on the 4 blue pins (they stay 1 stud proud of it)")
    put("32278", BLACK, 180, -40, 0)
    m.step()
    step("step 31: 2 yellow 2x4 axle-hole bricks, each with 2 red axle pins (holes 1, 3)")
    for zs in (-1, 1):
        put("39789", YELLOW, 160, BRICK_TOP, 140 * zs)
        put("11214", RED, 140, -40, 140 * zs, AXLEPIN_UP)
        put("11214", RED, 180, -40, 140 * zs, AXLEPIN_UP)
    m.step()
    step("step 32: black 1L round beam as a spacer on the inner red pin of each brick")
    for zs in (-1, 1):
        put("18654", BLACK, 140, -40, 140 * zs)
    m.step()
    step("step 33: bricks onto the front corners (pins into castor tops); no new parts")
    m.step()
    step("step 34: 2 magenta 3x3 connector blocks standing, each with 2 friction pins up")
    for zs in (-1, 1):
        put("39793", MAGENTA, 180, -80, 80 * zs, UPRIGHT)
        put("61332", BLACK, 180, -110, 60 * zs, PIN_UP)
        put("61332", BLACK, 180, -110, 100 * zs, PIN_UP)
    m.step()
    step("step 35: uprights onto the blue pins' tops; no new parts")
    m.step()
    step("step 36: view turned back; no new parts")
    m.step()
    step("step 37: grey 28-tooth gear + 2 friction pins in two neighbouring pin holes")
    put("46372", LBG, 120, -100, 60, RX90)
    put("61332", BLACK, 140, -90, 60, PIN_UP)
    put("61332", BLACK, 120, -90, 80, PIN_UP)
    m.step()
    step("step 38: gear onto the motor's output disc (axle hole over the output); no new parts")
    m.step()
