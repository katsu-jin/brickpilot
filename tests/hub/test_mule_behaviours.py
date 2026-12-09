"""T2.6: behaviour framework + MOVE, TURN, CAL, STOP (03-HUB-MULE §7, 02-PROTOCOL §3)."""

from mule_util import BOOT, sim, world_with
from pybricks.parameters import Color, Port
from world import World, mule_ports


def scenario(*steps, world=None):
    s = sim(world)
    s.at(BOOT, send="C hz 10")
    for dt, step in steps:
        if isinstance(step, dict):
            s.at(BOOT + dt, **step)
        elif callable(step):
            s.at(BOOT + dt, do=step)
        else:
            s.at(BOOT + dt, send=step)
    return s


def test_h24_move_1000_within_2_percent():
    out = scenario((100, "A MOVE 1000")).run(until_ms=BOOT + 8000)
    assert out.event("AUTO_START", name="MOVE")
    ev = out.event("AUTO_DONE", name="MOVE")
    assert ev is not None and abs(int(ev.kv["dist"]) - 1000) <= 20
    assert abs(out.world.pose[0] - 1000) <= 20
    assert out.last_T()["m"] == "MAN" and out.last_T()["a"] == "-"


def test_move_backwards():
    out = scenario((100, "A MOVE -300")).run(until_ms=BOOT + 4000)
    ev = out.event("AUTO_DONE", name="MOVE")
    assert ev is not None and abs(int(ev.kv["dist"]) + 300) <= 2  # 88 mm wheel: 0.77 mm per motor degree
    assert abs(out.world.pose[0] + 300) <= 6


def test_h24_turn_90_within_3_degrees():
    out = scenario((100, "A TURN 90")).run(until_ms=BOOT + 4000)
    ev = out.event("AUTO_DONE", name="TURN")
    assert ev is not None and abs(int(ev.kv["ang"]) - 90) <= 3
    assert abs(out.world.pose[2] - 90) <= 3


def test_turn_counterclockwise():
    out = scenario((100, "A TURN -45")).run(until_ms=BOOT + 4000)
    assert abs(out.world.pose[2] + 45) <= 3


def test_telemetry_and_light_during_a_behaviour():
    seen = {}
    s = scenario((100, "A MOVE 1000"), (600, lambda w: seen.setdefault("ui", (w.light, w.display))))
    out = s.run(until_ms=BOOT + 700)
    t = out.last_T()
    assert t["m"] == "AUTO" and t["a"] == "MOVE"
    assert seen["ui"] == (("on", Color.MAGENTA), ("char", "M"))


def test_move_forward_blocked_by_wall():
    w = World(ports=mule_ports()).add_wall((600, -1000), (600, 1000))
    out = scenario((100, "A MOVE 1000"), world=w).run(until_ms=BOOT + 6000)
    assert out.event("AUTO_FAIL", name="MOVE", reason="blocked")
    assert 600 - 60 - out.world.pose[0] >= 100
    assert not out.world.moving()


def test_nonzero_d_aborts_and_takes_over():
    s = scenario((100, "A MOVE 2000"), (600, "D 0 0"), (700, "D -40 0"))
    for t in range(900, 1600, 200):
        s.at(BOOT + t, send="H")
    out = s.run(until_ms=BOOT + 1600)
    fails = out.events("AUTO_FAIL", name="MOVE")
    assert len(fails) == 1 and fails[0].kv["reason"] == "aborted"
    assert fails[0].t >= BOOT + 700  # D 0 0 alone doesn't abort
    assert out.last_T()["m"] == "MAN" and int(out.last_T()["v"]) < 0


def test_x_aborts_behaviour():
    out = scenario((100, "A TURN 360"), (400, "X")).run(until_ms=BOOT + 1000)
    assert out.event("AUTO_FAIL", name="TURN", reason="aborted")
    assert out.event("ESTOP", src="app")
    assert out.last_T()["m"] == "ESTOP" and not out.world.moving()


def test_a_stop_aborts():
    out = scenario((100, "A MOVE 1000"), (400, "A STOP")).run(until_ms=BOOT + 1000)
    assert out.event("AUTO_FAIL", name="MOVE", reason="aborted")
    assert out.last_T()["m"] == "MAN" and not out.world.moving()


def test_new_behaviour_replaces_running_one():
    out = scenario((100, "A MOVE 1000"), (400, "A TURN 90")).run(until_ms=BOOT + 3000)
    assert out.event("AUTO_FAIL", name="MOVE", reason="aborted")
    assert out.event("AUTO_DONE", name="TURN")


