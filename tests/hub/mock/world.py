"""World: the fake physical world behind the Pybricks mock (08-TESTING §1).

Coordinates: x forward at zero, y to the right, heading in degrees, clockwise positive
(the same convention as the hub's odometry, 03-HUB-MULE §6.4). Distances in mm, time in ms.

Motors live here as MotorModel objects in their own "physical" frame. The mock Motor class
converts to and from the program's frame (positive_direction, reset_angle).
"""

from __future__ import annotations

import errno
import math
import threading
from collections import deque
from dataclasses import dataclass, field

from pybricks.parameters import Color, Port, Stop

# One active World per thread, so tools/hubsim/server.py can run several hubs side by side.
_local = threading.local()


def get() -> World:
    w = getattr(_local, "current", None)
    if w is None:
        raise RuntimeError("no World is active: use World.activate() or HubSim")
    return w


class SimDone(BaseException):  # noqa: N818 (BaseException so hub `except Exception` can't eat it)
    """Raised by the clock when the scenario's end time is reached."""


class SimHang(BaseException):  # noqa: N818
    """The program polled the clock or sensors many times without the clock moving."""


# ---------------------------------------------------------------- devices

LARGE_MOTOR = 49
MEDIUM_MOTOR = 48
SMALL_MOTOR = 65
COLOR_SENSOR = 61
DISTANCE_SENSOR = 62
FORCE_SENSOR = 63
MOTOR_IDS = (MEDIUM_MOTOR, LARGE_MOTOR, SMALL_MOTOR, 75, 76)

STALL_MS = 200  # blocked this long → Motor.stalled() is True


class MotorModel:
    """One motor shaft. Angles in degrees, physical frame. lo/hi are hard stops (None = free)."""

    def __init__(self, id=LARGE_MOTOR, lo=None, hi=None, phys=0.0, max_speed=1000.0):
        self.id = id
        self.lo = lo
        self.hi = hi
        self.block_hi = None  # temporary upper limit (e.g. a crate in the claw)
        self.phys = float(phys)
        self.vel = 0.0
        self.max_speed = max_speed
        self.mode = "coast"
        self.duty = 0.0
        self.speed_cmd = 0.0
        self.target = 0.0
        self.then = Stop.HOLD
        self.done = True
        self.blocked = False
        self.blocked_ms = 0

    def command(self, mode, duty=0.0, speed=0.0, target=None, then=Stop.HOLD):
        self.mode = mode
        self.duty = max(-100.0, min(100.0, duty))
        self.speed_cmd = speed
        self.target = self.phys if target is None else target
        self.then = then
        self.done = mode not in ("target", "run", "track")
        self.blocked_ms = 0  # a new command starts a new stall measurement

    def stalled(self):
        return self.blocked_ms >= STALL_MS and self.mode not in ("coast", "brake")

    def step(self, dt_ms):
        dt = dt_ms / 1000.0
        mode = self.mode
        if mode == "dc":
            v = self.duty / 100.0 * self.max_speed
        elif mode == "run":
            v = max(-self.max_speed, min(self.max_speed, self.speed_cmd))
        elif mode in ("target", "hold", "track"):
            lim = abs(self.speed_cmd) if mode == "target" else self.max_speed
            lim = min(lim, self.max_speed)
            err = self.target - self.phys
            v = max(-lim, min(lim, err / dt))
        else:
            v = 0.0

        new = self.phys + v * dt
        hi = self.hi
        if self.block_hi is not None:
            hi = self.block_hi if hi is None else min(hi, self.block_hi)
        blocked = False
        if hi is not None and new > hi:
            blocked = v > 0
            new = hi
        if self.lo is not None and new < self.lo:
            blocked = v < 0
            new = self.lo
        self.vel = (new - self.phys) / dt if dt > 0 else 0.0
        self.phys = new
        self.blocked = blocked
        self.blocked_ms = self.blocked_ms + dt_ms if blocked else 0

        if mode == "target" and abs(self.target - self.phys) < 0.5:
            self.done = True
            if self.then is Stop.HOLD:
                self.mode = "hold"
            elif self.then is Stop.BRAKE:
                self.mode = "brake"
            elif self.then in (Stop.COAST, Stop.COAST_SMART):
                self.mode = "coast"
            # Stop.NONE: keep the target mode (stays "done")


