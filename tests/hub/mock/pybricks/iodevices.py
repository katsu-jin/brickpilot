"""Mock of pybricks.iodevices: PUPDevice(port).info() for device detection."""

import world as _world


class PUPDevice:
    def __init__(self, port):
        self._dev = _world.get().device(port)  # OSError(ENODEV) if the port is empty

    def info(self):
        return {"id": self._dev.id}
