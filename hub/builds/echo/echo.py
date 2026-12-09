# echo.py — ECHO, the dummy build that proves the add-a-build kit (T8.4, Pybricks MicroPython).
# Made with `python tools/new_build.py echo`; the only change is on_line() below.
# Protocol (the contract): docs/02-PROTOCOL.md. Hub rules: docs/03-HUB-MULE.md §2.
# Already here, and never to be removed: watchdog, e-stop, tilt cutoff, disconnect stop, rejoin
# park, every device optional. Add your build's commands in on_line() at the bottom.
import pybricks
from pybricks.hubs import PrimeHub
from pybricks.iodevices import PUPDevice
from pybricks.parameters import Axis, Color, Direction, Port
from pybricks.pupdevices import Motor
from pybricks.robotics import DriveBase
from pybricks.tools import StopWatch, wait

from studio_core import *  # noqa: F403  (stripped by tools/bundle_hub.py)

# ================= CONFIG — edit to match YOUR robot =================
BUILD = "ECHO"
VERSION = "0.1.0"

# Drive motors (optional: no motors on both ports = no `drive` cap).
PORT_LEFT = Port.A
PORT_RIGHT = Port.B
LEFT_DIR = Direction.COUNTERCLOCKWISE  # wrong if "D 50 0" spins the robot instead of driving forward
RIGHT_DIR = Direction.CLOCKWISE
WHEEL_DIAMETER_MM = 56  # wrong if "drive 1000 mm" lands short or long
AXLE_TRACK_MM = 112  # wrong if turns over- or undershoot

# How the hub is mounted (Pybricks PrimeHub top_side / front_side)
HUB_TOP = Axis.Z  # wrong if pitch/roll read nonsense when the robot is flat
HUB_FRONT = Axis.X

# Speeds
MAX_SPEED_MM_S = 300  # "D 100 0" at vmax=100
MAX_TURN_DEG_S = 180

# Safety
LOW_BAT_MV = 7100
# =====================================================================

PROTO = 1
MOTOR_IDS = (48, 49, 65, 75, 76)
PORTS = (("A", Port.A), ("B", Port.B), ("C", Port.C), ("D", Port.D), ("E", Port.E), ("F", Port.F))

# ---- runtime config (02-PROTOCOL §5): only the keys this build uses
CFG = (
    ("hz", 0, 0, 20),
    ("vmax", 60, 10, 100),
    ("wmax", 60, 10, 100),
    ("wd", 600, 300, 2000),
    ("tilt", 30, 15, 60),
    ("rejoin", 5000, 0, 60000),
)
cfg = {}
for _k, _d, _lo, _hi in CFG:
    cfg[_k] = _d

hub = PrimeHub(top_side=HUB_TOP, front_side=HUB_FRONT)
hub.light.on(Color.CYAN)
hub.display.char(BUILD[0])
clock = StopWatch()
tx = Tx(hub)  # noqa: F405


def fw_version():
    v = getattr(pybricks, "version", "")
    if isinstance(v, tuple) and len(v) > 1:
        v = v[1]
    v = str(v).replace(" ", "")
    return v if v.startswith("v") else "v" + v


# ---- devices: detected by id, every one optional (03-HUB-MULE §4)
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


def make_motor(role, port, direction):
    for i in range(6):
        if PORTS[i][1] == port:
            break
    if detected and ids[i] not in MOTOR_IDS:
        return None
    try:
        m = Motor(port, positive_direction=direction)
    except Exception:
        return None
    roles.append((role, PORTS[i][0]))
    return m


left = make_motor("left", PORT_LEFT, LEFT_DIR)
right = make_motor("right", PORT_RIGHT, RIGHT_DIR)
drive = None
if left is not None and right is not None:
    try:
        drive = DriveBase(left, right, WHEEL_DIAMETER_MM, AXLE_TRACK_MM)
    except Exception:
        drive = None
if drive is None:
    roles = [r for r in roles if r[0] not in ("left", "right")]