# MULE's geometry, as app/src/core/sim/geometry.ts (design/mule/notes.md): change both together.
# Robot mm: x forward of the drive axle, y right, h up from the floor.
MULE_LIFT_TOP = 110.0  # lift motor range (deg) = the arm's 0…45° raise
MULE_ARM_HIGH = 45.0
MULE_PIVOT = (80.0, 84.0)  # the arm's pivot axle (x, h)
MULE_SENSOR = (186.0, 16.8)  # distance sensor face (x) and eyes (h) in the book pose
MULE_COLOR = (104.0, -32.0)  # Port F colour sensor (x, y): the ADB's left front one


def arm_deg(lift_deg):
    return MULE_ARM_HIGH * min(1.0, max(0.0, lift_deg / MULE_LIFT_TOP))


def distance_mount(arm):
    """The distance sensor rides the arm: (face mm ahead of the axle, eye height mm)."""
    r = math.radians(arm)
    rx, rh = MULE_SENSOR[0] - MULE_PIVOT[0], MULE_SENSOR[1] - MULE_PIVOT[1]
    c, s = math.cos(r), math.sin(r)
    return MULE_PIVOT[0] + rx * c - rh * s, MULE_PIVOT[1] + rx * s + rh * c


@dataclass
class Sensor:
    kind: str  # "distance" | "color" | "force"
    id: int
    ox: float = 0.0  # mount offset in the robot frame (mm forward, mm right)
    oy: float = 0.0
    on_arm: bool = False  # rides the lift arm (port C): ox follows the arm's angle


def distance_sensor(ox=None, oy=0.0):
    """MULE's sensor rides the arm; give ox for a fixed mount instead."""
    return Sensor("distance", DISTANCE_SENSOR, ox or 0.0, oy, on_arm=ox is None)


def color_sensor(ox=MULE_COLOR[0], oy=MULE_COLOR[1]):
    return Sensor("color", COLOR_SENSOR, ox, oy)


def force_sensor():
    return Sensor("force", FORCE_SENSOR)


def mule_ports(lift=True, claw=True, distance=True, color=True, lift_stops=True):
    """MULE wiring from 03-HUB-MULE §3: A/B wheels, C lift, D claw, sensors on E/F."""
    ports = {
        Port.A: MotorModel(LARGE_MOTOR),
        Port.B: MotorModel(LARGE_MOTOR),
    }
    if lift:
        lo, hi = (0, 110) if lift_stops else (None, None)
        ports[Port.C] = MotorModel(MEDIUM_MOTOR, lo=lo, hi=hi, phys=40)
    if claw:
        ports[Port.D] = MotorModel(MEDIUM_MOTOR, lo=0, hi=90, phys=30)
    if distance:
        ports[Port.E] = distance_sensor()
    if color:
        ports[Port.F] = color_sensor()
    return ports


# ---------------------------------------------------------------- arena


@dataclass
class Crate:
    x: float
    y: float
    size: float = 60.0
    grip_angle: float = 55.0  # claw angle (physical) where the jaws meet the crate
    held: bool = False
    rel: tuple[float, float] | None = None  # position in the robot frame while held

    def segments(self):
        h = self.size / 2
        c = [
            (self.x - h, self.y - h),
            (self.x + h, self.y - h),
            (self.x + h, self.y + h),
            (self.x - h, self.y + h),
        ]
        return [(c[i], c[(i + 1) % 4]) for i in range(4)]


@dataclass
class Floor:
    """Floor map for the colour sensor: base colour, black line polylines, colour patches."""

    base: Color = field(default_factory=lambda: Color.WHITE)
    base_reflection: int = 90
    lines: list = field(default_factory=list)  # (points, width_mm)
    patches: list = field(default_factory=list)  # (x1, y1, x2, y2, color, reflection)

    def add_line(self, points, width=20.0):
        self.lines.append((list(points), width))

    def add_patch(self, x1, y1, x2, y2, color, reflection=40):
        self.patches.append((min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2), color, reflection))

    def sample(self, x, y):
        """Return (color, reflection 0-100) at a floor point."""
        for x1, y1, x2, y2, color, refl in self.patches:
            if x1 <= x <= x2 and y1 <= y <= y2:
                return color, refl
        best = None
        for points, width in self.lines:
            for a, b in zip(points, points[1:], strict=False):
                d = _point_segment_distance(x, y, a, b)
                edge = d - width / 2
                if best is None or edge < best:
                    best = edge
        if best is None:
            return self.base, self.base_reflection
        # 10 % on the line, 90 % on white, linear over a 16 mm band centred on the edge.
        r = 10 + (self.base_reflection - 10) * max(0.0, min(1.0, (best + 8) / 16))
        return (Color.BLACK if r < 50 else self.base), int(round(r))


