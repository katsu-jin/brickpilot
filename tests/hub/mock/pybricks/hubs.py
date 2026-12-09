"""Mock of pybricks.hubs.PrimeHub. Every reading comes from, and every output goes to, the World."""

import world as _world
from pybricks.parameters import Axis, Button, Side


class _IMU:
    def __init__(self, w):
        self._w = w
        self._h0 = w.pose[2]

    def tilt(self):
        p, r = self._w.tilt
        return int(p), int(r)

    def heading(self):
        self._w.poke()
        return self._w.pose[2] - self._h0

    def reset_heading(self, angle):
        self._h0 = self._w.pose[2] - angle

    def ready(self):
        return True

    def stationary(self):
        return not self._w.moving()

    def up(self):
        return Side.TOP


class _Battery:
    def __init__(self, w):
        self._w = w

    def voltage(self):
        return int(self._w.voltage)

    def current(self):
        return 100


class _Light:
    def __init__(self, w):
        self._w = w

    def on(self, color):
        self._w.light = ("on", color)

    def off(self):
        self._w.light = ("off", None)

    def blink(self, color, durations):
        self._w.light = ("blink", color)

    def animate(self, colors, interval):
        self._w.light = ("animate", tuple(colors))


class _Display:
    def __init__(self, w):
        self._w = w

    def char(self, char):
        self._w.display = ("char", char)

    def text(self, text, on=500, off=50):
        self._w.display = ("text", text)
        self._w.advance((on + off) * len(text))  # blocking on the real hub too

    def number(self, number):
        self._w.display = ("number", number)

    def icon(self, icon):
        self._w.display = ("icon", icon)

    def pixel(self, row, column, brightness=100):
        self._w.display = ("pixel", row, column, brightness)

    def off(self):
        self._w.display = None

    def orientation(self, up):
        pass


class _Speaker:
    def __init__(self, w):
        self._w = w

    def beep(self, frequency=500, duration=100):
        self._w.beeps.append((self._w.t, frequency, duration))
        self._w.advance(duration)  # blocks for `duration` ms

    def volume(self, volume=None):
        return 100 if volume is None else None


class _Buttons:
    def __init__(self, w):
        self._w = w

    def pressed(self):
        return set(self._w.pressed)


class _System:
    def __init__(self, w):
        self._w = w
        self.stop_button = Button.CENTER

    def info(self):
        return {
            "name": "MULE",
            "reset_reason": 0,
            "host_connected_ble": self._w.host_ble,
            "host_connected_usb": self._w.host_usb,
            "program_start_type": 2,
            "program_id": 0,
        }

    def name(self):
        return "MULE"

    def set_stop_button(self, button):
        self.stop_button = button


class PrimeHub:
    def __init__(self, top_side=Axis.Z, front_side=Axis.X, broadcast_channel=None,
                 observe_channels=()):
        w = _world.get()
        self.top_side = top_side
        self.front_side = front_side
        self.imu = _IMU(w)
        self.battery = _Battery(w)
        self.light = _Light(w)
        self.display = _Display(w)
        self.speaker = _Speaker(w)
        self.buttons = _Buttons(w)
        self.system = _System(w)
