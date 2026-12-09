"""Mock of pybricks.robotics.DriveBase. Drives the two wheel motors; the World moves the robot."""

import math

import world as _world
from pybricks.parameters import Stop


class DriveBase:
    def __init__(self, left_motor, right_motor, wheel_diameter, axle_track):
        self._w = _world.get()
        self.l = left_motor
        self.r = right_motor
        self.wheel_diameter = wheel_diameter
        self.axle_track = axle_track
        self._gyro = False
        self._mode = "idle"
        self._target = 0.0
        self._then = Stop.HOLD
        self._done = True
        self._straight_speed = 300.0
        self._straight_accel = 750.0
        self._turn_rate = 180.0
        self._turn_accel = 720.0
        self.reset()
        self._w.controllers.append(self)

    # ---- measurements
    def _mm(self, deg):
        return deg / 360.0 * math.pi * self.wheel_diameter

    def _wheels_mm(self):
        return self._mm(self.l.angle() - self._l0), self._mm(self.r.angle() - self._r0)

    def _distance_f(self):
        dl, dr = self._wheels_mm()
        return (dl + dr) / 2 + self._d0

    def _angle_f(self):
        if self._gyro:
            return self._w.pose[2] - self._h0
        dl, dr = self._wheels_mm()
        return math.degrees((dl - dr) / self.axle_track) + self._a0

    def distance(self):
        return int(round(self._distance_f()))

    def angle(self):
        return int(round(self._angle_f()))

    def state(self):
        vl = self._mm(self.l.speed())
        vr = self._mm(self.r.speed())
        return (
            self.distance(),
            int(round((vl + vr) / 2)),
            self.angle(),
            int(round(math.degrees((vl - vr) / self.axle_track))),
        )

    def reset(self, distance=0, angle=0):
        self._l0 = self.l.angle()
        self._r0 = self.r.angle()
        self._d0 = distance
        self._a0 = angle
        self._h0 = self._w.pose[2] - angle

    def use_gyro(self, use_gyro):
        h = self._angle_f()  # keep angle() continuous across the switch
        self._gyro = bool(use_gyro)
        if self._gyro:
            self._h0 = self._w.pose[2] - h
        else:
            self._a0 = 0
            self._a0 = h - self._angle_f()

    def settings(
        self, straight_speed=None, straight_acceleration=None, turn_rate=None, turn_acceleration=None
    ):
        if straight_speed is None and straight_acceleration is None and turn_rate is None and (
            turn_acceleration is None
        ):
            return (
                self._straight_speed,
                self._straight_accel,
                self._turn_rate,
                self._turn_accel,
            )
        if straight_speed is not None:
            self._straight_speed = float(straight_speed)
        if straight_acceleration is not None:
            self._straight_accel = float(straight_acceleration)
        if turn_rate is not None:
            self._turn_rate = float(turn_rate)
        if turn_acceleration is not None:
            self._turn_accel = float(turn_acceleration)

    # ---- motion
    def _set(self, speed, turn_rate):
        delta = math.radians(turn_rate) * self.axle_track / 2
        k = 360.0 / (math.pi * self.wheel_diameter)
        self.l.run((speed + delta) * k)
        self.r.run((speed - delta) * k)

    def drive(self, speed, turn_rate):
        self._mode = "drive"
        self._done = True
        self._set(speed, turn_rate)

    def straight(self, distance, then=Stop.HOLD, wait=True):
        self._start("straight", self._distance_f() + distance, then, wait)

    def turn(self, angle, then=Stop.HOLD, wait=True, absolute=False):
        target = angle if absolute else self._angle_f() + angle
        self._start("turn", target, then, wait)

    def _start(self, mode, target, then, wait):
        self._mode = mode
        self._target = float(target)
        self._then = then
        self._done = False
        if wait:
            while not self._done:
                self._w.advance(self._w.dt)

    def tick(self, dt_ms):
        if self._mode not in ("straight", "turn"):
            return
        dt = dt_ms / 1000.0
        if self._mode == "straight":
            rem = self._target - self._distance_f()
            if abs(rem) < 1:
                return self._finish()
            v = math.copysign(min(self._straight_speed, abs(rem) / dt), rem)
            self._set(v, 0)
        else:
            rem = self._target - self._angle_f()
            if abs(rem) < 0.5:
                return self._finish()
            w = math.copysign(min(self._turn_rate, abs(rem) / dt), rem)
            self._set(0, w)

    def _finish(self):
        self._mode = "idle"
        self._done = True
        {Stop.HOLD: self.hold, Stop.BRAKE: self._brake_motors}.get(self._then, self._coast)()

    def _coast(self):
        self.l.stop()
        self.r.stop()

    def _brake_motors(self):
        self.l.brake()
        self.r.brake()

    def stop(self):
        self._mode = "idle"
        self._done = True
        self._coast()

    def brake(self):
        self._mode = "idle"
        self._done = True
        self._brake_motors()

    def hold(self):
        self._mode = "idle"
        self._done = True
        self.l.hold()
        self.r.hold()

    def done(self):
        self._w.poke()
        return self._done

    def stalled(self):
        return self.l.stalled() or self.r.stalled()