def caps():
    c = []
    if drive is not None:
        c.append("drive")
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
    return "I proto=%d build=%s ver=%s fw=%s name=%s ports=%s roles=%s caps=%s" % (
        PROTO, BUILD, VERSION, fw_version(), hub_name(), ports, rl or "-", ",".join(caps()))


class St:
    """All mutable program state, so functions don't need `global`."""

    def __init__(self):
        self.mode = "MAN"  # MAN | ESTOP
        self.man_s = 0  # last D command
        self.man_t = 0
        self.driving = False
        self.p = 0
        self.q = 0
        self.bats = []
        self.bat = 0
        self.next_bat = 0
        self.next_T = 0
        self.tilt_t0 = -1  # when the tilt limit was first exceeded
        self.tilt_f = False  # flag T until the next motion command
        self.wd_f = False  # flag W until the next D
        self.low_bat = False  # flag B
        self.ever_host = False  # offline mode (never connected) never self-exits
        self.rejoin = Timer()  # noqa: F405
        self.alert_until = 0
        self.ui = None
        self.wtext = ""  # W text still to show, one character every 550 ms
        self.wnext = 0


st = St()


def sense(now):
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
    return f or "-"


def telemetry(now):
    v = w = 0
    if drive is not None:
        _d, v, _a, w = drive.state()
    return "T t=%d m=%s a=- v=%d w=%d p=%d q=%d bat=%d f=%s" % (
        now, st.mode, v, w, st.p, st.q, st.bat, flags())


def config_dump():
    return "K " + " ".join(["%s=%s" % (k, cfg[k]) for k, _d, _lo, _hi in CFG])


def set_cfg(key, tok):
    """Apply `C key tok`. Returns the applied value, or None if the key or value is bad."""
    for k, _d, lo, hi in CFG:
        if k == key:
            break
    else:
        return None
    v = parse_int(tok, lo, hi)  # noqa: F405
    if v is None:
        return None
    if key == "rejoin" and 0 < v < 2000:
        v = 2000
    cfg[key] = v
    if key == "hz":
        st.next_T = 0
    return v


# ---- motion and safety (03-HUB-MULE §6.5) — never remove or weaken these
def beep(f, ms):
    try:
        hub.speaker.beep(f, ms)
    except Exception:
        pass


def stop_drive():
    st.man_s = st.man_t = 0
    st.driving = False
    if drive is not None:
        drive.brake()


def estop(src):
    stop_drive()
    st.mode = "ESTOP"
    st.alert_until = clock.time() + 2000
    tx.line("E ESTOP src=" + src)
    beep(200, 60)


def apply_manual_drive():
    if drive is None:
        return
    if st.man_s == 0 and st.man_t == 0:
        if st.driving:
            drive.brake()
            st.driving = False
        return
    vmax = min(cfg["vmax"], 50) if st.low_bat else cfg["vmax"]
    drive.drive(st.man_s * vmax * MAX_SPEED_MM_S / 10000, st.man_t * cfg["wmax"] * MAX_TURN_DEG_S / 10000)
    st.driving = True


def safe_park():
    """Every motor off, then end the program so the hub is discoverable again (02 §8)."""
    stop_drive()
    for m in (left, right):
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
    # Watchdog: driving and nothing heard for `wd` ms → stop.
    if st.mode == "MAN" and (st.man_s or st.man_t):
        age = now - reader.last_rx
        if age > cfg["wd"]:
            stop_drive()
            st.wd_f = True
            tx.line("E LINK_LOST age=%d" % age)
    # Rejoin: host gone for `rejoin` ms → park and exit.
    if st.rejoin.expired(now):
        safe_park()
    st.low_bat = 0 < st.bat < LOW_BAT_MV


def on_link(now, edge):
    if edge > 0:
        st.ever_host = True
        st.rejoin.stop()
        beep(500, 30)
        beep(800, 30)
        return
    # Host gone: stop, telemetry off, start the rejoin timer.
    cfg["hz"] = 0
    stop_drive()
    if st.ever_host and cfg["rejoin"] > 0:
        st.rejoin.start(now, cfg["rejoin"])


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
    if st.mode == "ESTOP":
        st.mode = "MAN"  # a motion command ends an e-stop
    st.tilt_f = False
    st.wd_f = False
    st.man_s, st.man_t = a


