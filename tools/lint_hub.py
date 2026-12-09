#!/usr/bin/env python3
"""Static checks for hub code (08-TESTING §3).

1. mpy-cross compiles the file (MicroPython >= 1.23, mpy v6.x).
2. The file is under 40 KB.
3. No forbidden constructs: f-strings, `import math`, `import time`, async/await,
   input(), time.sleep, and bare `except:` / `except BaseException:` that swallow
   KeyboardInterrupt and SystemExit (the hub's stop button relies on them).
"""

from __future__ import annotations

import argparse
import ast
import io
import re
import shutil
import subprocess
import sys
import tempfile
import tokenize
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAX_BYTES = 40 * 1024
BANNED_MODULES = {"math": "use umath", "time": "use pybricks.tools (wait, StopWatch)"}


def find_mpy_cross() -> str | None:
    beside = Path(sys.executable).with_name("mpy-cross")
    if beside.exists():
        return str(beside)
    return shutil.which("mpy-cross")


def _fstring_lines(src: str) -> list[int]:
    fstart = getattr(tokenize, "FSTRING_START", None)  # Python 3.12+
    lines = []
    for tok in tokenize.generate_tokens(io.StringIO(src).readline):
        if fstart is not None and tok.type == fstart:
            lines.append(tok.start[0])
        elif tok.type == tokenize.STRING:
            prefix = re.match(r"[A-Za-z]*", tok.string).group().lower()
            if "f" in prefix:
                lines.append(tok.start[0])
    return lines


def _reraises(handler: ast.ExceptHandler) -> bool:
    return any(isinstance(n, ast.Raise) and n.exc is None for n in ast.walk(handler))


def lint_source(src: str, name: str = "<hub>") -> list[str]:
    """Return one message per forbidden construct, as 'name:line: message'."""
    problems = ["%s:%d: f-string (use %% formatting)" % (name, n) for n in _fstring_lines(src)]
    tree = ast.parse(src, name)
    for node in ast.walk(tree):
        line = getattr(node, "lineno", 0)
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".")[0]
                if root in BANNED_MODULES:
                    problems.append(
                        "%s:%d: import %s (%s)" % (name, line, root, BANNED_MODULES[root])
                    )
        elif isinstance(node, ast.ImportFrom):
            root = (node.module or "").split(".")[0]
            if root in BANNED_MODULES:
                problems.append(
                    "%s:%d: from %s import (%s)" % (name, line, root, BANNED_MODULES[root])
                )
        elif isinstance(node, (ast.AsyncFunctionDef, ast.Await, ast.AsyncFor, ast.AsyncWith)):
            problems.append("%s:%d: async/await is not allowed on the hub" % (name, line))
        elif isinstance(node, ast.Call):
            f = node.func
            if isinstance(f, ast.Name) and f.id == "input":
                problems.append("%s:%d: input() blocks (use LineReader)" % (name, line))
            if (
                isinstance(f, ast.Attribute)
                and f.attr == "sleep"
                and isinstance(f.value, ast.Name)
                and f.value.id == "time"
            ):
                problems.append("%s:%d: time.sleep (use wait)" % (name, line))
        elif isinstance(node, ast.ExceptHandler):
            catches_all = node.type is None or (
                isinstance(node.type, ast.Name) and node.type.id == "BaseException"
            )
            if catches_all and not _reraises(node):
                problems.append(
                    "%s:%d: bare except swallows SystemExit/KeyboardInterrupt "
                    "(catch Exception or re-raise)" % (name, line)
                )
    return sorted(problems, key=lambda p: int(p.split(":")[1]))


def compile_mpy(path: Path) -> str | None:
    """Return an error message, or None if mpy-cross compiled the file."""
    exe = find_mpy_cross()
    if not exe:
        return "mpy-cross not found (run `make setup`)"
    with tempfile.TemporaryDirectory() as tmp:
        res = subprocess.run(
            [exe, "-o", str(Path(tmp) / "out.mpy"), str(path)], capture_output=True, text=True
        )
    if res.returncode != 0:
        return "mpy-cross failed:\n" + (res.stderr or res.stdout).strip()
    return None


def check_file(path: Path) -> list[str]:
    problems = []
    size = path.stat().st_size
    if size >= MAX_BYTES:
        problems.append("%s: %d bytes, budget is < %d" % (path, size, MAX_BYTES))
    err = compile_mpy(path)
    if err:
        problems.append("%s: %s" % (path, err))
    problems += lint_source(path.read_text(), str(path))
    return problems


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("files", nargs="*", default=[str(ROOT / "hub" / "dist" / "mule.py")])
    args = ap.parse_args(argv)
    problems = []
    for f in args.files:
        path = Path(f)
        if not path.exists():
            problems.append("%s: missing (run `make hub`)" % f)
            continue
        problems += check_file(path)
        if not problems:
            print("lint_hub: %s ok (%d bytes)" % (f, path.stat().st_size))
    for p in problems:
        print(p, file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
