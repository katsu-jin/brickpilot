"""tools/hubsim/server.py (T7.2): the Pybricks BLE profile over a WebSocket, in real time.

Uses a tiny echo program instead of MULE so these stay fast; E-05 (app/e2e/ble.spec.ts) runs
the real hub program through the same server.
"""

import asyncio
import importlib.util
import json
import struct
import urllib.request
from pathlib import Path

import pytest
from websockets.asyncio.client import connect

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("hubsim_server", ROOT / "tools/hubsim/server.py")
server = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(server)

ECHO = """
from pybricks.hubs import PrimeHub
from pybricks.tools import wait, read_input_byte
hub = PrimeHub()
print("E READY")
buf = ""
while True:
    b = read_input_byte()
    if b is None:
        wait(10)
        continue
    if b == 10:
        if buf == "quit":
            raise SystemExit
        print("echo %s host=%d %s" % (buf, hub.system.info()["host_connected_ble"], "x" * 30))
        buf = ""
    else:
        buf += chr(b)
"""


def parse(frame: bytes):
    if frame[0] == server.EVT_STATUS:
        return "status", struct.unpack("<I", frame[1:5])[0]
    return "stdout", frame[1:]


class Client:
    def __init__(self, ws):
        self.ws = ws
        self.stdout = b""
        self.flags = None
        self.frames = []

    async def until(self, pred, timeout=3.0):
        async def loop():
            while not pred(self):
                frame = await self.ws.recv()
                self.frames.append(frame)
                kind, val = parse(frame)
                if kind == "status":
                    self.flags = val
                else:
                    self.stdout += val
        await asyncio.wait_for(loop(), timeout)


def run(tmp_path, body):
    prog = tmp_path / "echo.py"
    prog.write_text(ECHO)

    async def main():
        srv = server.HubServer(prog)
        async with server.serve(srv.handler, "127.0.0.1", 0, process_request=srv.http) as s:
            port = s.sockets[0].getsockname()[1]
            try:
                await body(srv, port)
            finally:
                srv.shutdown()

    asyncio.run(main())


def fetch(port, path):
    """GET in a worker thread: the server shares this event loop, so a blocking call would hang."""
    return asyncio.to_thread(lambda: urllib.request.urlopen("http://127.0.0.1:%d%s" % (port, path)).read())


async def get_json(port, path):
    return json.loads(await fetch(port, path))


def test_start_stdin_stdout_status(tmp_path):
    async def body(srv, port):
        async with connect("ws://127.0.0.1:%d/hub/a" % port) as ws:
            c = Client(ws)
            await c.until(lambda c: c.flags is not None)
            assert c.flags == server.HOST_CONNECTED  # program not running yet
            await ws.send(bytes([server.CMD_START]))
            await c.until(lambda c: c.flags & server.PROGRAM_RUNNING and b"E READY\n" in c.stdout)
            await ws.send(bytes([server.CMD_STDIN]) + b"hi\n")
            await c.until(lambda c: b"echo hi host=1" in c.stdout)
            # Notifications are chunked like BLE: no stdout frame over 1 + 19 bytes.
            sizes = [len(f) for f in c.frames if f[0] == server.EVT_STDOUT]
            assert max(sizes) == 1 + server.CHUNK
            await ws.send(bytes([server.CMD_STOP]))
            await c.until(lambda c: not c.flags & server.PROGRAM_RUNNING)
        log = [line for _, line in await get_json(port, "/log/a")]
        assert log[:3] == ["# host on", "# program start", "E READY"]
        assert "# program end" in log

    run(tmp_path, body)


def test_hub_outlives_its_socket(tmp_path):
    async def body(srv, port):
        async with connect("ws://127.0.0.1:%d/hub/b" % port) as ws:
            c = Client(ws)
            await ws.send(bytes([server.CMD_START]))
            await c.until(lambda c: b"E READY\n" in c.stdout)
        await asyncio.sleep(0.2)
        state = await get_json(port, "/state/b")
        assert state["running"] and not state["host"]
        async with connect("ws://127.0.0.1:%d/hub/b" % port) as ws:
            c = Client(ws)
            await c.until(lambda c: c.flags is not None)
            assert c.flags == server.PROGRAM_RUNNING | server.HOST_CONNECTED  # same program
            await ws.send(bytes([server.CMD_STDIN]) + b"again\n")
            await c.until(lambda c: b"echo again host=1" in c.stdout)
        log = [line for _, line in await get_json(port, "/log/b")]
        assert log.count("# program start") == 1
        assert log.index("# host off") < log.index("# host on", 1)

    run(tmp_path, body)


def test_hubs_are_separate_and_clock_is_real_time(tmp_path):
    async def body(srv, port):
        async with connect("ws://127.0.0.1:%d/hub/c" % port) as a, \
                connect("ws://127.0.0.1:%d/hub/d" % port) as b:
            ca, cb = Client(a), Client(b)
            await a.send(bytes([server.CMD_START]))
            await ca.until(lambda c: b"E READY\n" in c.stdout)
            await asyncio.sleep(0.5)
            await cb.until(lambda c: c.flags is not None)
            assert not cb.flags & server.PROGRAM_RUNNING  # d never started
            t = (await get_json(port, "/state/c"))["t"]
            assert 400 <= t <= 1500  # sim ms follow the wall clock
            await a.send(bytes([server.CMD_STDIN]) + b"quit\n")  # the program exits by itself
            await ca.until(lambda c: not c.flags & server.PROGRAM_RUNNING)

    run(tmp_path, body)


def test_http_errors(tmp_path):
    async def body(srv, port):
        with pytest.raises(urllib.error.HTTPError) as e:
            await fetch(port, "/log/nope")
        assert e.value.code == 404
        assert await fetch(port, "/health") == b"ok\n"

    run(tmp_path, body)


def test_program_query_picks_a_built_program(tmp_path):
    # T8.4: e2e runs ECHO with ws://…/hub/<id>?program=echo. Only names of files in hub/dist/ count;
    # anything else (missing, a path, upper case) falls back to the server's --program.
    srv = server.HubServer(tmp_path / "default.py")
    dist = server.DIST.parent
    assert srv.program_for("program=echo") == dist / "echo.py"
    assert srv.program_for("x=1&program=mule") == dist / "mule.py"
    for q in ("", "program=nope", "program=../mule", "program=ECHO", "program="):
        assert srv.program_for(q) == tmp_path / "default.py"
