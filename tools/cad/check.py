"""Design rules for a LEGO model (docs/11-DESIGN-PIPELINE.md). Non-zero exit on failure.

usage: check.py <part>            checks design/<part>/*.mpd
       check.py path/to/x.mpd

Rules: 1 BOM <= owned (substitutions printed) · 2 grid + axis-aligned rotations ·
3 gear meshing · 4 rough bounding-box overlaps
(open frames as their rails, PIECES as their solid boxes) · 6 requirement trace in notes.md.
Rule 5 (motion envelope) is the variant renders from render.mjs, looked at by a person.
"""

from __future__ import annotations

import csv
import glob
import math
import os
import re
import sys
from collections import Counter
from dataclasses import dataclass, field

sys.path.insert(0, os.path.dirname(__file__))
from geometry import Library  # noqa: E402
from ldr import LDU_PER_STUD, ROOT, apply, flatten, requirements_of  # noqa: E402

INV = os.path.join(ROOT, "design", "inventory")

# Technic gears by LDraw id -> (teeth, kind). kind "spur"/"double" mesh parallel;
# "bevel" meshes only at right angles (flagged for manual review).
GEARS = {
    "3647": (8, "spur"),
    "94925": (16, "spur"),
    "3648": (24, "spur"),
    "32270": (12, "double"),
    "18575": (20, "double"),
    "32269": (20, "double"),
    "35185": (20, "double"),
    "46372": (28, "double"),
    "32498": (36, "double"),
    "6589": (12, "bevel"),
    "32198": (20, "bevel"),
    "32198a": (20, "bevel"),
}
RACKS = {"87761", "64781", "24121", "3743"}
CONNECTOR_WORDS = ("pin", "axle", "bush", "connector")
GRID_XZ = 10  # half a stud
GRID_Y = 4  # half a plate; Technic parts also land on 10
OVERLAP_TOL = 4.0  # LDU of interpenetration allowed on every axis
MESH_TOL = 0.02  # studs


@dataclass
class Report:
    errors: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    info: list = field(default_factory=list)
    bom: Counter = field(default_factory=Counter)

    @property
    def ok(self):
        return not self.errors


def part_id(name):
    return name[:-4] if name.endswith(".dat") else name


def base_id(pid):
    """Mould id without the cable/print/decoration suffix: 54675c01 -> 54675, 49295p01 -> 49295."""
    return re.sub(r"(c|p|d)\d\d+$", "", pid)


def load_owned(path=None):
    owned = Counter()
    with open(path or os.path.join(INV, "owned.csv")) as f:
        for r in csv.DictReader(f):
            owned[(r["ldraw_id"], int(r["colour_code"]))] += int(r["qty"])
    return owned


def load_subs(path=None):
    path = path or os.path.join(INV, "substitutions.csv")
    subs = []
    if os.path.exists(path):
        with open(path) as f:
            for r in csv.DictReader(f):
                subs.append(
                    (
                        r["ldraw_id"],
                        int(r["model_colour"]),
                        int(r["owned_colour"]),
                        r.get("note", ""),
                    )
                )
    return subs


# ------------------------------------------------------------------ rule 1
def check_bom(parts, owned, subs, rep):
    need = Counter((part_id(p.part), p.colour) for p in parts)
    rep.bom = need
    stock = Counter(owned)
    for (pid, col), qty in sorted(need.items()):
        key = (pid, col)
        if stock[key] < qty:  # try the same mould under another LDraw suffix
            for (opid, ocol), _oqty in owned.items():
                if (
                    ocol == col
                    and opid != pid
                    and base_id(opid) == base_id(pid)
                    and stock[(opid, ocol)] > 0
                ):
                    key = (opid, ocol)
                    if opid != pid:
                        rep.info.append("BOM: %s counted against owned variant %s" % (pid, opid))
                    break
        take = min(qty, stock[key])
        stock[key] -= take
        short = qty - take
        for sid, mc, oc, note in subs:
            if short and mc == col and sid in (pid, "*") and stock[(pid, oc)] > 0:
                t = min(short, stock[(pid, oc)])
                stock[(pid, oc)] -= t
                short -= t
                rep.warnings.append(
                    "BOM substitution: %d x %s colour %d -> owned colour %d %s"
                    % (t, pid, col, oc, note)
                )
        if short:
            have = sum(q for (op, _), q in owned.items() if base_id(op) == base_id(pid))
            rep.errors.append(
                "BOM: need %d x %s in colour %d, short by %d "
                "(you own %d of that mould in any colour)" % (qty, pid, col, short, have)
            )


