# mule.py — MULE hub program (Pybricks MicroPython).
# Spec: docs/03-HUB-MULE.md. Protocol (the contract): docs/02-PROTOCOL.md.
import pybricks
from pybricks.hubs import PrimeHub
from pybricks.iodevices import PUPDevice
from pybricks.parameters import Axis, Button, Color, Direction, Port
from pybricks.pupdevices import ColorSensor, Motor, UltrasonicSensor
from pybricks.robotics import DriveBase
from pybricks.tools import StopWatch, wait
from umath import atan2, cos, degrees, radians, sin, sqrt

from studio_core import *  # noqa: F403  (stripped by tools/bundle_hub.py)

# ================= CONFIG — edit to match YOUR robot =================
BUILD = "MULE"
VERSION = "0.1.0"

# Motor ports. Sensors are found automatically by device type on any port.
PORT_LEFT = Port.A  # large motor, left wheel
PORT_RIGHT = Port.B  # large motor, right wheel
PORT_LIFT = Port.C  # medium motor, lift arm
PORT_CLAW = Port.D  # medium motor, claw

# Directions: flip if the bench test shows the wrong way.
LEFT_DIR = Direction.COUNTERCLOCKWISE  # wrong if "D 50 0" spins the robot instead of driving forward
RIGHT_DIR = Direction.CLOCKWISE
LIFT_DIR = Direction.CLOCKWISE  # positive angle must mean UP
CLAW_DIR = Direction.CLOCKWISE  # positive angle must mean CLOSE

# Geometry (measure! see 05-BUILD-01-MULE.md "Calibrate distance and turning")
WHEEL_DIAMETER_MM = 88  # wrong if "drive 1000 mm" lands short or long
AXLE_TRACK_MM = 144  # wrong if turns over- or undershoot with gyro=0

# How the hub is mounted (Pybricks PrimeHub top_side / front_side)
HUB_TOP = Axis.Z  # wrong if pitch/roll read nonsense when the robot is flat
HUB_FRONT = Axis.X  # wrong if nose-up tilt shows as roll instead of pitch

# Speeds
MAX_SPEED_MM_S = 500  # "D 100 0" at vmax=100
MAX_TURN_DEG_S = 270
LIFT_SPEED_DEG_S = 400
CLAW_SPEED_DEG_S = 400  # claw open moves (wrong if "G O" is slow or slams)
CREEP_MM_S = 90  # PICK final approach
LOOK_MM = 600  # PICK: anything nearer than this counts as "seen"
SWEEP_DEG_S = 90  # PICK sweep turn rate
SCAN_DEG_S = 60  # SCAN turn rate (slow enough for an R sample every 2°)
GUARD_CREEP_MM_S = 40  # slowest guard approach (wrong if it stops short of `stop` mm)

# Calibration and stall detection (dc-based, torque-limited)
CALIBRATE_ON_START = True
CAL_DUTY = 35  # % duty when driving into hard stops
CAL_TIMEOUT_MS = 5000
STALL_SPEED = 20  # deg/s: below this counts as "not moving"
STALL_MS = 250  # for this long = stalled
RANGE_MARGIN_PCT = 4  # keep away from the hard stops in normal use

# Claw
CLAW_CLOSE_DUTY = 50
CLAW_HOLD_DUTY = 20  # gentle squeeze while holding
CLAW_TIMEOUT_MS = 2500
HOLD_MIN_PCT = 15  # stalled before reaching 85 % of the closed range = holding something

# Safety
LOW_BAT_MV = 7100
OFFLINE_BUTTONS = True  # LEFT = SCAN, RIGHT = PICK when no app is connected
# =====================================================================

PROTO = 1
MOTOR_IDS = (48, 49, 65, 75, 76)
ID_DIST = 62
ID_COLOR = 61
PORTS = (("A", Port.A), ("B", Port.B), ("C", Port.C), ("D", Port.D), ("E", Port.E), ("F", Port.F))

# ---- runtime config (02-PROTOCOL §5): key, default, lo, hi (lo None = text value)
CFG = (
    ("hz", 0, 0, 20),
    ("vmax", 60, 10, 100),
    ("wmax", 60, 10, 100),
    ("guard", 1, 0, 1),
    ("stop", 120, 60, 400),
    ("slow", 350, 0, 1000),
    ("gyro", 1, 0, 1),
    ("grab", 70, 45, 200),
    ("carry", 35, 0, 100),
    ("lspd", 120, 40, 300),
    ("ltgt", 50, 5, 95),
    ("lkp", 200, 10, 500),
    ("lkd", 100, 0, 2000),
    ("ledge", "L", None, None),
    ("lcol", "GREEN", None, None),
    ("wd", 600, 300, 2000),
    ("tilt", 30, 15, 60),
    ("keep", 0, 0, 1),
    ("rejoin", 5000, 0, 60000),
)
cfg = {}
for _k, _d, _lo, _hi in CFG:
    cfg[_k] = _d

hub = PrimeHub(top_side=HUB_TOP, front_side=HUB_FRONT)
hub.light.on(Color.CYAN)
hub.display.char("M")
clock = StopWatch()
tx = Tx(hub)  # noqa: F405


def fw_version():
    v = getattr(pybricks, "version", "")
    if isinstance(v, tuple) and len(v) > 1:
        v = v[1]
    v = str(v).replace(" ", "")
    return v if v.startswith("v") else "v" + v


# ---- device detection and roles (03-HUB-MULE §4)
ids = [0, 0, 0, 0, 0, 0]
detected = True
try:
    for _i in range(6):
        try:
            ids[_i] = PUPDevice(PORTS[_i][1]).info()["id"]
        except OSError:
            ids[_i] = 0
except Exception:
    detected = False  # firmware quirk: construct from CONFIG ports instead

roles = []  # (role, port letter), in I-line order
mismatches = []  # (port letter, id found) — sent after a host connects


