"""Mock of pybricks.tools. Everything runs on the World's fake clock."""

import builtins as _builtins

import world as _world


def wait(time):
    _world.get().advance(int(time))


class StopWatch:
    def __init__(self):
        w = _world.get()
        self._t0 = w.t
        self._paused_at = None

    def time(self):
        w = _world.get()
        w.poke()
        now = self._paused_at if self._paused_at is not None else w.t
        return int(now - self._t0)

    def pause(self):
        if self._paused_at is None:
            self._paused_at = _world.get().t

    def resume(self):
        if self._paused_at is not None:
            self._t0 += _world.get().t - self._paused_at
            self._paused_at = None

    def reset(self):
        w = _world.get()
        self._t0 = w.t
        if self._paused_at is not None:
            self._paused_at = w.t


def read_input_byte(last=False, chr=False):
    b = _world.get().read_byte(last)
    if b is None or not chr:
        return b
    return _builtins.chr(b)