# ------------------------------------------------------------------ rule 2
def check_grid(parts, rep, lib=None):
    """Half-stud grid. A part at most half a stud thick on an axis (1/2 bush, thin
    liftarm, 1/2 pin) may sit on a quarter stud there: it fills a half-stud gap.
    An ANGLED part rides a turned part (a jaw, or a pin in a jaw), so its x/z position
    follows the turn and only y is checked. A PITCHED part rides a part turned about a
    horizontal axis (a claw on a lift arm), so no axis of its position is checked."""
    for p in parts:
        bb = lib.world_bbox(p.part, p.pos, p.rot) if lib else None
        thin = [bb is not None and bb[1][i] - bb[0][i] <= GRID_XZ + 1 for i in range(3)]
        x, y, z = p.pos
        off = [
            n
            for n, v, i in (("x", x, 0), ("z", z, 2))
            if not p.angled and not on_grid(v, GRID_XZ / 2 if thin[i] else GRID_XZ)
        ]
        if p.angled != "pitched" and not (
            on_grid(y, GRID_Y) or on_grid(y, GRID_XZ / 2 if thin[1] else GRID_XZ)
        ):
            off.append("y")
        if off:
            rep.errors.append(
                "grid: %s at %s is off the half-stud grid on %s (%s line %d)"
                % (p.part, fmtv(p.pos), "/".join(off), p.file, p.line)
            )
        if not p.angled and any(min(abs(r), abs(abs(r) - 1)) > 1e-6 for r in p.rot):
            rep.errors.append(
                "grid: %s is rotated off-axis without '0 !SS ANGLED' (%s line %d)"
                % (p.part, p.file, p.line)
            )


def on_grid(v, g):
    return abs(v / g - round(v / g)) <= 1e-6


def fmtv(v):
    return "(%s)" % ", ".join("%g" % round(c, 2) for c in v)


# ------------------------------------------------------------------ rule 3
def gear_axis(lib, p):
    """World axle direction: the thinnest dimension of the gear's local bounding box."""
    box = lib.bbox(p.part)
    ext = [box[1][i] - box[0][i] for i in range(3)]
    i = ext.index(min(ext))
    local = [0.0, 0.0, 0.0]
    local[i] = 1.0
    return apply(p.rot, local), min(ext)