def letter_of(port):
    for i in range(6):
        if PORTS[i][1] == port:
            return i
    return -1


def make_motor(role, port, direction):
    i = letter_of(port)
    if detected:
        if ids[i] == 0:
            return None
        if ids[i] not in MOTOR_IDS:
            mismatches.append((PORTS[i][0], ids[i]))
            return None
    try:
        m = Motor(port, positive_direction=direction)
    except Exception:
        return None
    roles.append((role, PORTS[i][0]))
    return m


def make_sensor(role, dev_id, cls):
    for i in range(6):
        letter, port = PORTS[i]
        if detected and ids[i] != dev_id:
            continue
        if not detected and letter not in ("E", "F"):
            continue
        try:
            s = cls(port)
        except Exception:
            continue
        if not detected:
            ids[i] = dev_id
        roles.append((role, letter))
        return s
    return None


left = make_motor("left", PORT_LEFT, LEFT_DIR)
right = make_motor("right", PORT_RIGHT, RIGHT_DIR)
lift_motor = make_motor("lift", PORT_LIFT, LIFT_DIR)
claw_motor = make_motor("claw", PORT_CLAW, CLAW_DIR)
dist_sensor = make_sensor("dist", ID_DIST, UltrasonicSensor)
color_sensor = make_sensor("color", ID_COLOR, ColorSensor)

drive = None
if left is not None and right is not None:
    try:
        drive = DriveBase(left, right, WHEEL_DIAMETER_MM, AXLE_TRACK_MM)
        drive.use_gyro(cfg["gyro"] == 1)
        DRIVE_SET = drive.settings()  # restored after SCAN/PICK change the turn rate
    except Exception:
        drive = None

cal = {"lift": "skip", "claw": "skip"}


def caps():
    c = []
    if drive is not None:
        c.append("drive")
    if lift.ok:
        c.append("lift")
    if claw.ok:
        c.append("claw")
    if dist_sensor is not None:
        c.append("dist")
    if color_sensor is not None:
        c.append("color")
    c.append("imu")
    return c


def hub_name():
    try:
        return hub.system.info()["name"] or BUILD
    except Exception:
        return BUILD


def identity():
    ports = ",".join(["%s:%d" % (PORTS[i][0], ids[i]) for i in range(6)])
    rl = ",".join([r + ":" + p for r, p in roles])
    return "I proto=%d build=%s ver=%s fw=%s name=%s ports=%s roles=%s caps=%s cal=lift:%s,claw:%s" % (
        PROTO, BUILD, VERSION, fw_version(), hub_name(), ports, rl or "-",
        ",".join(caps()), cal["lift"], cal["claw"])


def send_mismatches():
    for letter, got in mismatches:
        tx.line("E CFG_MISMATCH port=%s want=motor got=%d" % (letter, got))




COLORS = (
    (Color.RED, "RED"),
    (Color.GREEN, "GREEN"),
    (Color.BLUE, "BLUE"),
    (Color.YELLOW, "YELLOW"),
    (Color.WHITE, "WHITE"),
    (Color.BLACK, "BLACK"),
    (Color.NONE, "NONE"),
)
COLOR_NAMES = [n for _c, n in COLORS]
if color_sensor is not None:
    try:
        color_sensor.detectable_colors([c for c, _n in COLORS])
    except Exception:
        pass


def color_name(c):
    for col, n in COLORS:
        if c == col:
            return n
    return "NONE"


class St:
    """All mutable program state, so functions don't need `global`."""

    def __init__(self):
        self.mode = "MAN"  # MAN | AUTO | ESTOP | CAL
        self.man_s = 0  # last D command
        self.man_t = 0
        self.driving = False
        self.d = -1  # distance mm, -1 = none/invalid
        self.c = "-"
        self.r = -1
        self.p = 0
        self.q = 0
        self.bats = []
        self.bat = 0
        self.next_col = 0
        self.next_bat = 0
        self.next_T = 0
        self.beh = None
        self.wtext = ""
        self.glim = False  # guard is slowing the drive (flag G)
        self.gstop = False  # guard stopped forward motion (flag O)
        self.obs_armed = True  # E OBSTACLE is sent once per approach
        self.near = False  # last valid distance was <= stop
        self.tilt_t0 = -1  # when the tilt limit was first exceeded
        self.tilt_f = False  # flag T until the next motion command
        self.wd_f = False  # flag W until the next D
        self.low_bat = False  # flag B
        self.ever_host = False  # offline mode (never connected) never self-exits
        self.rejoin = Timer()  # noqa: F405
        self.alert_until = 0  # red light + "!" until then
        self.ui = None  # (light, char) last shown
        self.wnext = 0
        self.btn = None  # offline button held down (acts on release)


st = St()


# ---- sensing
def sense(now):
    if dist_sensor is not None:
        d = dist_sensor.distance()
        st.d = -1 if d >= 2000 else d
        if st.d > max(cfg["slow"], cfg["stop"]):
            st.obs_armed = True
        if st.d > cfg["stop"]:
            st.near = False
        elif st.d >= 0:
            st.near = True
    fast = st.beh is not None and st.beh.name == "LINE"  # LINE steers on every tick's reading
    if color_sensor is not None and (now >= st.next_col or fast):
        st.next_col = now + 50
        st.c = color_name(color_sensor.color())
        st.r = color_sensor.reflection()
    st.p, st.q = hub.imu.tilt()
    if now >= st.next_bat:
        st.next_bat = now + 100
        st.bats.append(hub.battery.voltage())
        if len(st.bats) > 10:
            st.bats.pop(0)
        st.bat = sum(st.bats) // len(st.bats)


def flags():
    f = ""
    if st.tilt_f:
        f += "T"
    if st.wd_f:
        f += "W"
    if st.low_bat:
        f += "B"
    if st.glim:
        f += "G"
    if st.gstop:
        f += "O"
    if lift.stalled:
        f += "L"
    return f or "-"


