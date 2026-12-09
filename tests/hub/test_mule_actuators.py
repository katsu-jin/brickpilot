"""T2.4: Lift and Claw with calibration state machines (03-HUB-MULE §6.1-6.2)."""

from mule_util import BOOT, identity, motor, sim, world_with
from world import Port


def run(*steps, until=None, world=None, boot=BOOT):
    s = sim(world)
    s.at(boot, send="C hz 10")
    for dt, line in steps:
        if callable(line):
            s.at(boot + dt, do=line)
        else:
            s.at(boot + dt, send=line)
    return s.run(until_ms=boot + (until if until is not None else steps[-1][0] + 1500))


def T_at(out, t):  # noqa: N802
    ts = [ln for ln in out.of("T") if ln.t <= t]
    return ts[-1].kv


def test_h01_boot_calibrates_lift_then_claw():
    out = run((0, "?"))
    starts = [ln.kv["dev"] for ln in out.events("CAL_START")]
    assert starts == ["lift", "claw"]
    assert out.event("CAL_OK", dev="lift", range="110")
    assert out.event("CAL_OK", dev="claw", range="90")
    assert len(out.events("READY")) == 1
    assert out.event("READY").t > out.event("CAL_OK", dev="claw").t
    assert out.event("READY").t < BOOT
    kv = identity(out)
    assert kv["caps"] == "drive,lift,claw,dist,color,imu"
    assert kv["cal"] == "lift:ok,claw:ok"
    t = out.last_T()
    assert t["lp"] == "0" and t["g"] == "OPEN"
    # Parked just off the low stops.
    w = out.world
    assert 3 < w.ports[Port.C].phys < 6 and 2 < w.ports[Port.D].phys < 5


def test_h11_lift_to_50_percent():
    out = run((100, "L 50"))
    assert 47 <= int(out.last_T()["lp"]) <= 53


def test_h11_jog_respects_soft_limits():
    out = run((100, "J 100"), (1500, "J -100"), until=3000)
    top = T_at(out, BOOT + 1500)
    assert top["lp"] == "100"
    assert out.world.ports[Port.C].phys < 110 - 2  # stopped short of the hard stop
    assert out.last_T()["lp"] == "0"
    assert out.events("LIFT_STALL") == []


def test_h11_jog_zero_holds():
    out = run((100, "J 50"), (300, "J 0"), until=1000)
    lp = T_at(out, BOOT + 450)["lp"]
    assert out.last_T()["lp"] == lp and 0 < int(lp) < 100


def test_h11_blocked_lift_reports_stall_and_holds():
    def block(w):
        w.ports[Port.C].block_hi = 50

    out = run((50, block), (100, "L 100"), until=2000)
    ev = out.event("LIFT_STALL")
    assert ev is not None
    assert 40 <= int(ev.kv["lp"]) <= 50
    t = out.last_T()
    assert "L" in t["f"]
    out2 = run((50, block), (100, "L 100"), (1500, "L 0"), until=2500)
    assert "L" not in out2.last_T()["f"]  # cleared by the next lift command


def test_h12_claw_empty_close():
    out = run((100, "G C"))
    ev = out.event("GRAB_EMPTY")
    assert ev is not None and int(ev.kv["ga"]) >= 86
    assert out.last_T()["g"] == "CLOSED"


def test_h12_claw_grabs_crate_and_holds():
    out = run((50, lambda w: w.add_crate(290, 0)), (100, "G C"), until=2000)
    ev = out.event("GRAB_OK")
    assert ev is not None and 50 <= int(ev.kv["ga"]) <= 60
    assert out.last_T()["g"] == "HOLD"
    assert out.world.crates[0].held


def test_h12_jammed_claw_times_out():
    def jam(w):
        w.ports[Port.D].max_speed = 50  # dc 50 % → 25 deg/s: moving, but too slow

    out = run((50, jam), (100, "G C"), until=3500)
    assert out.event("GRAB_TIMEOUT") is not None
    assert out.events("GRAB_OK") == [] and out.events("GRAB_EMPTY") == []
    assert out.last_T()["g"] in ("OPEN", "CLOSED")


def test_claw_open_and_free():
    out = run((100, "G C"), (1000, "G O"), until=2500)
    assert out.last_T()["g"] == "OPEN"
    out = run((100, "G F"), until=600)
    assert out.last_T()["g"] == "FREE"


def test_claw_and_lift_telemetry_while_moving():
    out = run((100, "G C"), (100, "L 100"), until=400)
    t = T_at(out, BOOT + 180)
    assert t["g"] == "MOVE"
    assert 0 < int(t["la"])


def test_h13_lift_without_hard_stop():
    w = world_with(C=motor(48))  # no stops: calibration never stalls
    boot = 9000
    out = run((0, "?"), (100, "L 50"), world=w, boot=boot)
    assert out.event("CAL_FAIL", dev="lift", reason="timeout")
    assert out.event("CAL_OK", dev="claw")  # the claw still calibrates
    kv = identity(out)
    assert "lift" not in kv["caps"].split(",")
    assert kv["cal"] == "lift:fail,claw:ok"
    assert out.event("ERR", code="missing_lift", cmd="L")
    assert out.last_T()["lp"] == "-1"


def test_lift_with_too_little_range_fails():
    w = world_with(C=motor(48, lo=0, hi=10, phys=5))
    out = run((0, "?"), world=w)
    assert out.event("CAL_FAIL", dev="lift", reason="no_range")


def test_h14_missing_claw_commands_error_and_driving_still_works():
    out = run((0, "?"), (100, "G C"), (200, "D 50 0"), (700, "D 0 0"), world=world_with(D=None))
    kv = identity(out)
    assert "claw" not in kv["caps"].split(",")
    assert kv["cal"] == "lift:ok,claw:skip"
    assert out.event("ERR", code="missing_claw", cmd="G")
    assert out.world.pose[0] > 50
    assert out.last_T()["g"] == "NA"


def test_estop_holds_lift_mid_move():
    out = run((100, "L 100"), (250, "X"), until=1200)
    lp_after = T_at(out, BOOT + 400)["lp"]
    assert out.last_T()["lp"] == lp_after and 0 < int(lp_after) < 100


def test_actuator_commands_bad_args():
    out = run((100, "L x"), (110, "J"), (120, "G Q"))
    for cmd in "LJG":
        assert out.event("ERR", code="bad_args", cmd=cmd)
