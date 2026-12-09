"""Hub simulator server for e2e (08-TESTING §5, E-05).

Runs the real hub program (hub/dist/mule.py) on the Pybricks mock in real time and speaks the
Pybricks BLE profile over a WebSocket, so app/e2e/fakeBluetooth.ts can stand in for a hub.

    ws://127.0.0.1:8779/hub/<id>   one simulated hub per id (parallel tests never share one)
        ?program=<name>            runs hub/dist/<name>.py instead of --program (T8.4: e.g. echo);
                                   fixed when the hub is first made
        app → hub: each binary frame is one raw GATT write to the command characteristic:
                   0x06 + stdin bytes, 0x01 [slot] start program, 0x00 stop program
        hub → app: each binary frame is one notification: 0x01 + stdout chunk (≤ 19 bytes),
                   0x00 + u32 flags (LE) + program id (on connect, on change, every 500 ms)
    GET /health                    "ok"
    GET /log/<id>                  JSON [[t_ms, line], …]: everything the program printed, plus
                                   "# …" lines from the server (host on/off, program start/end)
    GET /state/<id>                JSON {t, host, running, moving, pose}

A hub outlives its sockets: closing the socket only turns the host off (the hub's
watchdog and rejoin rules take it from there), so a reconnect finds the same program.

    python tools/hubsim/server.py --port 8779 [--program hub/dist/mule.py]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import runpy
import struct
import sys
import threading
import time
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests" / "hub" / "mock"))  # the Pybricks mock wins (08 §1)

from websockets.asyncio.server import ServerConnection, serve  # noqa: E402
from websockets.http11 import Request, Response  # noqa: E402
from world import SimDone, World  # noqa: E402

DIST = ROOT / "hub" / "dist" / "mule.py"
PROGRAM_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
EVT_STATUS, EVT_STDOUT = 0x00, 0x01
CMD_STOP, CMD_START, CMD_STDIN = 0x00, 0x01, 0x06
PROGRAM_RUNNING, HOST_CONNECTED = 1 << 6, 1 << 9
CHUNK = 19  # stdout bytes per notification (BLE default MTU 23 - 3 - 1 opcode)
STATUS_EVERY_S = 0.5
MAX_LAG_S = 0.1  # further behind than this: let sim time slip instead of bursting to catch up


class RealtimeWorld(World):
    """A World whose clock follows the wall clock. Stop and shutdown arrive through flags."""

    def __init__(self, **kw):
        super().__init__(**kw)
        self.stop_requested = False
        self.shutdown = False
        self._wall0 = time.monotonic()
        self._t0 = 0

    def rebase(self):
        self._wall0 = time.monotonic()
        self._t0 = self.t

    def _step(self, dt_ms):
        if self.shutdown:
            raise SimDone()
        if self.stop_requested:
            self.stop_requested = False
            raise SystemExit  # what Pybricks raises in the program on a stop command
        super()._step(dt_ms)
        lag = self._wall0 + (self.t - self._t0) / 1000 - time.monotonic()
        if lag > 0:
            time.sleep(lag)
        elif lag < -MAX_LAG_S:
            self._wall0 -= lag  # fell behind (load): treat the gap as paused time


class Hub:
    def __init__(self, hub_id: str, program: Path, loop: asyncio.AbstractEventLoop):
        self.id = hub_id
        self.program = program
        self.loop = loop
        self.world = RealtimeWorld()
        self.world.add_walls(1500.0)  # arena3m, like the contract scenarios
        self.program_id = 0
        self.running = False
        self.thread: threading.Thread | None = None
        self.outboxes: set[asyncio.Queue] = set()

    # ---- called on the event loop
    @property
    def flags(self) -> int:
        return (PROGRAM_RUNNING if self.running else 0) | (HOST_CONNECTED if self.outboxes else 0)

    def status_frame(self) -> bytes:
        return bytes([EVT_STATUS]) + struct.pack("<I", self.flags) + bytes([self.program_id])

    def broadcast(self, frame: bytes) -> None:
        for q in self.outboxes:
            q.put_nowait(frame)

    def note(self, text: str) -> None:
        self.world.stdout.append((self.world.t, "# " + text))

    def set_host(self, on: bool) -> None:
        self.world.host_ble = on
        self.note("host " + ("on" if on else "off"))

    def start(self, slot: int = 0) -> None:
        if self.running:
            return
        w = self.world
        w._stdin.clear()  # nothing written while no program ran reaches the new one
        w.stop_requested = False
        self.program_id = slot
        self.running = True
        self.note("program start")
        self.thread = threading.Thread(target=self._run, name="hub-" + self.id, daemon=True)
        self.thread.start()

    def stop(self) -> None:
        if self.running:
            self.world.stop_requested = True

    def write(self, data: bytes) -> None:
        if not data:
            return
        if data[0] == CMD_STDIN:
            if self.running:
                self.world._stdin.extend(data[1:])  # deque.extend is thread-safe
        elif data[0] == CMD_START:
            self.start(data[1] if len(data) > 1 else 0)
            self.broadcast(self.status_frame())
        elif data[0] == CMD_STOP:
            self.stop()

    def _ended(self) -> None:
        self.running = False
        self.note("program end")
        self.broadcast(self.status_frame())

    def _stdout(self, data: bytes) -> None:
        for i in range(0, len(data), CHUNK):
            self.broadcast(bytes([EVT_STDOUT]) + data[i : i + CHUNK])

    # ---- the program thread
    def _run(self) -> None:
        w = self.world

        def capture(*args, sep=" ", end="\n", file=None, flush=False):
            line = sep.join(str(a) for a in args)
            w.stdout.append((w.t, line))
            self.loop.call_soon_threadsafe(self._stdout, (line + end).encode())

        w.activate()
        w.rebase()
        try:
            w.fire_due()
            runpy.run_path(str(self.program), init_globals={"print": capture},
                           run_name="__main__")
        except (SimDone, SystemExit):
            pass
        except BaseException:  # noqa: BLE001 (a crash is printed, as Pybricks does)
            for ln in traceback.format_exc().splitlines():
                capture(ln)
        finally:
            w.deactivate()
            if not w.shutdown:
                self.loop.call_soon_threadsafe(self._ended)


class HubServer:
    def __init__(self, program: Path = DIST):
        self.program = Path(program)
        self.hubs: dict[str, Hub] = {}

    def program_for(self, query: str) -> Path:
        """`program=<name>` → hub/dist/<name>.py if it exists, else the server's default."""
        for part in query.split("&"):
            key, _, name = part.partition("=")
            path = DIST.parent / (name + ".py")
            if key == "program" and PROGRAM_RE.match(name) and path.is_file():
                return path
        return self.program

    def hub(self, hub_id: str, program: Path | None = None) -> Hub:
        if hub_id not in self.hubs:
            self.hubs[hub_id] = Hub(hub_id, program or self.program, asyncio.get_running_loop())
        return self.hubs[hub_id]

    def http(self, connection: ServerConnection, request: Request) -> Response | None:
        path = request.path.split("?", 1)[0]
        if path.startswith("/hub/"):
            return None  # WebSocket upgrade
        if path == "/health":
            return connection.respond(200, "ok\n")
        for prefix in ("/log/", "/state/"):
            if path.startswith(prefix):
                hub = self.hubs.get(path[len(prefix):])
                if hub is None:
                    return connection.respond(404, "no such hub\n")
                w = hub.world
                body = (
                    list(w.stdout) if prefix == "/log/" else
                    {"t": w.t, "host": w.host_ble, "running": hub.running,
                     "moving": w.moving(), "pose": [round(v, 1) for v in w.pose]}
                )
                return connection.respond(200, json.dumps(body) + "\n")
        return connection.respond(404, "not found\n")

    async def handler(self, ws: ServerConnection) -> None:
        path, _, query = ws.request.path.partition("?")
        hub = self.hub(path[len("/hub/"):], self.program_for(query))
        outbox: asyncio.Queue = asyncio.Queue()
        hub.outboxes.add(outbox)
        hub.set_host(True)

        async def pump():
            while True:
                await ws.send(await outbox.get())

        async def status():
            while True:
                outbox.put_nowait(hub.status_frame())
                await asyncio.sleep(STATUS_EVERY_S)

        tasks = [asyncio.create_task(pump()), asyncio.create_task(status())]
        try:
            async for msg in ws:
                if isinstance(msg, bytes):
                    hub.write(msg)
        finally:
            for t in tasks:
                t.cancel()
            hub.outboxes.discard(outbox)
            if not hub.outboxes:
                hub.set_host(False)

    def shutdown(self) -> None:
        for hub in self.hubs.values():
            hub.world.shutdown = True


async def main(port: int, program: Path) -> None:
    srv = HubServer(program)
    async with serve(srv.handler, "127.0.0.1", port, process_request=srv.http) as server:
        print("hubsim: ws://127.0.0.1:%d/hub/<id> running %s" % (port, program), flush=True)
        try:
            await server.serve_forever()
        finally:
            srv.shutdown()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--port", type=int, default=8779)
    ap.add_argument("--program", type=Path, default=DIST)
    args = ap.parse_args()
    try:
        asyncio.run(main(args.port, args.program))
    except KeyboardInterrupt:
        pass
