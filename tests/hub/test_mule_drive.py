"""T2.3: drive, collision guard and odometry (03-HUB-MULE §6.3-6.4)."""

import math

from mule_util import BOOT, sim
from world import World, empty_arena, mule_ports


def heartbeat(s, t0, t1, every=200):
    for t in range(t0, t1, every):
        s.at(BOOT + t, send="H")


def drive(lines, until, world=None):
    s = sim(world)
    s.at(BOOT, send="C hz 10")
    for dt, line in lines:
        s.at(BOOT + dt, send=line)
    heartbeat(s, 150, until)
    return s.run(until_ms=BOOT + until)


def wall_ahead(x=400):
    return World(ports=mule_ports()).add_wall((x, -1000), (x, 1000))


def test_h04_forward_then_stop():
    out = drive([(100, "D 50 0"), (1100, "D 0 0")], until=1600)
    w = out.world
    assert 140 < w.pose[0] < 160  # 1 s at 50 % of vmax 60 % of 500 mm/s
    assert abs(w.pose[1]) < 5
    assert not w.moving()
    t = out.last_T()
    assert int(t["v"]) == 0
    assert int(t["x"]) > 140 and abs(int(t["y"])) < 5


def test_d_turn_sign_is_clockwise_positive():
    out = drive([(100, "D 0 50"), (600, "D 0 0")], until=800)
    assert out.world.pose[2] > 20
    assert int(out.last_T()["h"]) > 20


def test_vmax_scales_speed():
    slow = drive([(100, "C vmax 20"), (150, "D 100 0"), (1150, "S")], until=1300).world.pose[0]
    fast = drive([(100, "C vmax 100"), (150, "D 100 0"), (1150, "S")], until=1300).world.pose[0]
    assert fast > 4 * slow


def test_h08_guard_stops_before_wall_and_reverse_still_works():
    out = drive([(100, "D 100 0"), (3000, "D -50 0"), (3600, "D 0 0")], until=3800,
                world=wall_ahead())
    assert len(out.events("OBSTACLE")) == 1
    stopped = [ln for ln in out.of("T") if BOOT + 2500 < ln.t < BOOT + 3000]
    assert stopped
    for ln in stopped:
        assert int(ln.kv["d"]) >= 120 - 20
        assert int(ln.kv["v"]) == 0
        assert "O" in ln.kv["f"]
    assert any("G" in ln.kv["f"] for ln in out.of("T"))
    assert out.world.pose[0] < 400 - 60 - 160  # reversed away from the wall


def test_guard_off_drives_closer():
    out = drive([(100, "C guard 0"), (150, "D 100 0"), (1300, "D 0 0")], until=1500,
                world=wall_ahead(500))
    assert out.events("OBSTACLE") == []
    assert 500 - 60 - out.world.pose[0] < 120


def test_obstacle_rearms_after_backing_off():
    out = drive(
        [(100, "D 100 0"), (2500, "D -100 0"), (3800, "D 100 0"), (7300, "D 0 0")],
        until=7500,
        world=wall_ahead(),
    )
    assert len(out.events("OBSTACLE")) == 2


def test_guard_holds_on_invalid_reading_after_close_one():
    # The sensor reads 2000 ("no valid reading") under 40 mm; that must not look like "clear".
    w = wall_ahead()
    s = sim(w)
    s.at(BOOT, send="C hz 10").at(BOOT + 100, send="D 100 0")
    heartbeat(s, 150, 3500)
    seen = {}

    def move_wall_close(w):  # stopped by the guard; now something sits 30 mm from the sensor
        seen["x"] = w.pose[0]
        wx = w.pose[0] + 60 + 30
        w.walls = [((wx, -1000), (wx, 1000))]

    s.at(BOOT + 2500, do=move_wall_close)
    out = s.run(until_ms=BOOT + 3500)
    assert out.last_T()["d"] == "-1"
    assert out.world.pose[0] - seen["x"] < 2  # didn't drive on into what it can't measure


def test_turning_in_place_never_blocked():
    out = drive([(100, "D 100 0"), (2500, "D 0 100"), (3000, "D 0 0")], until=3200,
                world=wall_ahead())
    assert abs(out.world.pose[2]) > 30


def test_odometry_tracks_a_curve():
    out = drive([(100, "D 60 30"), (2600, "D 0 0")], until=2800, world=empty_arena())
    x, y, h = out.world.pose
    t = out.last_T()
    assert math.hypot(int(t["x"]) - x, int(t["y"]) - y) < 15
    assert abs(int(t["h"]) - (((h + 180) % 360) - 180)) <= 2
    assert y > 50  # clockwise turn while driving forward curves to the right (+y)


def test_odometry_without_gyro():
    out = drive([(100, "C gyro 0"), (150, "D 60 30"), (2600, "D 0 0")], until=2800)
    x, y, _h = out.world.pose
    t = out.last_T()
    assert math.hypot(int(t["x"]) - x, int(t["y"]) - y) < 15


def test_h27_zero_resets_pose():
    out = drive([(100, "D 60 30"), (1600, "D 0 0"), (1800, "Z")], until=2200)
    t = out.last_T()
    assert out.event("ZEROED")
    assert (t["x"], t["y"], t["h"]) == ("0", "0", "0")
