"""T8.4: ECHO, the dummy build made with the add-a-build kit (hub/builds/_template → hub/builds/echo).

ECHO is the template plus one hook: every line except H and D (and X, handled first) comes back as
`# echo <line>`.
These tests pin the template's safety on a second build: watchdog, e-stop, tilt, disconnect,
rejoin, and every device optional. The SP1 baseline every build passes is tests/contract/builds/.
"""

from hubsim import ROOT, HubSim
from world import Port, World

ECHO = ROOT / "hub" / "dist" / "echo.py"
T0 = 100  # ECHO has no calibration: it is ready at once


def sim(world=None, host=True):
    s = HubSim(world=world if world is not None else World().add_walls(), program=ECHO)
    if host:
        s.at(0, host=True)
    return s


def heartbeat(s, t0, t1, every=200):
    for t in range(t0, t1, every):
        s.at(t, send="H")
    return s


def test_ready_identity_and_config():
    out = sim().at(T0, send="?").run(until_ms=600)
    assert out.event("READY", build="ECHO", ver="0.1.0")
    ident = out.of("I")[-1].kv
    assert ident["proto"] == "1" and ident["build"] == "ECHO"
    assert ident["caps"] == "drive,imu"
    assert ident["roles"] == "left:A,right:B"
    assert ident["ports"].startswith("A:49,B:49,")
    assert "cal" not in ident  # no actuators to calibrate
    k = out.of("K")[-1].kv
    assert k == {"hz": "0", "vmax": "60", "wmax": "60", "wd": "600", "tilt": "30", "rejoin": "5000"}


def test_echoes_every_line_but_heartbeat_and_drive():
    s = sim()
    for i, line in enumerate(["B 440 100", "C hz 0", "Q", "H", "D 0 0", "W hi"]):
        s.at(T0 + 20 * i, send=line)
    out = s.run(until_ms=600)
    echoes = [ln.raw for ln in out.of("#") if ln.raw.startswith("# echo")]
    assert echoes == ["# echo B 440 100", "# echo C hz 0", "# echo Q", "# echo W hi"]
    assert out.event("ERR", code="unknown_cmd", cmd="Q")
    assert out.of("K")[-1].raw == "K hz=0"


def test_every_device_optional_no_motors():
    out = sim(World(ports={}).add_walls()).at(T0, send="?").at(T0 + 50, send="D 30 0")
    out = out.run(until_ms=600)
    ident = out.of("I")[-1].kv
    assert ident["caps"] == "imu" and ident["roles"] == "-"
    assert ident["ports"] == "A:0,B:0,C:0,D:0,E:0,F:0"
    assert out.event("ERR", code="missing_drive", cmd="D")
    assert not out.exited


def test_drive_then_watchdog_stops_once():
    s = sim().at(T0, send="C hz 10").at(T0 + 100, send="D 50 0")
    moving = []
    for t in range(T0 + 100, T0 + 1500, 10):
        s.at(t, do=lambda w: moving.append((w.t, w.moving())))
    out = s.run(until_ms=T0 + 2000)
    assert any(m for t, m in moving if t < T0 + 600)
    assert len(out.events("LINK_LOST")) == 1
    stopped = [t for t, m in moving if not m and t > T0 + 150]
    assert stopped and stopped[0] <= T0 + 100 + 600 + 20
    assert "W" in out.last_T()["f"]
    assert int(out.of("T")[3].kv["v"]) > 0


def test_heartbeat_keeps_driving():
    s = heartbeat(sim().at(T0, send="D 50 0"), T0 + 200, T0 + 2000)
    out = s.run(until_ms=T0 + 2000)
    assert out.events("LINK_LOST") == [] and out.world.moving()


def test_estop_stops_and_next_motion_clears():
    s = sim().at(T0, send="C hz 10").at(T0 + 100, send="D 50 0").at(T0 + 300, send="X")
    s = heartbeat(s, T0 + 400, T0 + 900)
    mid = []
    s.at(T0 + 700, do=lambda w: mid.append(w.moving()))
    s.at(T0 + 900, send="D 0 0")
    out = s.run(until_ms=T0 + 1100)
    assert out.event("ESTOP", src="app")
    assert mid == [False]
    ts = [ln.kv for ln in out.of("T") if T0 + 400 < ln.t < T0 + 900]
    assert ts and all(t["m"] == "ESTOP" and t["v"] == "0" for t in ts)
    assert out.last_T()["m"] == "MAN"


def test_tilt_trips_estop():
    s = sim().at(T0, send="C hz 10").at(T0 + 100, send="D 50 0").at(T0 + 300, tilt=(40, 0))
    out = heartbeat(s, T0 + 350, T0 + 1500).run(until_ms=T0 + 1500)
    ev = out.event("TILT")
    assert ev is not None and ev.kv["p"] == "40" and ev.t >= T0 + 300 + 150
    assert out.event("ESTOP", src="tilt")
    t = out.last_T()
    assert t["m"] == "ESTOP" and "T" in t["f"] and not out.world.moving()


def test_disconnect_stops_the_drive():
    s = sim().at(T0, send="D 50 0").at(T0 + 200, host=False)
    late = []
    s.at(T0 + 200 + 300, do=lambda w: late.append(w.moving()))
    out = s.run(until_ms=T0 + 1000)
    assert late == [False]
    assert out.events("LINK_LOST") == []  # the disconnect stop came first


def test_rejoin_parks_and_exits():
    out = sim().at(T0, send="D 50 0").at(T0 + 200, host=False).run(until_ms=T0 + 8000)
    assert out.exited
    assert out.world.t < T0 + 200 + 5000 + 250 + 50
    assert all(out.world.ports[p].mode == "coast" for p in (Port.A, Port.B))


def test_rejoin_zero_and_offline_never_exit():
    s = sim().at(T0, send="C rejoin 0").at(T0 + 200, host=False)
    assert not s.run(until_ms=T0 + 10000).exited
    assert not sim(host=False).run(until_ms=10000).exited