def wrap(h):
    return int((h + 180) % 360) - 180


class Odom:
    """Dead reckoning (03 §6.4): x forward at zero, y right, heading clockwise positive."""

    def __init__(self):
        self.x = 0.0
        self.y = 0.0
        self.last = 0
        self.h = 0.0

    def heading(self):
        if drive is not None and cfg["gyro"] != 1:
            return drive.angle()
        return hub.imu.heading()

    def tick(self):
        h = self.heading()
        if drive is not None:
            dist = drive.distance()
            dd = dist - self.last
            self.last = dist
            if dd:
                hm = radians((self.h + h) / 2)
                self.x += dd * cos(hm)
                self.y += dd * sin(hm)
        self.h = h

    def reset(self):
        if drive is not None:
            drive.reset()
        hub.imu.reset_heading(0)
        self.x = self.y = 0.0
        self.last = 0
        self.h = 0.0


odom = Odom()


class Act:
    """A motor between two hard stops, calibrated with a non-blocking state machine (03 §6.1-6.2).
    After calibration: angle 0 = low stop, `top` = high stop, usable range lo..hi."""

    REST = "IDLE"
    SPEED = LIFT_SPEED_DEG_S

    def __init__(self, m, name):
        self.m = m
        self.name = name
        self.state = "NA"
        self.ok = False
        self.top = self.lo = self.hi = 0
        self.sd = StallDetector(STALL_SPEED, STALL_MS)  # noqa: F405
        self.tm = Timer()  # noqa: F405

    def calibrating(self):
        return self.state[:3] == "CAL"

    def cal_start(self, now):
        if self.m is None:
            return False
        tx.line("E CAL_START dev=" + self.name)
        self.ok = False
        self._go(now, "CAL_LO", -CAL_DUTY)
        return True

    def _go(self, now, state, duty):
        self.state = state
        self.m.dc(duty)
        self.sd.ms = STALL_MS
        self.sd.reset()
        self.tm.start(now, CAL_TIMEOUT_MS)

    def cal_tick(self, now):
        m = self.m
        if self.state == "CAL_PARK":
            if m.done() or self.tm.expired(now):
                m.hold()
                self.ok = True
                cal[self.name] = "ok"
                self.state = self.REST
                tx.line("E CAL_OK dev=%s range=%d" % (self.name, self.top))
        elif self.sd.update(now, m.speed()):
            if self.state == "CAL_LO":
                m.reset_angle(0)
                self._go(now, "CAL_HI", CAL_DUTY)
                return
            top = m.angle()
            if top < 20:
                return self.cal_fail("no_range")
            self.top = top
            self.lo = top * RANGE_MARGIN_PCT / 100
            self.hi = top - self.lo
            m.run_target(self.SPEED, self.lo, wait=False)
            self.state = "CAL_PARK"
            self.tm.start(now, 3000)
        elif self.tm.expired(now):
            self.cal_fail("timeout")

    def cal_fail(self, reason):
        self.m.hold()
        self.ok = False
        self.state = "NA"
        cal[self.name] = "fail"
        tx.line("E CAL_FAIL dev=%s reason=%s" % (self.name, reason))

    def move(self, now, target, state, ms):
        self.m.run_target(self.SPEED, target, wait=False)
        self.state = state
        self.sd.ms = 300
        self.sd.reset()
        self.tm.start(now, ms)


class Lift(Act):
    def __init__(self, m):
        Act.__init__(self, m, "lift")
        self.jog_v = 0
        self.stalled = False  # flag L until the next lift command

    def pct(self):
        if not self.ok:
            return -1
        return clamp(int(round((self.m.angle() - self.lo) * 100 / (self.hi - self.lo))), 0, 100)  # noqa: F405

    def goto(self, now, p):
        t = self.lo + (self.hi - self.lo) * p / 100
        self.stalled = False
        self.move(now, t, "MOVING", int(abs(t - self.m.angle()) * 1000 / self.SPEED) + 1500)

    def jog(self, now, v):
        self.stalled = False
        self.jog_v = v
        if v == 0:
            self.hold()
            return
        self.m.run(v * self.SPEED / 100)
        self.state = "JOG"
        self.sd.ms = 300
        self.sd.reset()

    def hold(self):
        if self.calibrating():
            self.cal_fail("aborted")
        elif self.m is not None and self.state != "NA":
            self.m.hold()
            self.state = "IDLE"

    def idle(self):
        return self.state in ("IDLE", "NA")

    def stall(self):
        self.m.hold()
        self.state = "IDLE"
        self.stalled = True
        tx.line("E LIFT_STALL lp=%d" % self.pct())

    def tick(self, now):
        s = self.state
        if s == "NA" or s == "IDLE":
            return
        if self.calibrating():
            return self.cal_tick(now)
        m = self.m
        if s == "MOVING":
            if m.done():
                self.state = "IDLE"
            elif self.sd.update(now, m.speed()) or self.tm.expired(now):
                self.stall()
        elif s == "JOG":
            a = m.angle()
            if (self.jog_v > 0 and a >= self.hi) or (self.jog_v < 0 and a <= self.lo):
                self.hold()  # soft limit
            elif self.sd.update(now, m.speed()):
                self.stall()


