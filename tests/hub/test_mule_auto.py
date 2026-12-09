"""T6.1: hub behaviours PICK, DROP, LINE, SCAN, HOME, FETCH + offline buttons (03-HUB-MULE §7-8).

H-16…H-23 and H-28 (08-TESTING §2), the same shapes as VirtualMule's (app/tests/virtualMule.t62.test.ts).
"""

import math

from mule_util import BOOT, sim
from pybricks.parameters import Button, Color
from world import empty_arena

DEMO_LOOP = [
    (1000, -600), (1000, 600), (600, 1000), (-600, 1000), (-1000, 600),
    (-1000, -600), (-600, -1000), (600, -1000), (1000, -600),
]  # fmt: skip


def crate_at(x, y):
    w = empty_arena()
    w.add_crate(x, y)
    return w


def scenario(world, *steps, host=True):
    s = sim(world, host=host)
    if host:
        s.at(BOOT, send="C hz 10")
    for dt, step in steps:
        if callable(step):
            s.at(BOOT + dt, do=step)
        elif isinstance(step, dict):
            s.at(BOOT + dt, **step)
        else:
            s.at(BOOT + dt, send=step)
    return s


def done(out, name):
    for ln in out.of("E"):
        if ln.name in ("AUTO_DONE", "AUTO_FAIL") and ln.kv.get("name") == name:
            return ln
    return None


def test_h16_pick_straight():
    w = crate_at(400, 0)
    out = scenario(w, (100, "A PICK")).run(until_ms=BOOT + 25000)
    ev = done(out, "PICK")
    assert ev is not None and ev.name == "AUTO_DONE", out.raw[-20:]
    assert w.crates[0].held
    t = out.last_T()
    assert t["m"] == "MAN" and t["a"] == "-" and t["g"] == "HOLD"
    assert abs(int(t["lp"]) - 35) <= 3
    steps = {ln.kv.get("st") for ln in out.of("T") if ln.kv.get("a") == "PICK"}
    assert {"APPROACH", "GRAB", "LIFT"} <= steps


def test_h17_pick_sweeps_to_a_crate_30_degrees_right():
    r = math.radians(30)
    w = crate_at(350 * math.cos(r), 350 * math.sin(r))
    w.pose[2] = -30.0  # facing 60° left of it: LOOK misses, SWEEP must find it
    out = scenario(w, (100, "A PICK")).run(until_ms=BOOT + 25000)
    ev = done(out, "PICK")
    assert ev is not None and ev.name == "AUTO_DONE", out.raw[-20:]
    assert w.crates[0].held


def test_h18_pick_nothing():
    out = scenario(empty_arena(), (100, "A PICK")).run(until_ms=BOOT + 25000)
    ev = done(out, "PICK")
    assert ev is not None and ev.name == "AUTO_FAIL" and ev.kv["reason"] == "nothing"


def test_h19_d_mid_approach_aborts_and_drives_by_hand():
    w = crate_at(600, 0)
    out = scenario(w, (100, "A PICK"), (1500, "D 40 0"), (1750, "H"), (2000, "H")).run(
        until_ms=BOOT + 2200
    )
    ev = done(out, "PICK")
    assert ev is not None and ev.kv["reason"] == "aborted"
    assert out.last_T()["m"] == "MAN" and int(out.last_T()["v"]) > 0


def test_h20_line_follows_the_loop_and_stops_on_green():
    w = empty_arena()
    w.floor.add_line(DEMO_LOOP, 20)
    w.floor.add_patch(-1040, -60, -960, 60, Color.GREEN, 40)
    w.floor.add_patch(960, -60, 1040, 60, Color.RED, 45)
    w.pose = [1010.0 - 32, -300.0, 90.0]  # colour sensor (32 mm left) on the line's left edge
    out = scenario(w, (100, "A LINE")).run(until_ms=BOOT + 60000)
    ev = done(out, "LINE")
    assert ev is not None and ev.raw == "E AUTO_DONE name=LINE reason=color", out.raw[-10:]
    assert -1100 < w.pose[0] < -900


