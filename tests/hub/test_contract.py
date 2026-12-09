"""Contract scenarios (08-TESTING §4) against the real hub program. tests/contract/*.jsonl are MULE's;
tests/contract/builds/*.jsonl are the SP1 baseline that every build in hub/dist/ must pass (T8.4). app/tests/contract.test.ts runs the
same files against VirtualMule. Scenario time 0 = the program is ready (here: BOOT, after calibration).

Steps, in order:
  {"world": {"walls": "arena3m", "crates": [[x, y]], "segments": [[x1, y1, x2, y2]],
             "lines": [{"points": [[x, y], ...], "width": mm}],
             "patches": [{"box": [x1, y1, x2, y2], "color": "GREEN", "r": 40}]}}
  {"pending": "hub T6.1"}   the hub program can't pass this file yet: strict xfail here (VirtualMule runs it)
  {"at": t, "host": true|false} | {"at": t, "tilt": [p, q]} | {"at": t, "send": "line"[, "every": ms, "until": t]}
  {"expect": regex, "within": ms}   a matching line in [ref, ref + within]; ref becomes its time
  {"absent": regex, "within": ms}   no matching line in [ref, ref + within]
ref = the latest of the last `at` time and the last matched line's time.
"""

import json
import re
from pathlib import Path

import pytest
from hubsim import ROOT, HubSim
from mule_util import BOOT
from pybricks.parameters import Color
from world import World

CONTRACT = Path(__file__).resolve().parents[1] / "contract"
FILES = sorted(CONTRACT.glob("*.jsonl"))
BASELINE = sorted((CONTRACT / "builds").glob("*.jsonl"))
PROGRAMS = sorted((ROOT / "hub" / "dist").glob("*.py"))


KEYS = {"world", "pending", "at", "host", "tilt", "send", "every", "until", "expect", "absent", "within"}


def load(path):
    """Parses a scenario; an unknown key (a typo such as "expct") fails instead of silently passing."""
    steps = [json.loads(s) for s in path.read_text().splitlines() if s.strip()]
    for n, s in enumerate(steps):
        bad = set(s) - KEYS
        assert not bad, "%s step %d: unknown key(s) %s" % (path.name, n, sorted(bad))
        assert ("expect" in s or "absent" in s) <= ("within" in s), "%s step %d: needs within" % (path.name, n)
    return steps


def make_world(spec):
    w = World()
    if spec.get("walls") == "arena3m":
        w.add_walls(1500.0)
    for x1, y1, x2, y2 in spec.get("segments", []):
        w.add_wall((x1, y1), (x2, y2))
    for x, y in spec.get("crates", []):
        w.add_crate(x, y)
    for ln in spec.get("lines", []):
        w.floor.add_line([tuple(p) for p in ln["points"]], ln.get("width", 20))
    for p in spec.get("patches", []):
        w.floor.add_patch(*p["box"], getattr(Color, p["color"]), p.get("r", 40))
    return w


def check(steps, lines):
    """lines: [(t, text)] with t in scenario time. Returns None or a failure message."""
    ref, idx = 0, 0
    for n, step in enumerate(steps):
        if "at" in step:
            ref = max(ref, step["at"])
        elif "expect" in step or "absent" in step:
            rx = re.compile(step.get("expect") or step["absent"])
            hi = ref + step["within"]
            hits = [i for i in range(idx, len(lines)) if ref <= lines[i][0] <= hi and rx.search(lines[i][1])]
            if "expect" in step:
                if not hits:
                    return "step %d: no %r in [%d, %d]" % (n, rx.pattern, ref, hi)
                idx = hits[0] + 1
                ref = lines[hits[0]][0]
            elif hits:
                return "step %d: unexpected %r at %d" % (n, lines[hits[0]][1], lines[hits[0]][0])
    return None


def end_time(steps):
    last_at = max((s.get("until", s["at"]) for s in steps if "at" in s), default=0)
    return last_at + sum(s.get("within", 0) for s in steps) + 100


def param(path, program=None):
    """A file with a {"pending": why} step is a strict xfail: once the hub passes it, remove the step."""
    why = next((s["pending"] for s in load(path) if "pending" in s), None)
    args = (path,) if program is None else (path, program)
    pid = path.stem if program is None else "%s-%s" % (program.stem, path.stem)
    if why is None:
        return pytest.param(*args, id=pid)
    return pytest.param(*args, id=pid, marks=pytest.mark.xfail(strict=True, reason="pending: " + why))


@pytest.mark.parametrize("path", [param(p) for p in FILES])
def test_contract(path):
    run_scenario(path)


@pytest.mark.parametrize("path,program", [param(p, prog) for prog in PROGRAMS for p in BASELINE])
def test_baseline(path, program):
    run_scenario(path, program)


def test_baseline_covers_every_build():
    assert len(BASELINE) >= 5
    assert {p.stem for p in PROGRAMS} >= {"mule", "echo"}


def run_scenario(path, program=None):
    """Runs one scenario file on `program` (default hub/dist/mule.py). Every program gets BOOT ms to
    start (MULE calibrates); a build that is ready sooner simply waits for the host."""
    steps = load(path)
    world = next((s["world"] for s in steps if "world" in s), {"walls": "arena3m"})
    sim = HubSim(world=make_world(world)) if program is None else HubSim(world=make_world(world), program=program)
    for s in steps:
        if "at" not in s:
            continue
        t = BOOT + s["at"]
        if "host" in s:
            sim.at(t, host=s["host"])
        if "tilt" in s:
            sim.at(t, tilt=s["tilt"])
        if "send" in s:
            every = s.get("every")
            if every:
                for tt in range(s["at"], s["until"], every):
                    sim.at(BOOT + tt, send=s["send"])
            else:
                sim.at(t, send=s["send"])
    out = sim.run(until_ms=BOOT + end_time(steps))
    lines = [(ln.t - BOOT, ln.raw) for ln in out.lines]
    msg = check(steps, lines)
    assert msg is None, msg + "\n" + "\n".join("%6d %s" % ln for ln in lines if ln[0] >= 0)