def check_gears(parts, lib, rep):
    gears = [(p, GEARS[part_id(p.part)]) for p in parts if part_id(p.part) in GEARS]
    racks = [p for p in parts if part_id(p.part) in RACKS]
    for i in range(len(gears)):
        for j in range(i + 1, len(gears)):
            (a, (ta, ka)), (b, (tb, kb)) = gears[i], gears[j]
            ax, wa = gear_axis(lib, a)
            bx, wb = gear_axis(lib, b)
            d = [b.pos[k] - a.pos[k] for k in range(3)]
            dot = abs(sum(ax[k] * bx[k] for k in range(3)))
            name = "%s(%dT) + %s(%dT)" % (a.part, ta, b.part, tb)
            if dot > 0.99:  # parallel axles
                axial = abs(sum(d[k] * ax[k] for k in range(3)))
                if axial > (wa + wb) / 2:
                    continue  # different planes: no contact
                radial = math.sqrt(max(0.0, sum(c * c for c in d) - axial * axial)) / LDU_PER_STUD
                if radial < 0.25:  # one axle: they turn together, never mesh
                    if axial < (wa + wb) / 2 - OVERLAP_TOL:
                        rep.errors.append(
                            "gears: %s share an axle and overlap by %.3g LDU (lines %d, %d)"
                            % (name, (wa + wb) / 2 - axial, a.line, b.line)
                        )
                    else:
                        rep.info.append("gears: %s on the same axle" % name)
                    continue
                ideal = (ta + tb) / 16.0
                outer = (ta + 2) / 16.0 + (tb + 2) / 16.0
                if abs(radial - ideal) <= MESH_TOL:
                    if "bevel" in (ka, kb):
                        rep.warnings.append(
                            "gears: %s mesh side by side but one is a single bevel; check in Studio"
                            % name
                        )
                    else:
                        rep.info.append("gears: %s mesh at %.3g studs" % (name, radial))
                elif radial < outer:
                    rep.errors.append(
                        "gears: %s are %.3g studs apart; they need exactly %.3g to mesh "
                        "(lines %d, %d)" % (name, radial, ideal, a.line, b.line)
                    )
            elif dot < 0.01:  # perpendicular: bevel pair?
                dist = math.sqrt(sum(c * c for c in d)) / LDU_PER_STUD
                if dist < (ta + tb) / 16.0 + 0.5:
                    rep.warnings.append(
                        "gears: %s at right angles (bevel mesh?) - check in Studio" % name
                    )
    for r in racks:
        for g, (t, _) in gears:
            dist = math.sqrt(sum((g.pos[k] - r.pos[k]) ** 2 for k in range(3))) / LDU_PER_STUD
            if dist < 8:
                rep.warnings.append(
                    "gears: rack %s near %s(%dT) - rack meshes are checked in Studio"
                    % (r.part, g.part, t)
                )


# ------------------------------------------------------------------ rule 4
def is_connector(lib, p):
    d = lib.description(p.part).lower()
    return any(w in d for w in CONNECTOR_WORDS) or part_id(p.part) in GEARS


# Parts whose solid is far smaller than their bounding box, as local boxes (LDU). Checked against
# the LDraw library's boxes: 32526 3x5 L, thick, corner hole at the origin, 5-long arm along +z,
# 3-long arm along +x (bbox (-9,-10,-9)..(49,10,89)).
PIECES = {
    "32526": (((-9, -10, -9), (9, 10, 89)), ((-9, -10, -9), (49, 10, 9))),
}
RAIL = 20  # an open frame's rails are 1 stud wide


def local_pieces(lib, p):
    """The part's solid as local boxes: an open frame ('with Open Center') is its 4 rails."""
    box = lib.bbox(p.part)
    if box is None:
        return None
    pid = part_id(p.part)
    if pid in PIECES:
        return PIECES[pid]
    if "open center" in lib.description(p.part).lower():
        lo, hi = box
        ext = [hi[i] - lo[i] for i in range(3)]
        thin = ext.index(min(ext))
        rails = []
        for a in (i for i in range(3) if i != thin):
            for side in (0, 1):
                rlo, rhi = list(lo), list(hi)
                if side == 0:
                    rhi[a] = lo[a] + RAIL
                else:
                    rlo[a] = hi[a] - RAIL
                rails.append((tuple(rlo), tuple(rhi)))
        return rails
    return (box,)


def world_box(box, pos, rot):
    lo, hi = [float("inf")] * 3, [float("-inf")] * 3
    for cx in (box[0][0], box[1][0]):
        for cy in (box[0][1], box[1][1]):
            for cz in (box[0][2], box[1][2]):
                q = apply(rot, (cx, cy, cz))
                for i in range(3):
                    lo[i] = min(lo[i], q[i] + pos[i])
                    hi[i] = max(hi[i], q[i] + pos[i])
    return tuple(lo), tuple(hi)


