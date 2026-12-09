"""Unit tests for hub/lib/studio_core.py (T1.5), run against the Pybricks mock."""

import pytest
from pybricks.hubs import PrimeHub
from studio_core_loader import load_studio_core
from world import World

core = load_studio_core()


@pytest.fixture
def w():
    world = World().activate()
    yield world
    world.deactivate()


@pytest.fixture
def printed(monkeypatch):
    lines = []
    monkeypatch.setattr(core, "print", lines.append, raising=False)
    return lines


# ---------------------------------------------------------------- clamp / parse_int


@pytest.mark.parametrize("v, out", [(-5, 0), (0, 0), (50, 50), (100, 100), (101, 100)])
def test_clamp(v, out):
    assert core.clamp(v, 0, 100) == out


@pytest.mark.parametrize(
    "tok, out",
    [("42", 42), ("-7", -7), ("500", 100), ("-500", -100), ("x", None), ("", None), ("1.5", None)],
)
def test_parse_int(tok, out):
    assert core.parse_int(tok, -100, 100) == out


# ---------------------------------------------------------------- LineReader


class Collector:
    def __init__(self):
        self.lines = []
        self.errors = []

    def reader(self):
        return core.LineReader(self.lines.append, lambda c, a: self.errors.append(c))


def feed(w, data, t=None):
    w.send(w.t if t is None else t, data)
    w.fire_due()


def test_linereader_whole_and_split_lines(w):
    c = Collector()
    r = c.reader()
    feed(w, "D 50 0\nH\n")
    assert r.poll(10)
    assert c.lines == ["D 50 0", "H"]
    feed(w, "C hz")
    r.poll(20)
    assert c.lines == ["D 50 0", "H"]  # incomplete: wait for the rest
    feed(w, " 10\n")
    r.poll(30)
    assert c.lines[-1] == "C hz 10"


def test_linereader_crlf_and_blank_lines(w):
    c = Collector()
    r = c.reader()
    feed(w, "?\r\n\n\r\nX\r\n")
    r.poll(0)
    assert c.lines == ["?", "X"]


def test_linereader_too_long_line_is_dropped_with_error(w):
    c = Collector()
    r = c.reader()
    feed(w, "A" * 60 + "\nH\n")
    r.poll(0)
    assert c.errors == ["line_too_long"]
    assert c.lines == ["H"]  # the reader recovers on the next line


def test_linereader_max_line_exactly_fits(w):
    c = Collector()
    r = c.reader()
    feed(w, "B" * core.MAX_LINE + "\n")
    r.poll(0)
    assert c.lines == ["B" * core.MAX_LINE]
    assert c.errors == []


def test_linereader_budget_limits_bytes_per_poll(w):
    c = Collector()
    r = c.reader()
    feed(w, "H\n" * 10)
    r.poll(0, budget=4)
    assert c.lines == ["H", "H"]
    r.poll(10)
    assert len(c.lines) == 10


def test_linereader_tracks_last_rx(w):
    c = Collector()
    r = c.reader()
    assert not r.poll(100)
    assert r.last_rx == 0
    feed(w, "H\n")
    assert r.poll(250)
    assert r.last_rx == 250


# ---------------------------------------------------------------- Tx


def test_tx_edges_and_rate_limit(w, printed):
    tx = core.Tx(PrimeHub())
    assert tx.update(0) == 0
    tx.line("T d=1")
    assert printed == []  # nobody listening: say nothing
    w.host_ble = True
    assert tx.update(100) == 0  # checks only every 250 ms
    assert tx.update(250) == 1
    tx.line("T d=2")
    assert printed == ["T d=2"]
    assert tx.update(500) == 0
    w.host_ble = False
    assert tx.update(750) == -1
    w.host_usb = True
    assert tx.update(1000) == 1


def test_tx_assumes_listener_when_info_fails(printed):
    class BrokenSystem:
        def info(self):
            raise OSError("not supported")

    class Hub:
        system = BrokenSystem()

    tx = core.Tx(Hub())
    assert tx.update(0) == 1
    tx.line("E READY")
    assert printed == ["E READY"]


# ---------------------------------------------------------------- StallDetector


def test_stall_detector():
    s = core.StallDetector(20, 250)
    assert not s.update(0, 5)
    assert not s.update(200, -10)
    assert s.update(250, 0)
    assert not s.update(300, 400)  # moving again resets
    assert not s.update(310, 0)
    assert not s.update(500, 0)
    assert s.update(560, 0)
    s.reset()
    assert not s.update(600, 0)


# ---------------------------------------------------------------- Timer


def test_timer():
    t = core.Timer()
    assert not t.active() and not t.expired(10_000)
    t.start(100, 500)
    assert t.active()
    assert not t.expired(599)
    assert t.expired(600)
    assert t.elapsed(350) == 250
    t.stop()
    assert not t.active() and not t.expired(10_000)


# ---------------------------------------------------------------- PD


def test_pd_first_update_is_proportional_only():
    pd = core.PD(kp=0.5, kd=0.1)
    assert pd.update(10, 0.01) == pytest.approx(5.0)


def test_pd_derivative_and_reset():
    pd = core.PD(kp=1.0, kd=0.1)
    pd.update(0, 0.01)
    assert pd.update(2, 0.01) == pytest.approx(2 + 0.1 * 200)
    pd.reset()
    assert pd.update(2, 0.01) == pytest.approx(2)


def test_pd_ignores_zero_dt_and_takes_new_gains():
    pd = core.PD(kp=1.0, kd=1.0)
    pd.update(5, 0.01)
    assert pd.update(9, 0) == pytest.approx(9)
    pd.kp = 2.0
    assert pd.update(9, 0.01) == pytest.approx(18)