def cmd_C(toks):
    if len(toks) != 3:
        return err("bad_args", "C")
    v = set_cfg(toks[1], toks[2])
    if v is None:
        return err("bad_args", "C")
    tx.line("K %s=%s" % (toks[1], v))


def cmd_B(toks):
    a = ints(toks, 2, 10, 5000)
    if a is None:
        return err("bad_args", "B")
    ms = clamp(a[1], 10, 300)  # noqa: F405
    if st.driving:
        ms = min(ms, 60)  # never block the loop long while moving (03 §2.1)
    hub.speaker.beep(clamp(a[0], 100, 5000), ms)  # noqa: F405


def cmd_W(line):
    text = line[2:].strip()[:12]
    if not text:
        return err("bad_args", "W")
    st.wtext = text
    st.wnext = 1


def handle_line(line):
    toks = line.split()
    if not toks:
        return
    if not tx.connected:
        # A line means a host is there: notice it now so the reply isn't dropped (H-30).
        now = clock.time()
        edge = tx.update(now, True)
        if edge:
            on_link(now, edge)
    c = toks[0]
    if c == "X":
        return estop("app")  # first, so no build hook can delay an e-stop
    try:
        if on_line(line, toks):
            return
        if c == "H":
            pass
        elif c == "D":
            cmd_D(toks)
        elif c == "?":
            tx.line(identity())
            tx.line(config_dump())
        elif c == "S":
            stop_drive()
        elif c == "C":
            cmd_C(toks)
        elif c == "B":
            cmd_B(toks)
        elif c == "W":
            cmd_W(line)
        else:
            err("unknown_cmd", c)
    except Exception as e:
        stop_drive()
        tx.line("# error in %s: %s" % (c, e))
        err("internal", c)


reader = LineReader(handle_line, lambda code, arg: err(code, arg or "-"))  # noqa: F405


# ---- hub UI: light shows the state, the display shows the build's letter
def ui_tick(now):
    if st.wnext and now >= st.wnext:
        if st.wtext:
            hub.display.char(st.wtext[0])
            st.wtext = st.wtext[1:]
            st.wnext = now + 550
        else:
            st.wnext = 0
            hub.display.char(BUILD[0])
    if now < st.alert_until:
        want = Color.RED
    elif not tx.connected:
        want = Color.YELLOW
    elif st.driving:
        want = Color.BLUE
    else:
        want = Color.GREEN
    if want != st.ui:
        st.ui = want
        if want == Color.YELLOW:
            hub.light.blink(Color.YELLOW, [500, 500])
        else:
            hub.light.on(want)


# ================= YOUR BUILD =================
def on_line(line, toks):
    """ECHO: log every line back as `# echo <line>` (H and D are too frequent; X never reaches
    here), then let standard SP1 handle it."""
    if toks[0] not in ("H", "D"):
        tx.line("# echo " + line)
    return False


def tick(now):
    """Called every 10 ms after safety. Read your sensors and run your actuators here, never
    blocking (wait=False + poll, every motion with a timeout)."""


# ==============================================
if tx.update(clock.time()):
    on_link(clock.time(), 1)
tx.line("E READY build=%s ver=%s" % (BUILD, VERSION))

while True:
    now = clock.time()
    edge = tx.update(now)
    if edge:
        on_link(now, edge)
    reader.poll(now)
    sense(now)
    safety(now)
    if st.mode == "MAN":
        apply_manual_drive()
    tick(now)
    hz = cfg["hz"]
    if hz and tx.connected and now >= st.next_T:
        st.next_T = (st.next_T if now - st.next_T < 100 else now) + 1000 // hz
        tx.line(telemetry(now))
    ui_tick(now)
    wait(10)
