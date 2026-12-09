# Brickpilot

A phone remote for robots built from a **LEGO® SPIKE™ Prime** set (45678) and its Expansion Set (45681). It is a web app (PWA) that talks to the hub over Bluetooth, with live sensors, a map, autonomous behaviours and a test bench. You don't need the LEGO app.

**Open it:** https://katsu-jin.github.io/brickpilot/ (Chrome on Android or desktop. Web Bluetooth isn't available in iOS browsers.) **Demo** mode runs a simulated robot, so you can try every screen without a hub.

*For LEGO® SPIKE™ Prime. Not made, sponsored or endorsed by the LEGO Group.*

## What's here
| Path | What it is |
|---|---|
| `app/` | The phone app: Vite + TypeScript + Preact. `src/core/` is framework-free (BLE, protocol, simulator, map). |
| `hub/` | Hub programs for [Pybricks](https://pybricks.com) MicroPython. `lib/studio_core.py` is shared; `builds/mule/` is the first robot, MULE (drive, lift, claw, distance and floor sensors). `dist/` holds the generated single files. |
| `tests/` | pytest with a Pybricks mock and a 2-D world, plus shared contract scenarios that both the hub simulator and the app's virtual robot must pass. |
| `tools/` | The hub bundler and linter, the hub simulator, and LDraw CAD tools. |
| `design/` | The LEGO models as Python that writes LDraw (`.mpd`), plus the parts lists. |

## Run it
```sh
make setup      # Python venv + npm install + Playwright browsers
make dev        # app dev server; desktop Chrome can connect to a real hub
make check      # hub bundle + lint, hub tests, app tests, e2e
make hub        # bundle hub/dist/mule.py
```
To run MULE, flash the hub with Pybricks firmware and load `hub/dist/mule.py` (in Pybricks Code, or with `pybricksdev`). The hub keeps the safety features: watchdog, e-stop, tilt cut-off, collision guard and motion timeouts. The centre button stops the program.

## Licence
MIT, see [LICENSE](LICENSE). The app's 3D model embeds LDraw parts (CC BY 2.0 / 4.0): see [NOTICE](NOTICE).
