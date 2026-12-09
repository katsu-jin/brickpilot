#!/usr/bin/env python3
"""Start a new Studio build from the kit (docs/builds/TEMPLATE.md).

    python tools/new_build.py sentry            hub/builds/sentry/sentry.py (BUILD = "SENTRY")
    python tools/new_build.py sentry --profile  also app/src/ui/profiles/sentry.ts

Copies hub/builds/_template/_template.py (and app/src/ui/profiles/_template.ts) with the build's
name filled in. Never overwrites. `make hub` then bundles it to hub/dist/<name>.py.
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HUB_TEMPLATE = Path("hub/builds/_template/_template.py")
APP_TEMPLATE = Path("app/src/ui/profiles/_template.ts")
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{1,15}$")


def scaffold(name: str, dst: Path = ROOT, profile: bool = False, src: Path = ROOT) -> list[Path]:
    """Write the new build's files under `dst`. Returns the paths written."""
    if not NAME_RE.match(name):
        raise ValueError("build name: 2-16 of a-z, 0-9 and _, starting with a letter (got %r)"
                         % name)
    upper = name.upper()
    hub_out = dst / "hub" / "builds" / name / (name + ".py")
    app_out = dst / "app" / "src" / "ui" / "profiles" / (name + ".ts")
    outs = [hub_out] + ([app_out] if profile else [])
    for p in outs:
        if p.exists():
            raise FileExistsError("%s already exists" % p)

    hub_src = (src / HUB_TEMPLATE).read_text()
    hub_src = hub_src.replace('BUILD = "TEMPLATE"', 'BUILD = "%s"' % upper, 1)
    hub_src = hub_src.replace("# _template.py — the smallest safe Brickpilot build",
                              "# %s.py — %s, a Brickpilot build" % (name, upper), 1)
    hub_out.parent.mkdir(parents=True, exist_ok=True)
    hub_out.write_text(hub_src)
    if profile:
        app_src = (src / APP_TEMPLATE).read_text()
        app_src = re.sub(r"\bTEMPLATE\b(?!\.md)", upper, app_src)  # not docs/builds/TEMPLATE.md
        app_out.parent.mkdir(parents=True, exist_ok=True)
        app_out.write_text(app_src)
    return outs


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("name", help="lower-case build name, e.g. sentry")
    ap.add_argument("--profile", action="store_true", help="also copy the app profile template")
    args = ap.parse_args(argv)
    try:
        outs = scaffold(args.name, profile=args.profile)
    except (ValueError, FileExistsError) as e:
        print("new_build: %s" % e, file=sys.stderr)
        return 1
    for p in outs:
        print("new_build: wrote %s" % p.relative_to(ROOT))
    print("new_build: next, docs/builds/TEMPLATE.md (\"Add a build\"), then make check")
    return 0


if __name__ == "__main__":
    sys.exit(main())
