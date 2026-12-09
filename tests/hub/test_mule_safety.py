"""T2.5: safety (tilt, watchdog, disconnect, rejoin, low battery) and hub UI (03-HUB-MULE §6.5, §8)."""

from mule_util import BOOT, sim
from pybricks.parameters import Color
from world import Port


def scenario(*steps, host=True):
    """steps: (offset_ms, line | callable | dict of HubSim.at kwargs)."""
    s = sim(host=host)
    for dt, step in steps:
        if isinstance(step, dict):
            s.at(BOOT + dt, **step)
        elif callable(step):
            s.at(BOOT + dt, do=step)
        else:
            s.at(BOOT + dt, send=step)
    return s


def probe_moving(s, t0, t1, every=5):
    log = []
    for t in range(t0, t1, every):
        s.at(BOOT + t, do=lambda w: log.append((w.t, w.moving())))
    return log


def test_h05_watchdog_stops_within_wd_and_reports_once():
    s = scenario((0, "C hz 10"), (100, "D 50 0"))
    log = probe_moving(s, 100, 1500)
    out = s.run(until_ms=BOOT + 2000)
    assert len(out.events("LINK_LOST")) == 1
    stopped = [t for t, moving in log if not moving and t > BOOT + 150]
    assert stopped and stopped[0] <= BOOT + 100 + 600 + 20
    assert "W" in out.last_T()["f"]


def test_h06_heartbeat_keeps_driving():
    steps = [(0, "C hz 10"), (100, "D 50 0")] + [(100 + 250 * i, "H") for i in range(1, 13)]
    s = scenario(*steps)
    log = probe_moving(s, 200, 3100, every=50)
    out = s.run(until_ms=BOOT + 3100)
    assert out.events("LINK_LOST") == []
    assert all(moving for _t, moving in log)


def test_watchdog_flag_clears_on_next_d():
    out = scenario((0, "C hz 10"), (100, "D 50 0"), (1500, "D 0 0")).run(until_ms=BOOT + 1800)
    assert "W" not in out.last_T()["f"]


def test_watchdog_not_armed_when_idle():
    out = scenario((0, "C hz 10"), (100, "D 50 0"), (300, "D 0 0")).run(until_ms=BOOT + 2000)
    assert out.events("LINK_LOST") == []


def test_h07_estop_stops_everything():
    s = scenario((0, "C hz 10"), (100, "D 50 0"), (100, "L 100"), (200, "X"), (900, "D 0 0"))
    out = s.run(until_ms=BOOT + 1000)
    assert out.event("ESTOP", src="app")
    mid = [ln.kv for ln in out.of("T") if BOOT + 300 < ln.t < BOOT + 900]
    assert mid and all(t["m"] == "ESTOP" and t["v"] == "0" for t in mid)
    assert len({t["lp"] for t in mid}) == 1
    assert out.last_T()["m"] == "MAN"


def test_h09_tilt_trips_estop():
    s = scenario((0, "C hz 10"), (100, "D 50 0"), (300, {"tilt": (40, 0)}))
    for t in range(350, 1500, 200):
        s.at(BOOT + t, send="H")
    out = s.run(until_ms=BOOT + 1500)
    ev = out.event("TILT")
    assert ev is not None and ev.kv["p"] == "40"
    assert ev.t >= BOOT + 300 + 150
    assert out.event("ESTOP", src="tilt")
    t = out.last_T()
    assert t["m"] == "ESTOP" and "T" in t["f"] and not out.world.moving()


def test_short_tilt_spike_ignored():
    s = scenario((0, "C hz 10"), (300, {"tilt": (40, 0)}), (400, {"tilt": (0, 0)}))
    assert s.run(until_ms=BOOT + 1000).events("TILT") == []


def test_h10_disconnect_while_driving_stops():
    steps = [(0, "D 50 0")] + [(250 * i, "H") for i in range(1, 6)] + [(800, {"host": False})]
    s = scenario(*steps)
    log = probe_moving(s, 1100, 1300)
    out = s.run(until_ms=BOOT + 1300)
    assert all(not moving for _t, moving in log)
    assert not out.exited