class Claw(Act):
    REST = "OPEN"
    SPEED = CLAW_SPEED_DEG_S

    def __init__(self, m):
        Act.__init__(self, m, "claw")

    def gstate(self):
        s = self.state
        if s in ("OPEN", "CLOSED", "HOLD", "FREE"):
            return s
        if not self.ok:
            return "NA"
        return "MOVE"

    def close(self, now):
        self.m.dc(CLAW_CLOSE_DUTY)
        self.state = "CLOSING"
        self.sd.ms = STALL_MS
        self.sd.reset()
        self.tm.start(now, CLAW_TIMEOUT_MS)

    def open(self, now):
        self.move(now, self.lo, "OPENING", CLAW_TIMEOUT_MS)

    def free(self):
        self.m.stop()
        self.state = "FREE"

    def settle(self):
        """Hold where it is; name the state from the angle."""
        self.m.hold()
        self.state = "OPEN" if self.m.angle() <= self.lo + self.lo else "CLOSED"

    def hold(self):
        if self.calibrating():
            self.cal_fail("aborted")
        elif self.state in ("CLOSING", "OPENING"):
            self.settle()
        # HOLD keeps its gentle squeeze; OPEN/CLOSED already hold; FREE stays free

    def tick(self, now):
        s = self.state
        if s == "CLOSING":
            a = self.m.angle()
            if a >= self.hi:
                self.settle()
                tx.line("E GRAB_EMPTY ga=%d" % a)
            elif self.sd.update(now, self.m.speed()):
                if a < self.top * (100 - HOLD_MIN_PCT) / 100:
                    self.m.dc(CLAW_HOLD_DUTY)
                    self.state = "HOLD"
                    tx.line("E GRAB_OK ga=%d" % a)
                    beep(1500, 40)
                else:
                    self.settle()
                    tx.line("E GRAB_EMPTY ga=%d" % a)
            elif self.tm.expired(now):
                self.settle()
                tx.line("E GRAB_TIMEOUT ga=%d" % a)
        elif s == "OPENING":
            if self.m.done():
                self.state = "OPEN"
            elif self.sd.update(now, self.m.speed()) or self.tm.expired(now):
                self.settle()
        elif self.calibrating():
            self.cal_tick(now)


lift = Lift(lift_motor)
claw = Claw(claw_motor)


def telemetry(now):
    a = "-"
    step = ""
    if st.beh is not None:
        a = st.beh.name
        if st.beh.step:
            step = " st=" + st.beh.step
    v = w = 0
    if drive is not None:
        _dist, v, _ang, w = drive.state()
    return (
        "T t=%d m=%s a=%s%s v=%d w=%d x=%d y=%d h=%d d=%d c=%s r=%d p=%d q=%d lp=%d la=%d g=%s bat=%d f=%s"
        % (now, st.mode, a, step, v, w, int(odom.x), int(odom.y), wrap(odom.h), st.d, st.c, st.r, st.p, st.q, lift.pct(), lift.m.angle() if lift.m else 0, claw.gstate(),
           st.bat, flags())
    )


# ---- config (02-PROTOCOL §5)
def config_dump():
    return "K " + " ".join(["%s=%s" % (k, cfg[k]) for k, _d, _lo, _hi in CFG])


def set_cfg(key, tok):
    """Apply `C key tok`. Returns the applied value, or None if the key or value is bad."""
    for k, _d, lo, hi in CFG:
        if k == key:
            break
    else:
        return None
    if lo is None:
        if tok not in (("L", "R") if key == "ledge" else COLOR_NAMES):
            return None
        v = tok
    else:
        if key == "slow":
            lo = cfg["stop"]
        v = parse_int(tok, lo, hi)  # noqa: F405
        if v is None:
            return None
        if key == "rejoin" and 0 < v < 2000:
            v = 2000
    cfg[key] = v
    if key == "gyro" and drive is not None:
        drive.use_gyro(v == 1)
    elif key == "hz":
        st.next_T = 0
    return v


# ---- motion helpers
def stop_drive():
    st.man_s = st.man_t = 0
    st.driving = False
    if drive is not None:
        drive.brake()


def abort_beh(reason):
    b = st.beh
    if b is None:
        return
    st.beh = None
    b.abort()
    turn_rate()
    tx.line("E AUTO_FAIL name=%s reason=%s" % (b.name, reason))
    if st.mode == "AUTO":
        st.mode = "MAN"


# ---- behaviours (03-HUB-MULE §7)
class Beh:
    """start() → None or a fail reason; tick() → 0 running, 1 done, -1 fail (set self.reason).
    Each step has a timeout, and so does the behaviour as a whole (self.limit ms)."""

    name = ""
    limit = 10000

    def __init__(self, now):
        self.t0 = now
        self.step = ""
        self.st0 = now
        self.reason = ""
        self.data = ""

    def goto(self, now, step):
        self.step = step
        self.st0 = now

    def elapsed(self, now):
        return now - self.st0

    def fail(self, reason):
        self.reason = reason
        return -1

    def abort(self):
        if drive is not None:
            drive.brake()


def blocked_ahead():
    """Guard check for behaviours driving forward."""
    if cfg["guard"] != 1 or dist_sensor is None:
        return False
    if st.d >= 0 and holding() and st.d < cfg["grab"] + 30:
        return False  # the held object sits in the sensor's view
    if st.d < 0:
        return st.near
    return st.d <= cfg["stop"]


class Move(Beh):
    name = "MOVE"

    def start(self, now, args):
        a = ints(args, 1, -3000, 3000)
        if a is None:
            return "bad_args"
        self.mm = a[0]
        self.limit = abs(self.mm) * 20 + 3000  # |mm|/50 s + 3 s
        self.d0 = drive.distance()
        drive.straight(self.mm, wait=False)

    def tick(self, now):
        if self.mm > 0 and blocked_ahead():
            drive.brake()
            return self.fail("blocked")
        if drive.done():
            self.data = " dist=%d" % (drive.distance() - self.d0)
            return 1
        return 0


class Turn(Beh):
    name = "TURN"

    def start(self, now, args):
        a = ints(args, 1, -720, 720)
        if a is None:
            return "bad_args"
        self.limit = abs(a[0]) * 1000 // 30 + 3000
        self.a0 = drive.angle()
        drive.turn(a[0], wait=False)

    def tick(self, now):
        if drive.done():
            self.data = " ang=%d" % (drive.angle() - self.a0)
            return 1
        return 0