def _point_segment_distance(px, py, a, b):
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def _ray_segment(ox, oy, dx, dy, a, b):
    """Distance along the unit ray (ox,oy)+t(dx,dy) to segment a-b, or None."""
    ax, ay = a
    bx, by = b
    ex, ey = bx - ax, by - ay
    den = dx * ey - dy * ex
    if abs(den) < 1e-12:
        return None
    t = ((ax - ox) * ey - (ay - oy) * ex) / den
    u = ((ax - ox) * dy - (ay - oy) * dx) / den
    if t >= 0 and 0 <= u <= 1:
        return t
    return None


# ---------------------------------------------------------------- world


class World:
    """Fake clock, robot, arena, ports, host link and stdin/stdout for one scenario."""

    JAW_NEAR = 250.0  # crate centre this far ahead of the axle can be gripped (cage: 288)…
    JAW_FAR = 320.0  # …up to this far,
    JAW_HALF = 40.0  # …and this far either side.

    def __init__(self, ports=None, wheel_diameter=88.0, axle_track=144.0, dt=5):
        self.t = 0
        self.dt = dt
        self.until = None
        self.pose = [0.0, 0.0, 0.0]  # x, y, heading (deg, clockwise +, unwrapped)
        self.wheel_diameter = wheel_diameter
        self.axle_track = axle_track
        self.ports = mule_ports() if ports is None else ports
        self.left_port, self.right_port, self.claw_port = Port.A, Port.B, Port.D
        # Physical sign that makes each wheel roll the robot forward (mirror-mounted motors).
        self.wheel_forward = (-1, 1)
        self.walls = []
        self.crates = []
        self.floor = Floor()
        self.host_ble = False
        self.host_usb = False
        self.tilt = (0, 0)
        self.pressed = set()
        self.voltage = 8000
        self.light = None
        self.display = None
        self.beeps = []
        self.stdout = []  # (t, line)
        self.controllers = []
        self._stdin = deque()
        self._sends = []  # (t, bytes)
        self._events = []  # (t, fn)
        self._pokes = 0

    # ---- activation (mock modules find the world through world.get())
    def activate(self):
        _local.current = self
        return self

    def deactivate(self):
        if getattr(_local, "current", None) is self:
            _local.current = None

    def __enter__(self):
        return self.activate()

    def __exit__(self, *exc):
        self.deactivate()

    # ---- arena builders
    def add_walls(self, half=1500.0):
        """Square arena of side 2*half centred on the origin."""
        h = half
        c = [(-h, -h), (h, -h), (h, h), (-h, h)]
        self.walls += [(c[i], c[(i + 1) % 4]) for i in range(4)]
        return self

    def add_wall(self, a, b):
        self.walls.append((a, b))
        return self

    def add_crate(self, x, y, **kw):
        crate = Crate(x, y, **kw)
        self.crates.append(crate)
        return crate

    # ---- scripting
    def at(self, t, fn):
        self._events.append((t, fn))
        self._events.sort(key=lambda e: e[0])
        return self

    def send(self, t, data):
        if isinstance(data, str):
            data = data.encode()
        self._sends.append((t, data))
        self._sends.sort(key=lambda e: e[0])
        return self

    def fire_due(self):
        while self._events and self._events[0][0] <= self.t:
            _, fn = self._events.pop(0)
            fn(self)
        while self._sends and self._sends[0][0] <= self.t:
            _, data = self._sends.pop(0)
            self._stdin.extend(data)

    # ---- program-facing hooks
    def poke(self):
        self._pokes += 1
        if self._pokes > 200_000:
            raise SimHang("program polls without wait() at t=%d ms" % self.t)

    def read_byte(self, last=False):
        self.poke()
        if not self._stdin:
            return None
        if last:
            b = self._stdin[-1]
            self._stdin.clear()
            return b
        return self._stdin.popleft()

    def device(self, port):
        dev = self.ports.get(port)
        if dev is None:
            raise OSError(errno.ENODEV, "no device on %s" % port)
        return dev

    def motor(self, port):
        dev = self.device(port)
        if not isinstance(dev, MotorModel):
            raise OSError(errno.ENODEV, "%s is not a motor" % port)
        return dev

    def sensor(self, port, kind):
        dev = self.device(port)
        if not isinstance(dev, Sensor) or dev.kind != kind:
            raise OSError(errno.ENODEV, "%s is not a %s sensor" % (port, kind))
        return dev

    def host_connected(self):
        return self.host_ble or self.host_usb

    # ---- time
    def advance(self, ms):
        end = self.t + ms
        while self.t < end:
            self._step(min(self.dt, end - self.t))

    def _step(self, dt_ms):
        self._pokes = 0
        for c in list(self.controllers):
            c.tick(dt_ms)
        self._update_claw_block()
        for dev in self.ports.values():
            if isinstance(dev, MotorModel):
                dev.step(dt_ms)
        self._move_robot(dt_ms)
        self._update_held_crates()
        self.t += dt_ms
        self.fire_due()
        if self.until is not None and self.t >= self.until:
            raise SimDone()

    # ---- physics
    def _wheel_mm_s(self, port, sign):
        m = self.ports.get(port)
        if not isinstance(m, MotorModel):
            return 0.0
        return sign * m.vel / 360.0 * math.pi * self.wheel_diameter

    def _move_robot(self, dt_ms):
        dt = dt_ms / 1000.0
        vl = self._wheel_mm_s(self.left_port, self.wheel_forward[0])
        vr = self._wheel_mm_s(self.right_port, self.wheel_forward[1])
        v = (vl + vr) / 2
        w = math.degrees((vl - vr) / self.axle_track)  # clockwise positive
        x, y, h = self.pose
        h_mid = math.radians(h + w * dt / 2)
        self.pose = [x + v * dt * math.cos(h_mid), y + v * dt * math.sin(h_mid), h + w * dt]

    def to_world(self, fx, fy):
        """Robot-frame point (forward, right) → world coordinates."""
        x, y, h = self.pose
        c, s = math.cos(math.radians(h)), math.sin(math.radians(h))
        return x + fx * c - fy * s, y + fx * s + fy * c

    def to_robot(self, wx, wy):
        x, y, h = self.pose
        c, s = math.cos(math.radians(h)), math.sin(math.radians(h))
        dx, dy = wx - x, wy - y
        return dx * c + dy * s, -dx * s + dy * c

    def _crate_in_jaws(self):
        for crate in self.crates:
            if crate.held:
                return crate
            fx, fy = self.to_robot(crate.x, crate.y)
            if self.JAW_NEAR <= fx <= self.JAW_FAR and abs(fy) <= self.JAW_HALF:
                return crate
        return None

    def _update_claw_block(self):
        claw = self.ports.get(self.claw_port)
        if not isinstance(claw, MotorModel):
            return
        crate = self._crate_in_jaws()
        claw.block_hi = crate.grip_angle if crate else None

    def _update_held_crates(self):
        claw = self.ports.get(self.claw_port)
        closing_on = None
        if isinstance(claw, MotorModel):
            crate = self._crate_in_jaws()
            if crate and claw.phys >= crate.grip_angle - 0.5:
                closing_on = crate
        for crate in self.crates:
            if crate is closing_on and not crate.held:
                crate.held = True
                crate.rel = self.to_robot(crate.x, crate.y)
            elif crate.held and crate is not closing_on:
                crate.held = False  # jaws opened: crate stays where it is
                crate.rel = None
            if crate.held:
                crate.x, crate.y = self.to_world(*crate.rel)

    # ---- sensors
    def raycast(self, ox, oy):
        """Distance from a robot-frame mount point straight ahead to the nearest wall/crate."""
        sx, sy = self.to_world(ox, oy)
        h = math.radians(self.pose[2])
        dx, dy = math.cos(h), math.sin(h)
        best = None
        segs = list(self.walls)
        for crate in self.crates:
            segs += crate.segments()
        for a, b in segs:
            t = _ray_segment(sx, sy, dx, dy, a, b)
            if t is not None and (best is None or t < best):
                best = t
        return best

    def sensor_x(self, sensor):
        """A sensor's mount x; one on the arm follows the lift motor's physical angle."""
        if not sensor.on_arm:
            return sensor.ox
        lift = self.ports.get(Port.C)
        angle = lift.phys if isinstance(lift, MotorModel) else 0.0
        return distance_mount(arm_deg(angle))[0]

    def ultrasonic(self, sensor):
        d = self.raycast(self.sensor_x(sensor), sensor.oy)
        if d is None or d > 2000 or d < 40:
            return 2000  # the real sensor's "no valid reading"
        return int(round(d))

    def floor_at(self, sensor):
        return self.floor.sample(*self.to_world(sensor.ox, sensor.oy))

    def moving(self):
        return any(
            isinstance(self.ports.get(p), MotorModel) and abs(self.ports[p].vel) > 1
            for p in (self.left_port, self.right_port)
        )


# ---------------------------------------------------------------- arenas


def empty_arena(**kw):
    return World(**kw).add_walls()


def arena_with_crate(x, y, **kw):
    w = empty_arena(**kw)
    w.add_crate(x, y)
    return w
