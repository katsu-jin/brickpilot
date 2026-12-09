"""T2.1: CONFIG, device detection, roles, CFG_MISMATCH, missing devices (03-HUB-MULE §3-4)."""

import pybricks.iodevices
from mule_util import BOOT, identity, sim, world_with
from world import World, color_sensor, distance_sensor


def ask(world=None, host=True, t=BOOT):
    s = sim(world, host)
    s.at(t, send="?")
    return s.run(until_ms=t + 200)


def test_identity_with_all_devices():
    kv = identity(ask())
    assert kv["proto"] == "1"
    assert kv["build"] == "MULE"
    assert kv["ver"] == "0.1.0"
    assert kv["fw"].startswith("v")
    assert kv["ports"] == "A:49,B:49,C:48,D:48,E:62,F:61"
    assert kv["roles"] == "left:A,right:B,lift:C,claw:D,dist:E,color:F"
    for cap in ("drive", "dist", "color", "imu"):
        assert cap in kv["caps"].split(",")


def test_ready_once_and_mismatch_free():
    out = ask()
    assert len(out.events("READY", build="MULE")) == 1
    assert out.events("CFG_MISMATCH") == []


def test_boots_with_only_wheels():
    out = ask(world_with(C=None, D=None, E=None, F=None))
    kv = identity(out)
    assert kv["ports"] == "A:49,B:49,C:0,D:0,E:0,F:0"
    assert kv["roles"] == "left:A,right:B"
    assert kv["caps"] == "drive,imu"
    assert not out.exited


def test_boots_with_nothing_plugged_in():
    kv = identity(ask(World(ports={})))
    assert kv["caps"] == "imu"
    assert kv["roles"] == "-"


def test_sensors_found_on_any_port():
    kv = identity(ask(world_with(E=color_sensor(), F=distance_sensor())))
    assert "dist:F" in kv["roles"] and "color:E" in kv["roles"]


def test_one_wheel_missing_drops_drive():
    kv = identity(ask(world_with(B=None)))
    assert "drive" not in kv["caps"].split(",")
    assert kv["roles"].startswith("left:A,")


def test_h15_wrong_device_on_motor_port_sent_after_connect():
    # Distance sensor plugged into the lift port; the host connects later.
    w = world_with(C=distance_sensor(), E=None)
    s = sim(w, host=False)
    s.at(BOOT, host=True).at(BOOT + 400, send="?")
    out = s.run(until_ms=BOOT + 600)
    ev = out.event("CFG_MISMATCH", port="C", want="motor", got="62")
    assert ev is not None and ev.t >= BOOT
    kv = identity(out)
    assert "lift" not in kv["roles"]
    assert "dist:C" in kv["roles"]  # the sensor is still used where it is


def test_detection_failure_falls_back_to_config_ports(monkeypatch):
    def broken(self):
        raise RuntimeError("firmware quirk")

    monkeypatch.setattr(pybricks.iodevices.PUPDevice, "info", broken)
    kv = identity(ask())
    assert kv["roles"] == "left:A,right:B,lift:C,claw:D,dist:E,color:F"
    assert "drive" in kv["caps"].split(",")