class Cal(Beh):
    name = "CAL"
    limit = 2 * (2 * CAL_TIMEOUT_MS + 3000)

    def start(self, now, args):
        if lift.m is None and claw.m is None:
            return "missing_lift"
        self.next(now, "LIFT")

    def next(self, now, step):
        self.goto(now, step)
        act = lift if step == "LIFT" else claw
        if not act.cal_start(now) and step == "LIFT":
            self.next(now, "CLAW")

    def tick(self, now):
        if self.step == "LIFT":
            if not lift.calibrating():
                self.next(now, "CLAW")
            return 0
        if claw.calibrating():
            return 0
        for act in (lift, claw):
            if act.m is not None and not act.ok:
                return self.fail(act.name + "_" + cal[act.name])
        return 1

    def abort(self):
        lift.hold()
        claw.hold()


def turn_rate(rate=None):
    """Set the DriveBase turn rate (deg/s) for a sweep; no argument restores the defaults."""
    if drive is None:
        return
    if rate is None:
        drive.settings(*DRIVE_SET)
    else:
        drive.settings(turn_rate=rate)


def wrapf(h):
    return (h + 180) % 360 - 180


class Pick(Beh):
    """03 §7.1: seek and grab."""

    name = "PICK"
    limit = 25000

    def start(self, now, args):
        if len(args) != 1:
            return "bad_args"
        lift.goto(now, 0)
        claw.open(now)
        self.best = None
        self.phase = 0
        self.last_d = -1
        self.bad = -1
        self.goto(now, "PREP")

    def approach(self, now):
        turn_rate()
        self.last_d = st.d
        self.bad = -1
        self.goto(now, "APPROACH")

    def tick(self, now):
        s = self.step
        d = st.d
        grab = cfg["grab"]
        if s == "PREP":
            if lift.idle() and claw.state == "OPEN":
                self.goto(now, "LOOK")
            elif self.elapsed(now) > 3000:
                return self.fail("prep")
        elif s == "LOOK":
            if 0 <= d < LOOK_MM:
                self.approach(now)
            else:
                turn_rate(SWEEP_DEG_S)
                drive.turn(60, wait=False)
                self.goto(now, "SWEEP")
        elif s == "SWEEP":
            h = odom.h
            if self.phase < 2 and d >= 0 and (self.best is None or d < self.best[1]):
                self.best = (h, d)
            if not drive.done():
                return 0
            if self.phase == 0:
                self.phase = 1
                drive.turn(-120, wait=False)
            elif self.phase == 1:
                if self.best is None or self.best[1] >= LOOK_MM:
                    return self.fail("nothing")
                self.phase = 2
                drive.turn(self.best[0] - h, wait=False)
            else:
                self.approach(now)
        elif s == "APPROACH":
            if self.elapsed(now) > 10000:
                return self.fail("timeout")
            if 0 <= d <= grab or (d < 0 and 0 <= self.last_d < 150):
                drive.brake()
                claw.close(now)
                self.goto(now, "GRAB")
                return 0
            if d < 0:
                if self.bad < 0:
                    self.bad = now
                elif now - self.bad >= 600:
                    return self.fail("lost")
            else:
                self.bad = -1
                self.last_d = d
            far = 40 if d < 0 else (d - grab) * 1.2
            drive.drive(max(40, min(CREEP_MM_S * 2, far)), 0)
        elif s == "GRAB":
            if claw.state == "HOLD":
                lift.goto(now, cfg["carry"])
                self.goto(now, "LIFT")
            elif claw.state == "CLOSED":
                claw.open(now)
                drive.straight(-80, wait=False)
                self.goto(now, "BACKOFF")
            elif self.elapsed(now) > 3000:
                return self.fail("timeout")
        elif s == "LIFT":
            return 1 if lift.idle() else 0
        elif s == "BACKOFF":
            return self.fail("empty") if drive.done() else 0
        return 0


class Drop(Beh):
    """03 §7.2 DROP [p]: lower, open, back off 120 mm, raise to 10 %."""

    name = "DROP"
    limit = 8000

    def start(self, now, args):
        p = 0
        if len(args) == 2:
            a = ints(args, 1, 0, 100)
            if a is None:
                return "bad_args"
            p = a[0]
        elif len(args) != 1:
            return "bad_args"
        lift.goto(now, p)
        self.goto(now, "LOWER")

    def tick(self, now):
        s = self.step
        if s == "LOWER" and lift.idle():
            claw.open(now)
            self.goto(now, "OPEN")
        elif s == "OPEN" and claw.state == "OPEN":
            if drive is not None:
                drive.straight(-120, wait=False)
            self.goto(now, "BACK")
        elif s == "BACK" and (drive is None or drive.done()):
            lift.goto(now, 10)
            self.goto(now, "RAISE")
        elif s == "RAISE" and lift.idle():
            return 1
        return 0


