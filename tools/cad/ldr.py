"""LDraw writer, MPD reader and gear-mesh rules for Brickpilot designs.

LDraw units (LDU): 1 stud = 20 LDU, 1 plate = 8 LDU, 1 brick = 24 LDU, 1 LDU = 0.4 mm.
-Y is UP. A type-1 line places a part: 1 <colour> x y z a b c d e f g h i <part.dat>
where (a..i) is the 3x3 rotation matrix, row by row. See docs/11-DESIGN-PIPELINE.md.

Studio metas (ours, ignored by other LDraw tools):
  0 !SS REQ C1 C2 ...   requirement IDs that notes.md must trace (check.py rule 6)
  0 !SS ANGLED          the next part is intentionally not axis-aligned (check.py rule 2)
  0 !SS PITCHED         the next part rides a part turned about a horizontal axis (a lift arm),
                        so its position is off the world grid on every axis
                        (place(angled="pitched"))
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass, field

LDU_PER_STUD = 20
IDENTITY = (1, 0, 0, 0, 1, 0, 0, 0, 1)
ROT_Y90 = (0, 0, 1, 0, 1, 0, -1, 0, 0)  # quarter turn about the vertical axis
ROT_X90 = (1, 0, 0, 0, 0, -1, 0, 1, 0)  # quarter turn about the X axis
ROT_Z90 = (0, -1, 0, 1, 0, 0, 0, 0, 1)  # quarter turn about the Z axis

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
LDRAW_DIR = os.environ.get("LDRAW_DIR", os.path.join(ROOT, "design", "ldraw", "ldraw"))


def fmt(v):
    v = float(v)
    if abs(v - round(v)) < 1e-9:
        return str(int(round(v)))
    return ("%.4f" % v).rstrip("0").rstrip(".")


def matmul(a, b):
    """3x3 row-major matrices as 9-tuples."""
    return tuple(
        sum(a[r * 3 + k] * b[k * 3 + c] for k in range(3)) for r in range(3) for c in range(3)
    )


def apply(m, v):
    return tuple(m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2] for r in range(3))


# ---------------------------------------------------------------- writer
@dataclass
class Model:
    """One LDraw file (the main model or a submodel). Positions are given in studs:
    x right, y DOWN (LDraw), z toward the viewer."""

    name: str
    author: str = "Brickpilot"
    requirements: tuple = ()
    lines: list = field(default_factory=list)
    subs: list = field(default_factory=list)

    @property
    def filename(self):
        return self.name + ".ldr"

    def place(self, part, colour, pos_studs, rot=IDENTITY, angled=False):
        if not part.endswith((".dat", ".ldr")):
            part += ".dat"
        x, y, z = (p * LDU_PER_STUD for p in pos_studs)
        if angled == "pitched":
            self.lines.append("0 !SS PITCHED")
        elif angled:
            self.lines.append("0 !SS ANGLED")
        self.lines.append(
            " ".join(["1", str(colour), fmt(x), fmt(y), fmt(z)] + [fmt(r) for r in rot] + [part])
        )

    def submodel(self, name, requirements=()):
        sub = Model(name, self.author, requirements)
        self.subs.append(sub)
        return sub

    def step(self):
        self.lines.append("0 STEP")

    def comment(self, text):
        self.lines.append("0 // " + text)

    def body(self):
        head = ["0 " + self.name, "0 Name: " + self.filename, "0 Author: " + self.author]
        if self.requirements:
            head.append("0 !SS REQ " + " ".join(self.requirements))
        return head + self.lines

    def text(self):
        """Multi-part document: the main model first, then every submodel."""
        out = []
        for m in [self] + self.all_subs():
            out.append("0 FILE " + m.filename)
            out.extend(m.body())
            out.append("0 NOFILE")
        return "\n".join(out) + "\n"

    def all_subs(self):
        acc = []
        for s in self.subs:
            acc.append(s)
            acc.extend(s.all_subs())
        return acc

    def write(self, path):
        with open(path, "w") as f:
            f.write(self.text())
        return path


# ---------------------------------------------------------------- reader
@dataclass
class Placed:
    part: str  # lower-case, forward slashes, e.g. "32270.dat"
    colour: int
    pos: tuple  # world LDU
    rot: tuple  # world rotation
    angled: bool | str  # True for "0 !SS ANGLED", "pitched" for "0 !SS PITCHED"
    step: int  # main-model step index (0-based) this part appears in
    file: str  # the LDraw file holding the line
    line: int  # 1-based line number inside the .mpd


def norm_name(name):
    return name.strip().replace("\\", "/").lower()


def read_mpd(path):
    """-> (main file name, {file name: [(line no, text)]}). A plain .ldr is one file."""
    files, order, cur = {}, [], None
    with open(path) as f:
        for n, raw in enumerate(f, 1):
            s = raw.strip()
            if s.upper().startswith("0 FILE "):
                cur = norm_name(s[7:])
                files[cur] = []
                order.append(cur)
                continue
            if s.upper() == "0 NOFILE":
                cur = None
                continue
            if cur is None:
                if not order:  # plain .ldr without FILE lines
                    cur = norm_name(os.path.basename(path))
                    files[cur] = []
                    order.append(cur)
                else:
                    continue
            files[cur].append((n, s))
    return order[0], files


def requirements_of(path):
    main, files = read_mpd(path)
    reqs = []
    for lines in files.values():
        for _, s in lines:
            if s.startswith("0 !SS REQ "):
                reqs.extend(s[10:].split())
    return reqs


def flatten(path):
    """Every part in the model with its world transform. Submodels are expanded."""
    main, files = read_mpd(path)
    out = []

    def walk(name, origin, rot, colour, step_of_parent, depth):
        if depth > 32:
            raise ValueError("submodel recursion too deep at " + name)
        angled, step = False, 0
        for n, s in files[name]:
            if s == "0 STEP" or s.startswith("0 ROTSTEP"):
                step += 1
                continue
            if s == "0 !SS ANGLED":
                angled = True
            elif s == "0 !SS PITCHED":
                angled = "pitched"
                continue
            if not s.startswith("1 "):
                continue
            tok = s.split(None, 14)
            c = int(tok[1])
            c = colour if c == 16 else c
            local = tuple(float(t) for t in tok[2:5])
            m = tuple(float(t) for t in tok[5:14])
            ref = norm_name(tok[14])
            wpos = tuple(o + d for o, d in zip(origin, apply(rot, local), strict=False))
            wrot = matmul(rot, m)
            st = step if depth == 0 else step_of_parent
            if ref in files:
                walk(ref, wpos, wrot, c, st, depth + 1)
            else:
                out.append(Placed(ref, c, wpos, wrot, angled, st, name, n))
            angled = False

    walk(main, (0.0, 0.0, 0.0), IDENTITY, 16, 0, 0)
    return out


# ---------------------------------------------------------------- gears
def gear_radius_studs(teeth):
    """Pitch radius of a LEGO Technic gear, in studs."""
    return teeth / 16.0


def mesh_distance_studs(t1, t2):
    return (t1 + t2) / 16.0


def meshes(t1, t2, dx, dy, tol=0.02):
    """Do two parallel gears with centres (dx, dy) studs apart mesh properly?"""
    return abs(math.hypot(dx, dy) - mesh_distance_studs(t1, t2)) <= tol


def mesh_on_grid(t1, t2, max_studs=8):
    """Can the pair be placed on whole- or half-stud hole positions? -> (dx, dy) or None.
    Straight beams give whole studs; diagonals (e.g. 3-4-5) give the rest."""
    for dx in range(0, max_studs + 1):
        for dy in range(0, max_studs + 1):
            if meshes(t1, t2, dx, dy):
                return (dx, dy)
    return None
