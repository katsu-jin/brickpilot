"""Mock of pybricks.pupdevices: Motor, ColorSensor, UltrasonicSensor, ForceSensor."""

import world as _world
from pybricks.parameters import Direction, Stop


def _clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


class Motor:
    def __init__(
        self,
        port,
        positive_direction=Direction.CLOCKWISE,
        gears=None,
        reset_angle=True,
        profile=None,
    ):
        self._w = _world.get()
        self._m = self._w.motor(port)  # OSError(ENODEV) if empty or not a motor
        self._s = -1 if positive_direction is Direction.COUNTERCLOCKWISE else 1
        self._off = 0.0
        if reset_angle:
            self.reset_angle()

    # program frame ↔ physical frame
    def _to_phys(self, a):
        return self._s * (a + self._off)

    def angle(self):
        self._w.poke()
        return int(round(self._s * self._m.phys - self._off))

    def reset_angle(self, angle=None):
        if angle is None:  # absolute encoder position, -180..179
            angle = ((self._s * self._m.phys + 180) % 360) - 180
        self._off = self._s * self._m.phys - angle

    def speed(self, window=None):
        self._w.poke()
        return int(round(self._s * self._m.vel))

    def load(self):
        return 150 * self._s if self._m.blocked else 0

    def stalled(self):
        self._w.poke()
        return self._m.stalled()

    def done(self):
        self._w.poke()
        return self._m.done

    def stop(self):
        self._m.command("coast")

    def brake(self):
        self._m.command("brake")

    def hold(self):
        self._m.command("hold", target=self._m.phys)

    def run(self, speed):
        self._m.command("run", speed=self._s * speed)

    def dc(self, duty):
        self._m.command("dc", duty=self._s * _clamp(duty, -100, 100))

    def run_target(self, speed, target_angle, then=Stop.HOLD, wait=True):
        self._m.command("target", speed=abs(speed), target=self._to_phys(target_angle), then=then)
        if wait:
            self._wait()

    def run_angle(self, speed, rotation_angle, then=Stop.HOLD, wait=True):
        sign = (1 if speed >= 0 else -1) * (1 if rotation_angle >= 0 else -1)
        self.run_target(speed, self.angle() + sign * abs(rotation_angle), then, wait)

    def run_until_stalled(self, speed, then=Stop.COAST, duty_limit=None):
        self._m.command("run", speed=self._s * speed)
        while not self._m.stalled():
            self._w.advance(self._w.dt)
        {Stop.HOLD: self.hold, Stop.BRAKE: self.brake}.get(then, self.stop)()
        return self.angle()

    def track_target(self, target_angle):
        self._m.command("track", target=self._to_phys(target_angle))

    def _wait(self):
        while not self._m.done and not self._m.stalled():
            self._w.advance(self._w.dt)


class _Lights:
    def __init__(self):
        self.level = 0

    def on(self, brightness=100):
        self.level = brightness

    def off(self):
        self.level = 0


class UltrasonicSensor:
    def __init__(self, port):
        self._w = _world.get()
        self._s = self._w.sensor(port, "distance")
        self.lights = _Lights()

    def distance(self):
        self._w.poke()
        return self._w.ultrasonic(self._s)

    def presence(self):
        return False


class ColorSensor:
    def __init__(self, port):
        self._w = _world.get()
        self._s = self._w.sensor(port, "color")
        self.lights = _Lights()
        self._detectable = None

    def color(self, surface=True):
        self._w.poke()
        return self._w.floor_at(self._s)[0]

    def reflection(self):
        self._w.poke()
        return self._w.floor_at(self._s)[1]

    def ambient(self):
        return 10

    def hsv(self, surface=True):
        return self.color(surface)

    def detectable_colors(self, colors=None):
        if colors is None:
            return self._detectable
        self._detectable = tuple(colors)


class ForceSensor:
    def __init__(self, port):
        self._w = _world.get()
        self._s = self._w.sensor(port, "force")

    def force(self):
        return 0.0

    def distance(self):
        return 0.0

    def pressed(self, force=3):
        return False

    def touched(self):
        return False