class Line(Beh):
    """03 §7.3 LINE [L|R]: PD edge following on the colour sensor's reflection."""

    name = "LINE"
    limit = 1 << 30

    def start(self, now, args):
        if len(args) > 2:
            return "bad_args"
        edge = args[1] if len(args) == 2 else cfg["ledge"]
        if edge not in ("L", "R"):
            return "bad_args"
        self.side = 1 if edge == "L" else -1
        self.prev = None
        self.turn = 0
        self.col_n = 0
        self.pause = -1
        self.lost = -1
        self.goto(now, "FOLLOW")

    def tick(self, now):
        if blocked_ahead():
            drive.drive(0, 0)
            if self.pause < 0:
                self.pause = now
                self.goto(now, "PAUSE")
            elif now - self.pause > 5000:
                return self.fail("blocked")
            return 0
        if self.pause >= 0:
            self.pause = -1
            self.goto(now, "FOLLOW")
        if cfg["lcol"] != "NONE" and st.c == cfg["lcol"]:
            self.col_n += 1
            if self.col_n >= 3:
                drive.brake()
                self.data = " reason=color"
                return 1
        else:
            self.col_n = 0
        tgt = cfg["ltgt"]
        if st.r > tgt + 35:
            if self.lost < 0:
                self.lost = now
            elif now - self.lost >= 1500:
                return self.fail("lost")
        else:
            self.lost = -1
        e = st.r - tgt
        de = 0 if self.prev is None else (e - self.prev) / 0.01
        self.prev = e
        t = self.side * (cfg["lkp"] * e + cfg["lkd"] * de) / 100
        self.turn = max(-MAX_TURN_DEG_S, min(MAX_TURN_DEG_S, t))
        drive.drive(cfg["lspd"], self.turn)
        return 0