def test_low_battery_flag_and_speed_cap():
    def run(mv):
        steps = [(0, {"voltage": mv}), (1100, "C hz 10"), (1200, "C vmax 100"), (1300, "D 100 0")]
        steps += [(1300 + 200 * i, "H") for i in range(1, 6)] + [(2300, "D 0 0")]
        return scenario(*steps).run(until_ms=BOOT + 2400)

    low, ok = run(7000), run(8000)
    assert "B" in low.last_T()["f"] and "B" not in ok.last_T()["f"]
    assert low.world.pose[0] < 0.6 * ok.world.pose[0]


def hold_crate_then_drop_host(rejoin=None, host_back=None):
    steps = [(0, lambda w: w.add_crate(290, 0)), (100, "G C"), (1200, "L 35")]
    if rejoin is not None:
        steps.append((50, "C rejoin %d" % rejoin))
    steps.append((2500, {"host": False}))
    if host_back is not None:
        steps.append((host_back, {"host": True}))
    return scenario(*steps)


def test_h29_rejoin_parks_and_exits():
    s = hold_crate_then_drop_host()
    out = s.run(until_ms=BOOT + 12000)
    assert out.exited
    w = out.world
    assert w.t < BOOT + 2500 + 5000 + 250 + 3000 + 50
    assert w.ports[Port.C].phys < 6  # lift down
    assert w.ports[Port.D].phys < 5  # claw open
    assert not w.crates[0].held
    assert all(w.ports[p].mode == "coast" for p in (Port.A, Port.B, Port.C, Port.D))
    lines_after_drop = [ln for ln in out.lines if ln.t > BOOT + 2500]
    assert lines_after_drop == []  # prints nothing (no host anyway)


def test_h29_held_crate_kept_until_rejoin_timer():
    out = hold_crate_then_drop_host().run(until_ms=BOOT + 6000)
    assert not out.exited
    assert out.world.crates[0].held


def test_h29_rejoin_zero_keeps_running():
    out = hold_crate_then_drop_host(rejoin=0).run(until_ms=BOOT + 15000)
    assert not out.exited


def test_h29_host_back_in_time_cancels_rejoin():
    out = hold_crate_then_drop_host(host_back=5000).run(until_ms=BOOT + 15000)
    assert not out.exited


def test_h29_offline_mode_never_exits():
    out = scenario((100, "D 50 0"), host=False).run(until_ms=BOOT + 15000)
    assert not out.exited


def test_h30_line_right_after_host_returns_gets_its_reply():
    # The link is polled every 250 ms; a line arriving in between proves a host is back, so the
    # reply must not be dropped as "nobody listening" (found by E-05: app reconnect → No reply).
    # Host returns between two polls (they run on a 250 ms grid), and `?` follows at once.
    for back in (2010, 2130, 2240):
        s = scenario((500, {"host": False}), (back, {"host": True}), (back + 5, "?"))
        out = s.run(until_ms=BOOT + 3000)
        ids = [ln for ln in out.of("I") if ln.t >= BOOT + back]
        # ≤ 100 ms: the reply may wait out the two 30 ms reconnect beeps (they block).
        assert ids and ids[0].t - (BOOT + back) <= 100, "host back at %d: %r" % (back, ids)
        assert not out.exited


def test_ui_states():
    seen = {}

    def snap(name):
        return lambda w: seen.__setitem__(name, (w.light, w.display))

    s = scenario(
        (0, snap("idle")),
        (50, "D 50 0"),
        (300, snap("driving")),
        (350, "X"),
        (500, snap("estop")),
        (2600, snap("after")),
        (2700, {"host": False}),
        (3100, snap("offline")),
    )
    s.run(until_ms=BOOT + 3200)
    assert seen["idle"] == (("on", Color.GREEN), ("char", "M"))
    assert seen["driving"][0] == ("on", Color.BLUE)
    assert seen["estop"] == (("on", Color.RED), ("char", "!"))
    assert seen["after"] == (("on", Color.GREEN), ("char", "M"))
    assert seen["offline"][0] == ("blink", Color.YELLOW)


def test_sounds_connect_and_grab():
    s = scenario((0, lambda w: w.add_crate(290, 0)), (100, "G C"))
    out = s.run(until_ms=BOOT + 1500)
    beeps = [(f, ms) for _t, f, ms in out.world.beeps]
    assert beeps[:2] == [(500, 30), (800, 30)]
    assert (1500, 40) in beeps
    assert all(ms <= 60 for _f, ms in beeps)


def test_w_text_then_state_char_returns():
    s = scenario((0, "W HI"))
    out = s.run(until_ms=BOOT + 2000)
    assert out.world.display == ("char", "M")
