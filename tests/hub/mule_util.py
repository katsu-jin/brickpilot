"""Helpers for MULE scenario tests (the real hub/dist/mule.py on the Pybricks mock)."""

from hubsim import HubSim
from pybricks.parameters import Port
from world import MotorModel, World, empty_arena, mule_ports

BOOT = 3000  # ms: startup calibration of lift and claw is done well before this


def sim(world=None, host=True):
    s = HubSim(world=world if world is not None else empty_arena())
    if host:
        s.at(0, host=True)
    return s


def world_with(**ports_kw):
    """World whose ports are mule_ports(...) with overrides: A=MotorModel(...), C=None, …"""
    ports = mule_ports()
    for name, dev in ports_kw.items():
        p = getattr(Port, name)
        if dev is None:
            ports.pop(p, None)
        else:
            ports[p] = dev
    return World(ports=ports).add_walls()


def identity(out):
    lines = out.of("I")
    assert lines, "no I line in:\n" + "\n".join(out.raw)
    return lines[-1].kv


def motor(id=48, **kw):
    return MotorModel(id, **kw)
