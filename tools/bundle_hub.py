#!/usr/bin/env python3
"""Bundle hub/lib/studio_core.py + hub/builds/<build>/<build>.py into hub/dist/<build>.py.

The result is one file you can paste into Pybricks Code or upload with pybricksdev.
The header stamps version, git hash and date. If only the header would change
(same code, new commit or new day), the file is left alone so git stays clean.
"""

from __future__ import annotations

import argparse
import ast
import datetime as dt
import io
import re
import subprocess
import sys
import tokenize
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LIB = ROOT / "hub" / "lib" / "studio_core.py"
HEADER_END = "# ---- end of header ----\n"
IMPORT_RE = re.compile(r"^from studio_core import \*.*\n?", re.M)
VERSION_RE = re.compile(r'^VERSION\s*=\s*"([^"]+)"', re.M)
CONFIG_START = "# ================= CONFIG"
CONFIG_END = "# ====================================================================="


def slim(src: str) -> str:
    """Drop comments, docstrings and blank lines, so the hub file stays under 40 KB.

    The CONFIG block keeps its comments (the "wrong if ..." hints for people editing the
    pasted file in Pybricks Code). Text inside strings is never touched. A docstring that is
    a body's only statement becomes `pass`.
    """
    lines = src.splitlines(keepends=True)
    keep_from = {}  # line number (1-based) -> column where a dropped comment starts
    in_string = set()  # lines inside (or ending) a multi-line string: leave them alone
    for tok in tokenize.generate_tokens(io.StringIO(src).readline):
        if tok.type == tokenize.COMMENT:
            keep_from[tok.start[0]] = tok.start[1]
        elif tok.type == tokenize.STRING and tok.end[0] > tok.start[0]:
            in_string.update(range(tok.start[0] + 1, tok.end[0] + 1))
    docs = {}  # first line -> (last line, replacement)
    for node in ast.walk(ast.parse(src)):
        body = getattr(node, "body", None)
        if not (isinstance(body, list) and body and isinstance(body[0], ast.Expr)):
            continue
        v = body[0].value
        if isinstance(v, ast.Constant) and isinstance(v.value, str):
            pad = " " * body[0].col_offset
            docs[body[0].lineno] = (body[0].end_lineno, "" if len(body) > 1 else pad + "pass\n")
    out = []
    config = False
    skip_to = 0
    for n, line in enumerate(lines, 1):
        if n <= skip_to:
            continue
        if n in docs:
            skip_to, repl = docs[n]
            if repl:
                out.append(repl)
            continue
        if line.startswith(CONFIG_START):
            config = True
        if n in in_string or config:
            out.append(line)
        else:
            if n in keep_from:
                line = line[: keep_from[n]].rstrip() + "\n"
            if line.strip():
                out.append(line)
        if config and line.startswith(CONFIG_END):
            config = False
    return "".join(out)


def git_hash(root: Path) -> str:
    try:
        out = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=root,
            capture_output=True,
            text=True,
            check=True,
        )
        return out.stdout.strip() or "unknown"
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def make_body(lib_src: str, build_src: str, build: str) -> str:
    if not IMPORT_RE.search(build_src):
        raise SystemExit("bundle_hub: build file must contain 'from studio_core import *'")
    build_src = IMPORT_RE.sub("", build_src)
    return (
        "# ===== hub/lib/studio_core.py =====\n"
        + lib_src.rstrip()
        + "\n\n\n# ===== hub/builds/%s/%s.py =====\n" % (build, build)
        + build_src.rstrip()
        + "\n"
    )


def reindent(src: str, width: int = 2) -> str:
    """Re-indent to `width` spaces per block level (4-space source would cost ~10 KB on the hub).

    Lines inside multi-line strings are left alone; bracket continuation lines get the block
    indent plus two steps.
    """
    lines = src.splitlines(keepends=True)
    new_indent = {}  # line number -> indent
    in_string = set()
    level = 0
    depth = 0  # open brackets
    line_start = True
    for tok in tokenize.generate_tokens(io.StringIO(src).readline):
        if tok.type == tokenize.OP and tok.string in "([{":
            depth += 1
        elif tok.type == tokenize.OP and tok.string in ")]}":
            depth -= 1
        if tok.type == tokenize.INDENT:
            level += 1
            continue
        if tok.type == tokenize.DEDENT:
            level -= 1
            continue
        if tok.type == tokenize.STRING and tok.end[0] > tok.start[0]:
            in_string.update(range(tok.start[0] + 1, tok.end[0] + 1))
        row = tok.start[0]
        if tok.type in (tokenize.NL, tokenize.NEWLINE, tokenize.ENDMARKER, tokenize.COMMENT):
            if tok.type == tokenize.NEWLINE or (tok.type == tokenize.NL and depth == 0):
                line_start = True
            continue
        if row not in new_indent and row not in in_string:
            new_indent[row] = width * level + (0 if line_start else 2 * width)
        line_start = False
    out = []
    for n, line in enumerate(lines, 1):
        if n in new_indent and line.strip():
            line = " " * new_indent[n] + line.lstrip(" ")
        out.append(line)
    return "".join(out)


def make_slim_body(lib_src: str, build_src: str, build: str) -> str:
    return reindent(slim(make_body(lib_src, build_src, build)))


def make_header(build: str, version: str, ghash: str, date: str) -> str:
    return (
        "# GENERATED by tools/bundle_hub.py. DO NOT EDIT: edit hub/lib/ and hub/builds/%s/.\n"
        "# build=%s version=%s git=%s date=%s\n"
        % (build, build.upper(), version, ghash, date)
        + HEADER_END
    )


def bundle(build: str = "mule", root: Path = ROOT, out: Path | None = None) -> tuple[Path, bool]:
    """Write the bundle. Returns (path, written); written=False means the code was unchanged."""
    lib_src = (root / "hub" / "lib" / "studio_core.py").read_text()
    build_src = (root / "hub" / "builds" / build / (build + ".py")).read_text()
    m = VERSION_RE.search(build_src)
    version = m.group(1) if m else "0.0.0"
    body = make_slim_body(lib_src, build_src, build)
    out = out or root / "hub" / "dist" / (build + ".py")

    if out.exists():
        old = out.read_text()
        if HEADER_END in old and old.split(HEADER_END, 1)[1] == body:
            return out, False

    header = make_header(build, version, git_hash(root), dt.date.today().isoformat())
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(header + body)
    return out, True


def builds(root: Path = ROOT) -> list[str]:
    """Every build under hub/builds/ (a folder holding <name>/<name>.py). `_template` is the kit's
    copy source, not a build: tests/hub/test_template.py checks it instead."""
    return sorted(
        p.name
        for p in (root / "hub" / "builds").iterdir()
        if not p.name.startswith(("_", ".")) and (p / (p.name + ".py")).is_file()
    )


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--build", default="mule")
    ap.add_argument("--all", action="store_true", help="bundle every build in hub/builds/")
    args = ap.parse_args(argv)
    for build in builds() if args.all else [args.build]:
        path, written = bundle(build)
        size = path.stat().st_size
        state = "written" if written else "unchanged"
        print("bundle_hub: %s %s (%d bytes)" % (path.relative_to(ROOT), state, size))
    return 0


if __name__ == "__main__":
    sys.exit(main())
