"""T2.2: commands ? H D S X C Z B W and I/K/T/E output with config clamps (02-PROTOCOL §3-5)."""

import pytest
from mule_util import BOOT, sim
from world import World

CFG_KEYS = (
    "hz vmax wmax guard stop slow gyro grab carry lspd ltgt lkp lkd ledge lcol wd tilt keep rejoin"
).split()
T_KEYS = "t m a v w x y h d c r p q lp la g bat f".split()


def run(*steps, until=None, world=None, host=True):
    """steps: (t_offset_ms, line) pairs, sent after boot."""
    s = sim(world, host)
    for dt, line in steps:
        s.at(BOOT + dt, send=line)
    return s.run(until_ms=BOOT + (until if until is not None else steps[-1][0] + 300))


def test_h02_identify_then_full_config():
    out = run((0, "?"))
    kinds = [ln.kind for ln in out.lines if ln.kind in "IK"]
    assert kinds == ["I", "K"]
    k = out.of("K")[0]
    assert list(k.kv) == CFG_KEYS
    assert k.raw == (
        "K hz=0 vmax=60 wmax=60 guard=1 stop=120 slow=350 gyro=1 grab=70 carry=35 lspd=120 "
        "ltgt=50 lkp=200 lkd=100 ledge=L lcol=GREEN wd=600 tilt=30 keep=0 rejoin=5000"
    )
    assert all(len(ln.raw) <= 200 for ln in out.lines)


def test_h03_telemetry_rate_keys_and_size():
    out = run((0, "C hz 10"), until=3000)
    ts = [ln for ln in out.of("T") if BOOT + 1000 <= ln.t < BOOT + 2000]
    assert 9 <= len(ts) <= 11
    for ln in out.of("T"):
        assert len(ln.raw) <= 200
        for key in T_KEYS:
            assert key in ln.kv, (key, ln.raw)
    assert ts[-1].kv["m"] == "MAN" and ts[-1].kv["a"] == "-"


def test_h03_no_telemetry_while_disconnected():
    s = sim()
    s.at(BOOT, send="C hz 10").at(BOOT + 1000, host=False).at(BOOT + 2000, host=True)
    out = s.run(until_ms=BOOT + 3000)
    ts = out.of("T")
    assert ts, "telemetry never started"
    # Off from the disconnect (seen within 250 ms) on; reconnecting doesn't restart it (hz=0).
    assert all(ln.t < BOOT + 1260 for ln in ts)


def test_telemetry_off_by_default():
    out = run((0, "?"), until=2000)
    assert out.of("T") == []


@pytest.mark.parametrize(
    "line,reply",
    [
        ("C vmax 500", "K vmax=100"),  # H-26
        ("C vmax 1", "K vmax=10"),
        ("C hz 99", "K hz=20"),
        ("C stop 10", "K stop=60"),
        ("C slow 50", "K slow=120"),  # slow can't go below stop
        ("C rejoin 1000", "K rejoin=2000"),
        ("C rejoin 0", "K rejoin=0"),
        ("C rejoin 99999", "K rejoin=60000"),
        ("C ledge R", "K ledge=R"),
        ("C lcol RED", "K lcol=RED"),
        ("C lcol NONE", "K lcol=NONE"),
        ("C gyro 0", "K gyro=0"),
    ],
)
def test_h26_config_clamps(line, reply):
    out = run((0, line))
    assert reply in out.raw


@pytest.mark.parametrize(
    "line,cmd",
    [
        ("C vmax", "C"),
        ("C vmax fast", "C"),
        ("C nokey 5", "C"),
        ("C ledge X", "C"),
        ("C lcol PINK", "C"),
        ("D 50", "D"),
        ("D a b", "D"),
        ("D 1.5 0", "D"),
        ("B 440", "B"),
    ],
)
def test_h25_bad_args(line, cmd):
    out = run((0, line))
    assert out.event("ERR", code="bad_args", cmd=cmd) is not None, out.raw


def test_h25_unknown_command_and_lowercase():
    out = run((0, "Q 1"), (50, "d 10 10"))
    assert out.event("ERR", code="unknown_cmd", cmd="Q")
    assert out.event("ERR", code="unknown_cmd", cmd="d")


def test_h25_line_too_long_then_recovers():
    out = run((0, "W " + "x" * 58), (50, "?"))
    assert out.event("ERR", code="line_too_long")
    assert out.of("I")


def test_h25_split_chunks_and_crlf():
    s = sim()
    w = s.world
    w.send(BOOT, b"C h")
    w.send(BOOT + 30, b"z 5\r\n?\r")
    w.send(BOOT + 60, b"\n")
    out = s.run(until_ms=BOOT + 300)
    assert "K hz=5" in out.raw
    assert out.of("I")


def test_h25_non_utf8_bytes_do_not_crash():
    s = sim()
    s.world.send(BOOT, b"\xff\xfe\n?\n")
    out = s.run(until_ms=BOOT + 300)
    assert out.event("ERR", code="bad_bytes")
    assert out.of("I") and not out.exited


def test_drive_moves_and_s_stops():
    out = run((0, "C hz 10"), (100, "D 50 0"), (300, "H"), (550, "H"), (700, "S"), until=1500)
    w = out.world
    assert w.pose[0] > 50
    assert abs(w.pose[1]) < 5
    assert not w.moving()
    vs = [int(ln.kv["v"]) for ln in out.of("T") if BOOT + 300 < ln.t < BOOT + 700]
    assert vs and min(vs) > 0


def test_x_estop_then_d_returns_to_manual():
    out = run((0, "C hz 10"), (100, "D 50 0"), (300, "X"), (800, "D 30 0"), until=1000)
    assert out.event("ESTOP", src="app")
    modes = [(ln.t, ln.kv["m"]) for ln in out.of("T")]
    assert any(m == "ESTOP" for t, m in modes if BOOT + 350 < t < BOOT + 800)
    assert modes[-1][1] == "MAN"


def test_d_without_drive_reports_missing():
    out = run((0, "D 50 0"), world=World(ports={}))
    assert out.event("ERR", code="missing_drive", cmd="D")


def test_z_reports_zeroed():
    assert run((0, "Z")).event("ZEROED")


def test_b_beeps_with_clamps():
    out = run((0, "B 50 1000"))
    assert out.world.beeps[-1][1:] == (100, 300)


def test_w_scrolls_text_without_blocking():
    out = run((0, "W HI"), (20, "?"), until=800)
    assert out.of("I")[0].t < BOOT + 100  # the loop kept serving commands
    assert out.world.display == ("char", "I")
