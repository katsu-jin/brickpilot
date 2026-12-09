"""Tests of the Pybricks mock + World + HubSim themselves (T1.4).

If these are wrong, every hub scenario test is wrong, so they check the physics against
hand-worked numbers.
"""

import math

import pytest
from hubsim import HubSim, parse_line
from pybricks.hubs import PrimeHub
from pybricks.iodevices import PUPDevice
from pybricks.parameters import Color, Direction, Port, Stop
from pybricks.pupdevices import ColorSensor, Motor, UltrasonicSensor
from pybricks.robotics import DriveBase
from pybricks.tools import StopWatch, read_input_byte, wait
from studio_core_loader import load_studio_core
from world import (
    LARGE_MOTOR,
    MEDIUM_MOTOR,
    MotorModel,
    SimDone,
    SimHang,
    World,
    arena_with_crate,
    color_sensor,
    distance_mount,
    distance_sensor,
    empty_arena,
)


@pytest.fixture
def w():
    world = World().activate()
    yield world
    world.deactivate()


def drivebase(diameter=88, track=144, left_dir=Direction.COUNTERCLOCKWISE):
    left = Motor(Port.A, positive_direction=left_dir)
    right = Motor(Port.B, positive_direction=Direction.CLOCKWISE)
    return DriveBase(left, right, diameter, track)


# ---------------------------------------------------------------- clock


def test_wait_and_stopwatch_follow_the_world_clock(w):
    sw = StopWatch()
    wait(125)
    assert w.t == 125
    assert sw.time() == 125
    sw.pause()
    wait(50)
    assert sw.time() == 125
    sw.resume()
    wait(10)
    assert sw.time() == 135


def test_scenario_end_raises_simdone(w):
    w.until = 100
    with pytest.raises(SimDone):
        wait(1000)
    assert w.t == 100


def test_busy_loop_without_wait_is_reported(w):
    sw = StopWatch()
    with pytest.raises(SimHang):
        while sw.time() < 10:
            pass


def test_scheduled_events_fire_on_time(w):
    w.at(30, lambda w: setattr(w, "tilt", (40, 0)))
    wait(25)
    assert w.tilt == (0, 0)
    wait(5)
    assert w.tilt == (40, 0)


# ---------------------------------------------------------------- stdin / stdout


def test_stdin_bytes_arrive_at_their_time(w):
    w.send(20, "D 50 0\n")
    assert read_input_byte() is None
    wait(20)
    got = []
    while (b := read_input_byte()) is not None:
        got.append(b)
    assert bytes(got) == b"D 50 0\n"


def test_read_input_byte_chr_and_last(w):
    w.send(0, "abc")
    w.fire_due()
    assert read_input_byte(chr=True) == "a"
    assert read_input_byte(last=True) == ord("c")
    assert read_input_byte() is None


def test_hubsim_captures_stdout_and_parses_lines(tmp_path):
    prog = tmp_path / "p.py"
    prog.write_text(
        "from pybricks.tools import wait\n"
        "print('E READY build=MULE ver=1')\n"
        "wait(50)\n"
        "print('T', 'd=412', 'c=RED')\n"
        "wait(10_000)\n"
    )
    out = HubSim(program=prog).run(until_ms=200)
    assert out.raw == ["E READY build=MULE ver=1", "T d=412 c=RED"]
    assert out.event("READY", build="MULE").t == 0
    assert out.last_T() == {"d": "412", "c": "RED"}
    assert out.lines[1].t == 50
    assert not out.exited


def test_hubsim_reports_system_exit(tmp_path):
    prog = tmp_path / "p.py"
    prog.write_text("raise SystemExit\n")
    assert HubSim(program=prog).run(until_ms=100).exited


def test_parse_line():
    ln = parse_line(5, "E CAL_OK dev=lift range=104")
    assert (ln.kind, ln.name, ln.kv) == ("E", "CAL_OK", {"dev": "lift", "range": "104"})
    assert parse_line(0, "I proto=1 build=MULE").name is None


def test_hubsim_scripts_host_tilt_and_buttons(tmp_path):
    prog = tmp_path / "p.py"
    prog.write_text(
        "from pybricks.hubs import PrimeHub\n"
        "from pybricks.parameters import Button\n"
        "from pybricks.tools import wait\n"
        "hub = PrimeHub()\n"
        "while True:\n"
        "    i = hub.system.info()\n"
        "    print('S', 'ble=%d' % i['host_connected_ble'], 'p=%d' % hub.imu.tilt()[0],\n"
        "          'r=%d' % (Button.RIGHT in hub.buttons.pressed()))\n"
        "    wait(100)\n"
    )
    sim = HubSim(program=prog)
    sim.at(150, host=True).at(250, tilt=(40, 0)).at(350, press=Button_RIGHT())
    out = sim.run(until_ms=450)
    kv = [ln.kv for ln in out.of("S")]
    assert kv[0] == {"ble": "0", "p": "0", "r": "0"}
    assert kv[-1] == {"ble": "1", "p": "40", "r": "1"}


