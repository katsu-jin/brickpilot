"""HubSim: run a real hub program (by default hub/dist/mule.py) against the Pybricks mock.

    sim = HubSim(world=arena_with_crate(x=400, y=0))
    sim.at(0, host=True).at(50, send="?").at(100, send="C hz 10")
    out = sim.run(until_ms=30_000)
    assert out.event("READY", build="MULE")
"""

from __future__ import annotations

import runpy
from dataclasses import dataclass, field
from pathlib import Path

from world import SimDone, World

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "hub" / "dist" / "mule.py"


@dataclass
class Line:
    t: int
    raw: str
    kind: str  # first token: E, T, I, K, R, #
    name: str | None = None  # E lines: the event name
    kv: dict = field(default_factory=dict)


def parse_line(t: int, raw: str) -> Line:
    toks = raw.split()
    kind = toks[0] if toks else ""
    name = None
    if kind == "E" and len(toks) > 1 and "=" not in toks[1]:
        name = toks[1]
    kv = dict(tok.split("=", 1) for tok in toks[1:] if "=" in tok)
    return Line(t, raw, kind, name, kv)


class Output:
    def __init__(self, world: World, exited: bool):
        self.world = world
        self.exited = exited
        self.t_end = world.t
        self.lines = [parse_line(t, s) for t, s in world.stdout]

    @property
    def raw(self) -> list[str]:
        return [ln.raw for ln in self.lines]

    def of(self, kind: str) -> list[Line]:
        return [ln for ln in self.lines if ln.kind == kind]

    def events(self, name: str | None = None, /, **kv) -> list[Line]:
        return [
            ln
            for ln in self.of("E")
            if (name is None or ln.name == name)
            and all(ln.kv.get(k) == str(v) for k, v in kv.items())
        ]

    def event(self, name: str, /, **kv) -> Line | None:
        found = self.events(name, **kv)
        return found[0] if found else None

    def last_T(self) -> dict:  # noqa: N802 (T is the SP1 line type)
        ts = self.of("T")
        return ts[-1].kv if ts else {}


class HubSim:
    def __init__(self, world: World | None = None, program: Path | str = DIST):
        self.world = world if world is not None else World()
        self.program = Path(program)

    def at(self, t, host=None, send=None, tilt=None, press=None, release=None, voltage=None,
           do=None):
        """Schedule changes at time t (ms). `send` gets a trailing newline if it has none."""
        w = self.world
        if host is not None:
            w.at(t, lambda w: setattr(w, "host_ble", bool(host)))
        if send is not None:
            w.send(t, send if send.endswith("\n") else send + "\n")
        if tilt is not None:
            w.at(t, lambda w: setattr(w, "tilt", tuple(tilt)))
        if press is not None:
            w.at(t, lambda w: w.pressed.add(press))
        if release is not None:
            w.at(t, lambda w: w.pressed.discard(release))
        if voltage is not None:
            w.at(t, lambda w: setattr(w, "voltage", voltage))
        if do is not None:
            w.at(t, do)
        return self

    def run(self, until_ms: int) -> Output:
        w = self.world
        w.until = until_ms

        def capture(*args, sep=" ", end="\n", file=None, flush=False):
            w.stdout.append((w.t, sep.join(str(a) for a in args)))

        exited = False
        w.activate()
        try:
            w.fire_due()
            runpy.run_path(str(self.program), init_globals={"print": capture},
                           run_name="__main__")
        except SimDone:
            pass
        except SystemExit:
            exited = True
        finally:
            w.deactivate()
        return Output(w, exited)
