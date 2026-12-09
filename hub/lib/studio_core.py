# studio_core.py — shared by every Brickpilot build (Pybricks MicroPython)
# Rules (03-HUB-MULE §2): no f-strings, umath not math, no async, never block.
from pybricks.tools import read_input_byte

MAX_LINE = 48


def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


class LineReader:
    """Non-blocking stdin → lines. Call poll() every tick."""

    def __init__(self, on_line, on_error):
        self.buf = bytearray()
        self.on_line = on_line
        self.on_error = on_error
        self.too_long = False
        self.last_rx = 0

    def poll(self, now, budget=256):
        got = False
        while budget > 0:
            b = read_input_byte()
            if b is None:
                break
            budget -= 1
            got = True
            if b == 10:  # '\n'
                if self.too_long:
                    self.on_error("line_too_long", "")
                elif len(self.buf) > 0:
                    try:
                        s = bytes(self.buf).decode()
                    except Exception:  # not UTF-8: report it, never crash the loop
                        s = None
                        self.on_error("bad_bytes", "")
                    if s is not None:
                        self.on_line(s)
                self.buf = bytearray()
                self.too_long = False
            elif b == 13:  # '\r'
                pass
            elif len(self.buf) >= MAX_LINE:
                self.too_long = True
            else:
                self.buf.append(b)
        if got:
            self.last_rx = now
        return got


class Tx:
    """stdout writer that only talks when a host is listening."""

    def __init__(self, hub):
        self.hub = hub
        self.connected = False
        self.next_check = 0

    def update(self, now, force=False):
        """Returns +1 on connect, -1 on disconnect, 0 otherwise. Polls every 250 ms unless forced."""
        if now < self.next_check and not force:
            return 0
        self.next_check = now + 250
        was = self.connected
        try:
            info = self.hub.system.info()
            self.connected = bool(info.get("host_connected_ble", False)) or bool(
                info.get("host_connected_usb", False)
            )
        except Exception:
            self.connected = True  # unknown firmware: assume someone listens
        if self.connected and not was:
            return 1
        if was and not self.connected:
            return -1
        return 0

    def line(self, s):
        if self.connected:
            print(s)


class StallDetector:
    """True once |speed| stays below `speed` deg/s for `ms` milliseconds."""

    def __init__(self, speed, ms):
        self.speed = speed
        self.ms = ms
        self.t0 = -1

    def reset(self):
        self.t0 = -1

    def update(self, now, motor_speed):
        if abs(motor_speed) < self.speed:
            if self.t0 < 0:
                self.t0 = now
            return now - self.t0 >= self.ms
        self.t0 = -1
        return False


class Timer:
    """Deadline on the ms clock. start(now, ms), then poll expired(now)."""

    def __init__(self):
        self.t0 = 0
        self.t_end = -1

    def start(self, now, ms):
        self.t0 = now
        self.t_end = now + ms

    def stop(self):
        self.t_end = -1

    def active(self):
        return self.t_end >= 0

    def expired(self, now):
        return self.t_end >= 0 and now >= self.t_end

    def elapsed(self, now):
        return now - self.t0


class PD:
    """Proportional-derivative controller. Gains are plain attributes so config can retune them."""

    def __init__(self, kp, kd):
        self.kp = kp
        self.kd = kd
        self.prev = None

    def reset(self):
        self.prev = None

    def update(self, err, dt_s):
        d = 0
        if self.prev is not None and dt_s > 0:
            d = (err - self.prev) / dt_s
        self.prev = err
        return self.kp * err + self.kd * d


def parse_int(tok, lo, hi):
    """int(tok) clamped, or None if not a number."""
    try:
        return clamp(int(tok), lo, hi)
    except ValueError:
        return None