def Button_RIGHT():  # noqa: N802
    from pybricks.parameters import Button

    return Button.RIGHT


# ---------------------------------------------------------------- devices


def test_pupdevice_ids_and_empty_ports(w):
    assert PUPDevice(Port.A).info()["id"] == LARGE_MOTOR
    assert PUPDevice(Port.C).info()["id"] == MEDIUM_MOTOR
    assert PUPDevice(Port.E).info()["id"] == 62
    assert PUPDevice(Port.F).info()["id"] == 61
    w.ports.pop(Port.F)
    with pytest.raises(OSError):
        PUPDevice(Port.F)


def test_motor_on_sensor_port_raises(w):
    with pytest.raises(OSError):
        Motor(Port.E)
    with pytest.raises(OSError):
        UltrasonicSensor(Port.A)


# ---------------------------------------------------------------- motors


def test_dc_into_hard_stop_stalls(w):
    lift = Motor(Port.C)  # hard stops 0..110 physical, starts at 40
    lift.reset_angle(0)
    lift.dc(35)
    wait(100)
    assert lift.speed() > 300
    wait(1000)
    assert lift.angle() == 70  # 110 - 40
    assert lift.speed() == 0
    assert lift.stalled()


def test_stall_detector_sees_the_hard_stop(w):
    core = load_studio_core()
    lift = Motor(Port.C)
    det = core.StallDetector(20, 250)
    lift.dc(-35)
    sw = StopWatch()
    while not det.update(sw.time(), lift.speed()):
        wait(10)
    # 40° at 350°/s ≈ 115 ms to reach the stop, then 250 ms of zero speed.
    assert 330 <= sw.time() <= 420
    lift.reset_angle(0)
    assert lift.angle() == 0


def test_motor_without_hard_stop_never_stalls(w):
    w.ports[Port.C] = MotorModel(MEDIUM_MOTOR, phys=0)
    lift = Motor(Port.C)
    lift.dc(35)
    wait(5000)
    assert not lift.stalled()
    assert lift.angle() > 1000


def test_run_target_reaches_target_and_holds(w):
    lift = Motor(Port.C)
    lift.reset_angle(0)
    lift.run_target(400, 50, then=Stop.HOLD, wait=False)
    assert not lift.done()
    wait(300)
    assert lift.done()
    assert lift.angle() == 50
    wait(200)
    assert lift.angle() == 50


def test_run_target_into_obstacle_stalls_not_done(w):
    lift = Motor(Port.C)
    lift.reset_angle(0)
    lift.run_target(400, 500, wait=False)  # beyond the hard stop at +70
    wait(600)
    assert not lift.done()
    assert lift.stalled()


def test_direction_flips_reported_angle(w):
    a = Motor(Port.C, positive_direction=Direction.CLOCKWISE)
    b = Motor(Port.C, positive_direction=Direction.COUNTERCLOCKWISE)
    a.reset_angle(0)
    b.reset_angle(0)
    a.run_target(400, 30)
    assert a.angle() == 30
    assert b.angle() == -30


# ---------------------------------------------------------------- drive base


def test_drive_forward_moves_along_x(w):
    db = drivebase()
    db.drive(100, 0)
    wait(1000)
    x, y, h = w.pose
    assert x == pytest.approx(100, abs=1)
    assert y == pytest.approx(0, abs=0.5)
    assert h == pytest.approx(0, abs=0.1)
    assert db.distance() == pytest.approx(100, abs=1)


def test_turn_in_place_is_clockwise_positive(w):
    db = drivebase()
    db.drive(0, 90)
    wait(1000)
    assert w.pose[2] == pytest.approx(90, abs=1)
    assert math.hypot(w.pose[0], w.pose[1]) < 1
    assert db.angle() == pytest.approx(90, abs=1)


def test_straight_and_turn_complete_and_report_done(w):
    db = drivebase()
    db.straight(500, wait=False)
    assert not db.done()
    wait(3000)
    assert db.done()
    assert w.pose[0] == pytest.approx(500, abs=2)
    db.turn(90)
    assert w.pose[2] == pytest.approx(90, abs=1)
    db.straight(200)
    assert w.pose[1] == pytest.approx(200, abs=3)  # heading 90 = facing +y (right)


def test_wrong_wheel_direction_spins_instead_of_driving(w):
    db = drivebase(left_dir=Direction.CLOCKWISE)
    db.drive(100, 0)
    wait(1000)
    assert abs(w.pose[0]) < 5
    assert abs(w.pose[2]) > 45


def test_config_wheel_size_error_shows_in_distance(w):
    db = drivebase(diameter=80)  # true wheels are 88 mm
    db.straight(1000)
    assert w.pose[0] == pytest.approx(1000 * 88 / 80, rel=0.01)