def test_h20_off_the_line_is_lost():
    out = scenario(empty_arena(), (100, "A LINE")).run(until_ms=BOOT + 3000)
    ev = done(out, "LINE")
    assert ev is not None and ev.kv["reason"] == "lost"


def test_h21_scan_360_and_nearest():
    w = crate_at(400, 300)  # bearing 36.9°
    out = scenario(w, (100, "A SCAN")).run(until_ms=BOOT + 13000)
    ev = done(out, "SCAN")
    assert ev is not None and ev.name == "AUTO_DONE", out.raw[-5:]
    rs = out.of("R")
    assert len(rs) >= 150
    hs = sorted({int(r.kv["h"]) for r in rs})
    assert hs[0] <= -170 and hs[-1] >= 170
    assert abs(int(ev.kv["min_h"]) - 37) <= 10
    assert abs(w.pose[2] % 360) < 5 or abs(w.pose[2] % 360) > 355


def test_h22_home_after_a_wander():
    steps = [
        (100, "A MOVE 800"),
        (5000, "A TURN 120"),
        (8000, "A MOVE 700"),
        (13000, "A TURN -70"),
        (16000, "A MOVE 600"),
        (21000, "A HOME"),
    ]
    out = scenario(empty_arena(), *steps).run(until_ms=BOOT + 52000)
    ev = done(out, "HOME")
    assert ev is not None and ev.name == "AUTO_DONE", out.raw[-5:]
    x, y, h = out.world.pose
    assert math.hypot(x, y) <= 50
    assert abs(((h + 180) % 360) - 180) <= 5


def test_h23_fetch():
    w = crate_at(500, 0)
    out = scenario(w, (100, "A FETCH")).run(until_ms=BOOT + 64000)
    ev = done(out, "FETCH")
    assert ev is not None and ev.name == "AUTO_DONE", out.raw[-10:]
    c = w.crates[0]
    assert not c.held
    assert math.hypot(*w.pose[:2]) <= 200
    assert math.hypot(c.x, c.y) <= 300
    assert out.last_T()["g"] == "OPEN"
    steps = [ln.kv.get("st") for ln in out.of("T") if ln.kv.get("a") == "FETCH"]
    assert "APPROACH" in steps


def test_drop_lowers_opens_backs_off_and_raises():
    w = crate_at(290, 0)
    out = scenario(w, (100, "G C"), (1500, "L 35"), (2500, "A DROP")).run(until_ms=BOOT + 10000)
    ev = done(out, "DROP")
    assert ev is not None and ev.name == "AUTO_DONE", out.raw[-10:]
    assert not w.crates[0].held
    assert w.pose[0] < -100
    assert abs(int(out.last_T()["lp"]) - 10) <= 3


def test_h28_offline_right_button_starts_pick():
    w = crate_at(400, 0)
    s = scenario(w, (100, {"press": Button.RIGHT}), host=False)
    s.at(BOOT + 300, release=Button.RIGHT)
    s.run(until_ms=BOOT + 20000)
    assert w.crates[0].held


def test_offline_left_button_starts_scan():
    w = empty_arena()
    s = scenario(w, host=False)
    s.at(BOOT + 100, press=Button.LEFT)
    s.at(BOOT + 300, release=Button.LEFT)
    seen = {}
    s.at(BOOT + 2000, do=lambda w: seen.setdefault("ui", w.display))
    s.run(until_ms=BOOT + 2100)
    assert seen["ui"] == ("char", "S")


def test_buttons_do_nothing_while_connected():
    w = crate_at(400, 0)
    s = scenario(w, (100, {"press": Button.RIGHT}), (300, {"release": Button.RIGHT}))
    out = s.run(until_ms=BOOT + 3000)
    assert out.event("AUTO_START") is None