class Scan(Beh):
    """03 §7.4: one slow 360° turn, an R sample about every 2°."""

    name = "SCAN"
    limit = 12000

    def start(self, now, args):
        self.last = odom.h
        self.min = None
        turn_rate(SCAN_DEG_S)
        drive.turn(360, wait=False)
        self.goto(now, "SPIN")

    def tick(self, now):
        h = odom.h
        if abs(h - self.last) >= 2:
            self.last += 2 * int((h - self.last) / 2)
            hw = int(wrapf(h) // 1)
            tx.line("R h=%d d=%d" % (hw, st.d))
            if st.d >= 0 and (self.min is None or st.d < self.min[1]):
                self.min = (hw, st.d)
        if not drive.done():
            return 0
        m = self.min or (0, -1)
        self.data = " min_h=%d min_d=%d" % m
        return 1


class Home(Beh):
    """03 §7.5: turn toward the odometry origin, drive there, face heading 0."""

    name = "HOME"
    limit = 30000

    def start(self, now, args):
        self.goto(now, "AIM")

    def err(self):
        return sqrt(odom.x * odom.x + odom.y * odom.y)

    def tick(self, now):
        s = self.step
        if s == "AIM":
            if self.err() < 30:
                self.data = " err=%d" % self.err()
                return 1
            drive.turn(wrapf(degrees(atan2(-odom.y, -odom.x)) - odom.h), wait=False)
            self.goto(now, "TURN")
        elif s == "TURN":
            if drive.done():
                drive.straight(self.err(), wait=False)
                self.goto(now, "GO")
        elif s == "GO":
            if blocked_ahead():
                drive.brake()
                return self.fail("blocked")
            if drive.done():
                drive.turn(wrapf(-odom.h), wait=False)
                self.goto(now, "FACE")
        elif s == "FACE" and drive.done():
            self.data = " err=%d" % self.err()
            return 1
        return 0


class Fetch(Beh):
    """03 §7.6: PICK → HOME → DROP; reports the inner behaviour's steps."""

    name = "FETCH"
    limit = 25000 + 30000 + 8000

    def start(self, now, args):
        self.phase = 0
        return self.begin(now)

    def begin(self, now):
        cls = (Pick, Home, Drop)[self.phase]
        self.inner = cls(now)
        why = self.inner.start(now, [cls.name])
        self.step = self.inner.step
        return why

    def tick(self, now):
        b = self.inner
        r = b.tick(now)
        if r == 0 and now - b.t0 > b.limit:
            r = b.fail("timeout")
        self.step = b.step
        if r < 0:
            return self.fail(b.reason)
        if r == 0:
            return 0
        self.phase += 1
        if self.phase > 2:
            return 1
        why = self.begin(now)
        return self.fail(why) if why else 0

    def abort(self):
        self.inner.abort()


# name: (class, caps it needs)
BEHS = {
    "MOVE": (Move, ("drive",)),
    "TURN": (Turn, ("drive",)),
    "CAL": (Cal, ()),
    "PICK": (Pick, ("drive", "lift", "claw", "dist")),
    "DROP": (Drop, ("lift", "claw")),
    "LINE": (Line, ("drive", "color")),
    "SCAN": (Scan, ("drive", "dist")),
    "HOME": (Home, ("drive",)),
    "FETCH": (Fetch, ("drive", "lift", "claw", "dist")),
}


def beh_tick(now):
    b = st.beh
    r = b.tick(now)
    if r == 0 and now - b.t0 > b.limit:
        r = b.fail("timeout")
    if r == 0:
        return
    st.beh = None
    st.mode = "MAN"
    turn_rate()
    if r > 0:
        tx.line("E AUTO_DONE name=%s%s" % (b.name, b.data))
    else:
        b.abort()
        tx.line("E AUTO_FAIL name=%s reason=%s" % (b.name, b.reason))


def hold_all():
    stop_drive()
    lift.hold()
    claw.hold()


def estop(src):
    hold_all()
    abort_beh("aborted")
    st.mode = "ESTOP"
    st.alert_until = clock.time() + 2000
    tx.line("E ESTOP src=" + src)
    beep(200, 60)


def to_man():
    """A motion command (D, L, J, G, A) ends an e-stop."""
    if st.mode == "ESTOP":
        st.mode = "MAN"
    st.tilt_f = False


def holding():
    return claw.state == "HOLD"


def guard(speed):
    """Collision guard on forward motion (03 §6.3). Turning and reversing are never blocked."""
    st.glim = st.gstop = False
    if speed <= 0:
        st.near = False  # the driver backed off or turned: trust fresh readings again
        return speed
    if cfg["guard"] != 1 or dist_sensor is None:
        return speed
    d = st.d
    if d >= 0 and holding() and d < cfg["grab"] + 30:
        return speed  # the held object sits in the sensor's view
    stop = cfg["stop"]
    if d < 0:
        if not st.near:
            return speed
        d = stop  # an invalid reading right after a close one = too close to measure
    slow = max(cfg["slow"], stop + 1)
    if d <= stop:
        st.gstop = True
        if st.obs_armed:
            st.obs_armed = False
            tx.line("E OBSTACLE d=%d" % d)
        return 0
    if d < slow:
        st.glim = True
        # Linear slow-down, floored at GUARD_CREEP so the robot really reaches `stop`
        # (a pure ramp only approaches it and never sends OBSTACLE).
        return max(speed * (d - stop) / (slow - stop), min(speed, GUARD_CREEP_MM_S))
    return speed


def apply_manual_drive(now):
    if drive is None:
        return
    if st.man_s == 0 and st.man_t == 0:
        st.glim = st.gstop = False
        if st.driving:
            drive.brake()
            st.driving = False
        return
    vmax = min(cfg["vmax"], 50) if st.low_bat else cfg["vmax"]
    speed = guard(st.man_s * vmax * MAX_SPEED_MM_S / 10000)
    turn = st.man_t * cfg["wmax"] * MAX_TURN_DEG_S / 10000
    drive.drive(speed, turn)
    st.driving = True


# ---- SP1 commands (02-PROTOCOL §3)
def err(code, cmd):
    tx.line("E ERR code=%s cmd=%s" % (code, cmd))


def ints(toks, n, lo, hi):
    """Parse exactly n integer args clamped to lo..hi, or None."""
    if len(toks) != n + 1:
        return None
    out = []
    for tok in toks[1:]:
        v = parse_int(tok, lo, hi)  # noqa: F405
        if v is None:
            return None
        out.append(v)
    return out


def cmd_D(toks):
    a = ints(toks, 2, -100, 100)
    if a is None:
        return err("bad_args", "D")
    if drive is None:
        return err("missing_drive", "D")
    s, t = a
    if s == 0 and t == 0 and st.mode == "AUTO":
        return  # only a non-zero D takes over from a behaviour
    if st.mode == "AUTO":
        abort_beh("aborted")
    to_man()
    st.wd_f = False
    st.man_s = s
    st.man_t = t


def take_over(dev, cmd):
    """Checks before a manual actuator command. True if it may run."""
    if not dev.ok:
        err("missing_" + dev.name, cmd)
        return False
    if st.mode == "AUTO":
        abort_beh("aborted")
    to_man()
    return True


def cmd_L(toks, now):
    a = ints(toks, 1, 0, 100)
    if a is None:
        return err("bad_args", "L")
    if take_over(lift, "L"):
        lift.goto(now, a[0])


def cmd_J(toks, now):
    a = ints(toks, 1, -100, 100)
    if a is None:
        return err("bad_args", "J")
    if take_over(lift, "J"):
        lift.jog(now, a[0])


def cmd_G(toks, now):
    if len(toks) != 2 or toks[1] not in ("O", "C", "F"):
        return err("bad_args", "G")
    if take_over(claw, "G"):
        if toks[1] == "C":
            claw.close(now)
        elif toks[1] == "O":
            claw.open(now)
        else:
            claw.free()


def cmd_A(toks, now):
    if len(toks) < 2:
        return err("bad_args", "A")
    name = toks[1]
    if name == "STOP":
        to_man()
        abort_beh("aborted")
        return
    if name not in BEHS:
        return err("bad_args", "A")
    cls, needs = BEHS[name]
    have = caps()
    for need in needs:
        if need not in have:
            tx.line("E AUTO_FAIL name=%s reason=missing_%s" % (name, need))
            return
    to_man()
    abort_beh("aborted")
    st.man_s = st.man_t = 0
    st.driving = False
    b = cls(now)
    why = b.start(now, toks[1:])
    if why == "bad_args":
        return err("bad_args", "A")
    if why:
        tx.line("E AUTO_FAIL name=%s reason=%s" % (name, why))
        return
    st.beh = b
    st.mode = "AUTO"
    tx.line("E AUTO_START name=" + name)


def cmd_C(toks):
    if len(toks) != 3:
        return err("bad_args", "C")
    v = set_cfg(toks[1], toks[2])
    if v is None:
        return err("bad_args", "C")
    tx.line("K %s=%s" % (toks[1], v))


def cmd_Z(toks):
    odom.reset()
    tx.line("E ZEROED")


def cmd_B(toks):
    a = ints(toks, 2, 10, 5000)
    if a is None:
        return err("bad_args", "B")
    f = clamp(a[0], 100, 5000)  # noqa: F405
    ms = clamp(a[1], 10, 300)  # noqa: F405
    if st.driving or st.mode == "AUTO":
        ms = min(ms, 60)  # never block the loop long while moving (03 §2.1)
    hub.speaker.beep(f, ms)


def cmd_W(toks, line):
    text = line[2:].strip()[:12]
    if not text:
        return err("bad_args", "W")
    if st.mode == "AUTO":
        return err("busy", "W")
    st.wtext = text
    st.wnext = 1


def handle_line(line):
    toks = line.split()
    if not toks:
        return
    if not tx.connected:
        # A line means a host is there: notice it now, or the reply to the first `?` after a
        # reconnect is dropped until the next 250 ms link poll (H-30).
        now = clock.time()
        edge = tx.update(now, True)
        if edge:
            on_link(now, edge)
    c = toks[0]
    try:
        if c == "H":
            pass
        elif c == "D":
            cmd_D(toks)
        elif c == "?":
            tx.line(identity())
            tx.line(config_dump())
        elif c == "S":
            if st.mode == "AUTO":
                abort_beh("aborted")
            stop_drive()
        elif c == "X":
            estop("app")
        elif c == "C":
            cmd_C(toks)
        elif c == "L":
            cmd_L(toks, clock.time())
        elif c == "J":
            cmd_J(toks, clock.time())
        elif c == "G":
            cmd_G(toks, clock.time())
        elif c == "A":
            cmd_A(toks, clock.time())
        elif c == "Z":
            cmd_Z(toks)
        elif c == "B":
            cmd_B(toks)
        elif c == "W":
            cmd_W(toks, line)
        else:
            err("unknown_cmd", c)
    except Exception as e:
        stop_drive()
        tx.line("# error in %s: %s" % (c, e))
        err("internal", c)


def on_error(code, arg):
    err(code, arg or "-")


reader = LineReader(handle_line, on_error)  # noqa: F405


# ---- safety (03-HUB-MULE §6.5) — never remove or weaken these
def beep(f, ms):
    try:
        hub.speaker.beep(f, ms)
    except Exception:
        pass


def keep_going():
    return st.beh is not None and cfg["keep"] == 1


def safe_park():
    """Lift down, claw open, every motor off, then end the program (03 §5)."""
    stop_drive()
    now = clock.time()
    if lift.ok:
        lift.goto(now, 0)
    if claw.ok and claw.state != "OPEN":
        claw.open(now)
    t_end = now + 3000
    while now < t_end and not (lift.idle() and claw.state in ("OPEN", "NA", "FREE", "CLOSED")):
        lift.tick(now)
        claw.tick(now)
        wait(10)
        now = clock.time()
    for m in (left, right, lift.m, claw.m):
        if m is not None:
            m.stop()
    raise SystemExit


def safety(now):
    # Tilt: over the limit for 150 ms → e-stop.
    if abs(st.p) > cfg["tilt"] or abs(st.q) > cfg["tilt"]:
        if st.tilt_t0 < 0:
            st.tilt_t0 = now
        elif now - st.tilt_t0 >= 150 and st.mode != "ESTOP":
            tx.line("E TILT p=%d q=%d" % (st.p, st.q))
            estop("tilt")
            st.tilt_f = True
    else:
        st.tilt_t0 = -1
    # Watchdog: driving by hand and nothing heard for `wd` ms → stop.
    if st.mode == "MAN" and (st.man_s or st.man_t):
        age = now - reader.last_rx
        if age > cfg["wd"]:
            stop_drive()
            st.wd_f = True
            tx.line("E LINK_LOST age=%d" % age)
    # Rejoin: host gone for `rejoin` ms → park and exit so the hub is discoverable again.
    if st.rejoin.expired(now) and not keep_going():
        safe_park()
    # Low battery (1 s average).
    st.low_bat = 0 < st.bat < LOW_BAT_MV


def on_link(now, edge):
    if edge > 0:
        st.ever_host = True
        st.rejoin.stop()
        send_mismatches()
        beep(500, 30)
        beep(800, 30)
        return
    # Host gone: stop, hold, abort the behaviour unless keep=1, telemetry off.
    cfg["hz"] = 0
    if not keep_going():
        abort_beh("aborted")
        hold_all()
    if st.ever_host and cfg["rejoin"] > 0:
        st.rejoin.start(now, cfg["rejoin"])


# ---- hub UI (03-HUB-MULE §8)
def ui_tick(now):
    if st.wnext and now >= st.wnext:
        if st.wtext:
            hub.display.char(st.wtext[0])
            st.wtext = st.wtext[1:]
            st.wnext = now + 550
        else:
            st.wnext = 0
            st.ui = None  # text done: show the state character again
    if now < st.alert_until:
        want = (Color.RED, "!")
    elif st.mode == "AUTO" and st.beh is not None:
        want = (Color.MAGENTA, st.beh.name[0])
    elif not tx.connected:
        want = (Color.YELLOW, "M")
    elif st.driving:
        want = (Color.BLUE, "M")
    else:
        want = (Color.GREEN, "M")
    if want != st.ui:
        st.ui = want
        if want[0] == Color.YELLOW:
            hub.light.blink(Color.YELLOW, [500, 500])
        else:
            hub.light.on(want[0])
        if not st.wnext:
            hub.display.char(want[1])


def buttons(now):
    """Offline buttons (03 §8): with no app, LEFT starts SCAN and RIGHT starts PICK, on release."""
    if not OFFLINE_BUTTONS or tx.connected:
        st.btn = None
        return
    p = hub.buttons.pressed()
    b = Button.LEFT if Button.LEFT in p else (Button.RIGHT if Button.RIGHT in p else None)
    if b is None and st.btn is not None and st.mode == "MAN":
        cmd_A(["A", "SCAN" if st.btn == Button.LEFT else "PICK"], now)
    st.btn = b


def calibrate_blocking(act):
    """Startup calibration (03 §4.5): the same state machine, run in a local loop."""
    if not act.cal_start(clock.time()):
        return
    while act.calibrating():
        now = clock.time()
        edge = tx.update(now)
        if edge:
            on_link(now, edge)
        act.tick(now)
        wait(10)


if tx.update(clock.time()):
    on_link(clock.time(), 1)
if CALIBRATE_ON_START:
    st.mode = "CAL"
    hub.display.char("C")
    calibrate_blocking(lift)
    calibrate_blocking(claw)
    st.mode = "MAN"
    hub.display.char("M")
odom.reset()
tx.line("E READY build=%s ver=%s" % (BUILD, VERSION))

while True:
    now = clock.time()
    edge = tx.update(now)
    if edge:
        on_link(now, edge)
    reader.poll(now)
    buttons(now)
    sense(now)
    safety(now)
    if st.mode == "AUTO" and st.beh is not None:
        beh_tick(now)
    elif st.mode == "MAN":
        apply_manual_drive(now)
    lift.tick(now)
    claw.tick(now)
    odom.tick()
    hz = cfg["hz"]
    if hz and tx.connected and now >= st.next_T:
        st.next_T = (st.next_T if now - st.next_T < 100 else now) + 1000 // hz
        tx.line(telemetry(now))
    ui_tick(now)
    wait(10)
