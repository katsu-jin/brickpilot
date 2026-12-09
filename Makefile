# Brickpilot — every command goes through make (`make help` lists them).
.DEFAULT_GOAL := help
.PHONY: help setup check hub new-build hub-check test-hub test-app e2e dev build preview deploy-hub \
        design-setup design-model design-check design-render design-view app-model

VENV   := .venv
PY     := $(VENV)/bin/python
BIN    := $(VENV)/bin
APP    := app
BUILD  ?= mule
HUB_OUT := hub/dist/$(BUILD).py
# CI sets PW_DEPS=--with-deps to pull Chromium's system libraries on Linux.
PW_DEPS ?=

help:
	@echo "setup       venv (Python 3.12 via uv) + npm ci + Playwright Chromium"
	@echo "check       hub-check test-hub test-app e2e  (must be green before a task is done)"
	@echo "hub         bundle hub/lib + every hub/builds/<name> -> hub/dist/<name>.py"
	@echo "hub-check   hub + mpy-cross compile + size + lint"
	@echo "test-hub    pytest"
	@echo "test-app    eslint + prettier + tsc + vitest"
	@echo "e2e         Playwright on phone viewports"
	@echo "dev / build / preview   Vite"
	@echo "icons       regenerate the app icon SVGs + PNGs (tools/make_icons.py, needs Chrome)"
	@echo "deploy-hub  upload hub/dist/<BUILD>.py (default mule) to the hub named MULE (needs CONFIRM=1)"
	@echo "new-build NAME=sentry        start a build from the kit (docs/builds/TEMPLATE.md)"
	@echo "design-setup                 LDraw library + Rebrickable inventories -> design/inventory/owned.csv"
	@echo "design-check PART=claw       regenerate design/<part>/*.mpd, then the design rules (docs/11)"
	@echo "design-render PART=claw      PNG views + one per build step -> design/<part>/renders/"
	@echo "design-view PART=claw        interactive 3D viewer on http://127.0.0.1:5180"
	@echo "app-model                    MULE stand-in -> app/public/models/ (the Demo's 3D view)"

setup:
	@command -v uv >/dev/null || { echo "uv not found: https://docs.astral.sh/uv/"; exit 1; }
	@test -x $(PY) || uv venv --python 3.12 $(VENV)
	uv pip install --python $(PY) -r pyproject.toml --extra dev
	cd $(APP) && npm ci --no-fund --no-audit
	cd $(APP) && npx playwright install $(PW_DEPS) chromium

check: hub-check test-hub test-app e2e
	@echo "make check: all green"

hub:
	@$(PY) tools/bundle_hub.py --all

new-build:
	@test -n "$(NAME)" || { echo "usage: make new-build NAME=sentry [PROFILE=1]"; exit 1; }
	@$(PY) tools/new_build.py $(NAME) $(if $(PROFILE),--profile)

# ruff for our CPython tooling and tests; lint_hub for the hub bundle
# (mpy-cross compile, < 40 KB, forbidden constructs).
hub-check: hub
	@$(BIN)/ruff check .
	@$(PY) tools/lint_hub.py hub/dist/*.py

test-hub:
	PATH="$(CURDIR)/$(BIN):$$PATH" $(BIN)/pytest

test-app:
	cd $(APP) && npm run -s lint && npm run -s typecheck && npm run -s test

e2e: hub
	cd $(APP) && npm run -s e2e

dev:
	cd $(APP) && npm run dev

build:
	cd $(APP) && npm run build

preview:
	cd $(APP) && npm run preview

icons:
	@$(PY) tools/make_icons.py

# Starts nothing (--no-start), but the human must still confirm the robot is clear (CLAUDE.md Safety).
deploy-hub: hub-check
	@if [ "$(CONFIRM)" != "1" ]; then \
	  echo "deploy-hub: ask the human first. Robot clear (wheels lifted or on the floor, nothing in the claw)?"; \
	  echo "            Then run: make deploy-hub CONFIRM=1"; exit 1; fi
	@test -x $(BIN)/pybricksdev || uv pip install --python $(PY) -r pyproject.toml --extra hw
	$(BIN)/pybricksdev run ble --name MULE $(HUB_OUT) --no-start

# ---- LEGO design pipeline (docs/11-DESIGN-PIPELINE.md). Not part of `check`: needs the LDraw download.
design-setup:
	$(PY) tools/cad/fetch_ldraw.py
	$(PY) tools/cad/fetch_inventory.py

design-model:
	@test -n "$(PART)" || { echo "usage: make $(MAKECMDGOALS) PART=<part>"; exit 2; }
	@test -d design/ldraw/ldraw || { echo "run make design-setup first"; exit 2; }
	$(PY) design/$(PART)/$(patsubst _%,%,$(PART)).py

design-check: design-model
	$(PY) tools/cad/check.py $(PART)

design-render: design-model
	node tools/cad/render.mjs $(PART)

design-view: design-model
	node tools/cad/render.mjs $(PART) --view

app-model:
	$(MAKE) design-check PART=mule
	$(PY) tools/cad/geometry.py pack-app design/mule/mule.mpd app/public/models mule