def test_gyro_angle_and_imu_heading(w):
    hub = PrimeHub()
    db = drivebase()
    db.use_gyro(True)
    db.turn(-45)
    assert hub.imu.heading() == pytest.approx(-45, abs=1)
    hub.imu.reset_heading(0)
    assert hub.imu.heading() == pytest.approx(0, abs=0.01)
    db.reset()
    assert db.angle() == 0 and db.distance() == 0


# ---------------------------------------------------------------- sensors


def test_raycast_wall_crate_and_invalid_ranges():
    w = World(ports={Port.E: distance_sensor(ox=60)}).activate()
    try:
        us = UltrasonicSensor(Port.E)
        assert us.distance() == 2000  # nothing at all
        w.add_wall((500, -500), (500, 500))
        assert us.distance() == 440
        w.add_crate(300, 0, size=60)  # near face at x=270
        assert us.distance() == 210
        w.crates[0].x = 120  # near face at 90 → 30 mm from the sensor: too close
        assert us.distance() == 2000
        w.crates.clear()
        w.walls = [((3000, -500), (3000, 500))]
        assert us.distance() == 2000  # beyond 2000 mm
    finally:
        w.deactivate()


def test_raycast_follows_heading():
    w = empty_arena(ports={Port.E: distance_sensor(ox=0)}).activate()
    try:
        w.pose = [0.0, 0.0, 90.0]  # facing +y
        w.add_crate(0, 500, size=100)
        assert UltrasonicSensor(Port.E).distance() == 450
    finally:
        w.deactivate()


def test_floor_line_patch_and_edge_gradient():
    w = World(ports={Port.F: color_sensor(ox=0, oy=0)}).activate()
    try:
        cs = ColorSensor(Port.F)
        w.floor.add_line([(-1000, 0), (1000, 0)], width=20)
        w.floor.add_patch(400, -50, 500, 50, Color.GREEN, reflection=35)
        assert cs.color() == Color.BLACK and cs.reflection() == 10
        readings = []
        for y in range(0, 40, 2):
            w.pose = [0.0, float(y), 0.0]
            readings.append(cs.reflection())
        assert readings == sorted(readings)  # brighter moving off the line
        assert readings[-1] == 90 and cs.color() == Color.WHITE
        w.pose = [450.0, 0.0, 0.0]
        assert cs.color() == Color.GREEN and cs.reflection() == 35
    finally:
        w.deactivate()


def test_claw_grips_crate_and_carries_it():
    w = arena_with_crate(290, 0).activate()  # crate in the jaw zone (against the cage)
    try:
        claw = Motor(Port.D)
        claw.dc(-35)
        wait(400)
        claw.reset_angle(0)  # fully open = 0 (physical 0)
        claw.dc(50)
        wait(600)
        assert claw.stalled()
        assert claw.angle() == 55  # grip angle, short of the empty-closed 90
        crate = w.crates[0]
        assert crate.held
        db = drivebase()
        db.straight(300)
        assert crate.x == pytest.approx(590, abs=3)
        claw.run_target(400, 0)  # open: the crate is left behind
        assert not crate.held
        db.straight(-300)
        assert crate.x == pytest.approx(590, abs=3)
    finally:
        w.deactivate()


def test_distance_sensor_rides_the_arm():
    """MULE's sensor hangs under the claw: its face is 186 mm ahead at the low stop, ~203 at the top."""
    assert distance_mount(0) == pytest.approx((186.0, 16.8))
    x, h = distance_mount(45)
    assert x == pytest.approx(202.5, abs=0.5) and h == pytest.approx(111.4, abs=0.5)
    w = empty_arena().activate()  # walls at ±1500; MULE ports, lift physically at 40°
    try:
        us = UltrasonicSensor(Port.E)
        lift = w.ports[Port.C]
        lift.phys = 0.0
        assert us.distance() == round(1500 - 186)
        lift.phys = 110.0
        assert us.distance() == pytest.approx(1500 - 202.5, abs=1)
    finally:
        w.deactivate()


def test_colour_sensor_is_left_front():
    w = World().activate()
    try:
        w.floor.add_patch(80, -60, 130, -10, Color.RED, reflection=20)  # left of the centre line
        assert ColorSensor(Port.F).color() == Color.RED
    finally:
        w.deactivate()


def test_claw_closes_fully_when_empty():
    w = empty_arena().activate()
    try:
        claw = Motor(Port.D)
        claw.dc(-35)
        wait(400)
        claw.reset_angle(0)
        claw.dc(50)
        wait(600)
        assert claw.angle() == 90
    finally:
        w.deactivate()


# ---------------------------------------------------------------- the real bundle


def test_bundle_runs_in_the_simulator():
    sim = HubSim()
    sim.at(0, host=True).at(300, send="hello")
    out = sim.run(until_ms=6000)
    assert out.event("READY", build="MULE") is not None
    assert out.event("ERR", code="unknown_cmd", cmd="hello") is not None