def test_behaviour_timeout():
    def jam_wheels(w):
        for p in (w.left_port, w.right_port):
            w.ports[p].max_speed = 1

    out = scenario((50, jam_wheels), (100, "A MOVE 100")).run(until_ms=BOOT + 6000)
    ev = out.event("AUTO_FAIL", name="MOVE", reason="timeout")
    assert ev is not None and BOOT + 100 + 5000 <= ev.t <= BOOT + 100 + 5100


def test_cal_behaviour_recalibrates():
    out = scenario((100, "L 80"), (1000, "A CAL")).run(until_ms=BOOT + 5000)
    assert out.event("AUTO_START", name="CAL")
    assert out.event("AUTO_DONE", name="CAL")
    assert len(out.events("CAL_OK", dev="lift")) == 2
    assert len(out.events("CAL_OK", dev="claw")) == 2
    assert out.last_T()["lp"] == "0"


def test_cal_behaviour_reports_failure():
    def remove_stops(w):
        lift = w.ports[Port.C]
        lift.lo = lift.hi = None

    out = scenario((50, remove_stops), (100, "A CAL")).run(until_ms=BOOT + 9000)
    assert out.event("AUTO_FAIL", name="CAL", reason="lift_fail")


def test_cal_abort_leaves_lift_uncalibrated():
    out = scenario((100, "A CAL"), (200, "A STOP"), (300, "L 50")).run(until_ms=BOOT + 600)
    assert out.event("CAL_FAIL", dev="lift", reason="aborted")
    assert out.event("ERR", code="missing_lift", cmd="L")


def test_h14_pick_without_claw_fails_missing_claw():
    out = scenario((100, "A PICK"), world=world_with(D=None)).run(until_ms=BOOT + 300)
    assert out.event("AUTO_FAIL", name="PICK", reason="missing_claw")
    assert out.events("AUTO_START") == []


def test_missing_drive_for_move():
    out = scenario((100, "A MOVE 100"), world=World(ports={})).run(until_ms=BOOT + 300)
    assert out.event("AUTO_FAIL", name="MOVE", reason="missing_drive")


def test_behaviours_need_their_devices_and_args():
    out = scenario((100, "A LINE"), (150, "A LINE X"), (200, "A PICK 3"), world=world_with(F=None))
    out = out.run(until_ms=BOOT + 400)
    assert out.event("AUTO_FAIL", name="LINE", reason="missing_color")
    assert out.event("ERR", code="bad_args", cmd="A")
    assert out.last_T()["m"] == "MAN"


def test_behaviour_bad_args():
    out = scenario((100, "A"), (110, "A JUMP"), (120, "A MOVE"), (130, "A TURN x"))
    out = out.run(until_ms=BOOT + 400)
    assert len(out.events("ERR", code="bad_args", cmd="A")) == 4
    assert out.events("AUTO_START") == []


def test_h10_disconnect_aborts_behaviour_with_keep_0():
    s = scenario((100, "A MOVE 2000"), (600, {"host": False}))
    out = s.run(until_ms=BOOT + 2000)
    assert not out.world.moving()
    assert out.world.pose[0] < 500


def test_h10_keep_1_finishes_behaviour_after_disconnect():
    s = scenario((50, "C keep 1"), (100, "A MOVE 1000"), (600, {"host": False}))
    out = s.run(until_ms=BOOT + 5000)
    assert out.world.pose[0] > 950  # still driving long after the host left
    assert not out.exited  # rejoin waits for the behaviour to end…


def test_h10_keep_1_then_rejoin_parks_after_behaviour():
    s = scenario((50, "C keep 1"), (60, "C rejoin 2000"), (100, "A MOVE 1000"),
                 (600, {"host": False}))
    out = s.run(until_ms=BOOT + 15000)
    assert out.exited  # …then parks and exits once it's done
    assert abs(out.world.pose[0] - 1000) <= 20


def test_cal_without_any_actuator():
    out = scenario((100, "A CAL"), world=world_with(C=None, D=None)).run(until_ms=BOOT + 300)
    assert out.event("AUTO_FAIL", name="CAL", reason="missing_lift")


def test_cal_only_claw_when_lift_missing():
    w = world_with(C=None)
    out = scenario((100, "A CAL"), world=w).run(until_ms=BOOT + 4000)
    assert out.event("AUTO_DONE", name="CAL")
    assert out.events("CAL_START", dev="lift") == []