def overlap_depth(pa, pb):
    """Deepest overlap between two lists of world boxes, or None if none overlap."""
    best = None
    for ba in pa:
        for bb in pb:
            depth = [min(ba[1][k], bb[1][k]) - max(ba[0][k], bb[0][k]) for k in range(3)]
            if all(dd > OVERLAP_TOL for dd in depth) and (best is None or min(depth) > min(best)):
                best = depth
    return best


def check_overlaps(parts, lib, rep):
    boxes = []
    for p in parts:
        pieces = local_pieces(lib, p)
        if pieces is None:
            rep.warnings.append("overlap: no geometry for %s" % p.part)
            continue
        boxes.append((p, [world_box(b, p.pos, p.rot) for b in pieces], is_connector(lib, p)))
    for i in range(len(boxes)):
        pa, ba, ca = boxes[i]
        for j in range(i + 1, len(boxes)):
            pb, bb, cb = boxes[j]
            if ca or cb:
                continue  # pins/axles/gears sit inside other parts by design
            depth = overlap_depth(ba, bb)
            if depth is None:
                continue
            if pa.angled or pb.angled:  # a turned part's box is loose: Studio decides
                rep.warnings.append(
                    "overlap: angled %s (line %d) and %s (line %d) boxes overlap by %s LDU;"
                    " check in Studio" % (pa.part, pa.line, pb.part, pb.line, fmtv(depth))
                )
            else:
                rep.errors.append(
                    "overlap: %s (line %d) and %s (line %d) overlap by %s LDU"
                    % (pa.part, pa.line, pb.part, pb.line, fmtv(depth))
                )


# ------------------------------------------------------------------ rule 6
def check_trace(mpd, rep):
    reqs = requirements_of(mpd)
    if not reqs:
        return
    notes = os.path.join(os.path.dirname(mpd), "notes.md")
    text = open(notes).read() if os.path.exists(notes) else ""
    for r in reqs:
        if not re.search(r"\b%s\b" % re.escape(r), text):
            rep.errors.append(
                "trace: requirement %s is not traced in %s" % (r, os.path.relpath(notes, ROOT))
            )


# ------------------------------------------------------------------ driver
def check_file(mpd, lib=None, owned=None, subs=None):
    lib = lib or Library()
    rep = Report()
    parts = flatten(mpd)
    missing = sorted({p.part for p in parts if not lib.exists(p.part)})
    for m in missing:
        rep.errors.append("library: %s is not in the LDraw library" % m)
    parts = [p for p in parts if p.part not in missing]
    check_bom(
        parts, load_owned() if owned is None else owned, load_subs() if subs is None else subs, rep
    )
    check_grid(parts, rep, lib)
    check_gears(parts, lib, rep)
    check_overlaps(parts, lib, rep)
    check_trace(mpd, rep)
    return rep


def targets(arg):
    if arg.endswith((".mpd", ".ldr")):
        return [arg]
    d = os.path.join(ROOT, "design", arg)
    return sorted(f for f in glob.glob(os.path.join(d, "*.mpd")) if not f.endswith(".packed.mpd"))


def main(argv):
    if len(argv) != 2:
        print(__doc__)
        return 2
    files = targets(argv[1])
    if not files:
        print("no .mpd files for", argv[1], "(run its .py first)")
        return 2
    lib, failed = Library(), False
    owned, subs = load_owned(), load_subs()
    for f in files:
        rep = check_file(f, lib, owned, subs)
        print(
            "== %s: %s, %d parts"
            % (os.path.relpath(f, ROOT), "PASS" if rep.ok else "FAIL", sum(rep.bom.values()))
        )
        for e in rep.errors:
            print("  ERROR " + e)
        for w in rep.warnings:
            print("  warn  " + w)
        for i in rep.info:
            print("  info  " + i)
        failed |= not rep.ok
    lib.save()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
