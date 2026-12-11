"""LDraw library access: find a part's file, its description, its local bounding box,
and pack a model with every file it uses into one self-contained .mpd."""

from __future__ import annotations

import json
import os
import re

from ldr import LDRAW_DIR, apply, norm_name, read_mpd

SEARCH = ("parts", "p", "models", "")  # "s/x.dat" and "48/x.dat" resolve under parts/ and p/


class Library:
    def __init__(self, root=LDRAW_DIR, cache=True):
        self.root = root
        self.cache_path = os.path.join(root, "..", "bbox-cache.json") if cache else None
        self._index = None
        self._bbox = {}
        if self.cache_path and os.path.exists(self.cache_path):
            with open(self.cache_path) as f:
                self._bbox = {k: tuple(v) if v else None for k, v in json.load(f).items()}
        self._dirty = False

    # ------------------------------------------------------------ files
    def _build_index(self):
        """lower-case relative name -> real path, for the search folders."""
        idx = {}
        for sub in SEARCH:
            base = os.path.join(self.root, sub) if sub else self.root
            if not os.path.isdir(base):
                continue
            for dirpath, _, names in os.walk(base):
                rel_dir = os.path.relpath(dirpath, base).replace(os.sep, "/")
                for n in names:
                    key = n.lower() if rel_dir == "." else (rel_dir + "/" + n).lower()
                    idx.setdefault(key, os.path.join(dirpath, n))
            if not sub:
                break
        self._index = idx

    def path(self, name):
        if self._index is None:
            self._build_index()
        return self._index.get(norm_name(name))

    def exists(self, name):
        return self.path(name) is not None

    def lines(self, name):
        p = self.path(name)
        if p is None:
            raise FileNotFoundError(name)
        with open(p, errors="replace") as f:
            return [ln.rstrip("\r\n") for ln in f]

    def description(self, name):
        for ln in self.lines(name):
            s = ln.strip()
            if s.startswith("0 "):
                return s[2:].strip()
        return ""

    def moved_to(self, name):
        """'~Moved to 54696p01' -> '54696p01.dat', else None."""
        m = re.match(r"~Moved to (\S+)", self.description(name))
        return (m.group(1).lower() + ".dat") if m else None

    # ------------------------------------------------------------ geometry
    def bbox(self, name, _stack=()):
        """Local axis-aligned bounding box ((minx,miny,minz),(maxx,maxy,maxz)) in LDU, or None."""
        key = norm_name(name)
        if key in self._bbox:
            return self._bbox[key]
        if key in _stack:
            return None
        lo, hi = [float("inf")] * 3, [float("-inf")] * 3

        def grow(p):
            for i in range(3):
                lo[i] = min(lo[i], p[i])
                hi[i] = max(hi[i], p[i])

        for ln in self.lines(key):
            t = ln.split()
            if not t:
                continue
            if t[0] == "1" and len(t) >= 15:
                sub = (
                    self.bbox(" ".join(t[14:]), _stack + (key,))
                    if self.exists(" ".join(t[14:]))
                    else None
                )
                if sub is None:
                    continue
                pos = tuple(float(v) for v in t[2:5])
                m = tuple(float(v) for v in t[5:14])
                for cx in (sub[0][0], sub[1][0]):
                    for cy in (sub[0][1], sub[1][1]):
                        for cz in (sub[0][2], sub[1][2]):
                            q = apply(m, (cx, cy, cz))
                            grow((q[0] + pos[0], q[1] + pos[1], q[2] + pos[2]))
            elif t[0] in ("3", "4") and len(t) >= 2 + 3 * int(t[0]):
                v = [float(x) for x in t[2 : 2 + 3 * int(t[0])]]
                for i in range(0, len(v), 3):
                    grow(v[i : i + 3])
        box = None if lo[0] == float("inf") else (tuple(lo), tuple(hi))
        self._bbox[key] = box
        self._dirty = True
        return box

    def world_bbox(self, name, pos, rot):
        box = self.bbox(name)
        if box is None:
            return None
        lo, hi = [float("inf")] * 3, [float("-inf")] * 3
        for cx in (box[0][0], box[1][0]):
            for cy in (box[0][1], box[1][1]):
                for cz in (box[0][2], box[1][2]):
                    q = apply(rot, (cx, cy, cz))
                    for i in range(3):
                        lo[i] = min(lo[i], q[i] + pos[i])
                        hi[i] = max(hi[i], q[i] + pos[i])
        return tuple(lo), tuple(hi)

    def save(self):
        if self.cache_path and self._dirty:
            with open(self.cache_path, "w") as f:
                json.dump(self._bbox, f)
            self._dirty = False

    # ------------------------------------------------------------ packing
    def lowres_name(self, ref):
        base = ref[3:] if ref.startswith("48/") else ref
        if "/" not in base and self.exists("8/" + base):
            return "8/" + base
        return base if base != ref and self.exists(base) else ref

    def pack(self, mpd_path, out_path, lowres=False):
        """Write one .mpd holding the model plus every library file it references
        (names lower-cased, forward slashes), for the three.js renderer and viewer.
        lowres: for the app's phone-sized view, use the 8-segment primitive 8/x.dat in place of
        the 16-segment x.dat or 48-segment 48/x.dat where the library has one (same shape,
        far fewer vertices), else the 16-segment x.dat in place of 48/x.dat."""
        main, files = read_mpd(mpd_path)
        out, done = [], set()

        def norm_line(s):
            t = s.split(None, 14)
            if len(t) == 15 and t[0] == "1":
                t[14] = norm_name(t[14])
                if lowres:
                    t[14] = self.lowres_name(t[14])
                return " ".join(t)
            return s

        for name in [main] + [n for n in files if n != main]:
            out.append("0 FILE " + name)
            out.extend(norm_line(s) for _, s in files[name])
            out.append("0 NOFILE")
            done.add(name)

        todo = []
        for lines in files.values():
            todo.extend(norm_name(s.split(None, 14)[14]) for _, s in lines if s.startswith("1 "))
        while todo:
            ref = todo.pop()
            if ref in done:
                continue
            done.add(ref)
            if not self.exists(ref):
                raise FileNotFoundError("LDraw file not found: " + ref)
            body = self.lines(ref)
            out.append("0 FILE " + ref)
            for ln in body:
                s = ln.strip()
                if s.startswith("1 "):
                    s = norm_line(s)
                    todo.append(s.split(None, 14)[14])
                out.append(s)
            out.append("0 NOFILE")
        with open(out_path, "w") as f:
            f.write("\n".join(out) + "\n")
        return out_path


def colour_table(root=LDRAW_DIR):
    """-> {code: (NAME, '#rrggbb')} from LDConfig.ldr."""
    out = {}
    with open(os.path.join(root, "LDConfig.ldr")) as f:
        for ln in f:
            m = re.match(r"0 !COLOUR (\S+)\s+CODE\s+(\d+)\s+VALUE\s+(#[0-9A-Fa-f]{6})", ln.strip())
            if m:
                out[int(m.group(2))] = (m.group(1).replace("_", " "), m.group(3))
    return out


def manifest(lib, mpd_path, title):
    """Build-page data for the viewer: the parts each main-model step adds."""
    from collections import Counter

    from ldr import flatten

    cols = colour_table(lib.root)
    parts = flatten(mpd_path)
    n = max((p.step for p in parts), default=0) + 1
    steps = []
    for k in range(n):
        c = Counter((p.part[:-4], p.colour) for p in parts if p.step == k)
        steps.append(
            [
                {
                    "id": pid,
                    "desc": lib.description(pid + ".dat"),
                    "colour": col,
                    "colourName": cols.get(col, ("?",))[0],
                    "qty": q,
                }
                for (pid, col), q in sorted(c.items())
            ]
        )
    used = {p.colour for p in parts}
    return {
        "title": title,
        "total": len(parts),
        "steps": steps,
        "colours": {c: cols[c][1] for c in used if c in cols},
    }


# metas the app's loader never reads: dropping them roughly halves the shipped model
DROP_META = ("0 //", "0 Author:", "0 !LICENSE", "0 !HISTORY", "0 !KEYWORDS", "0 !CMDLINE",
             "0 !CATEGORY", "0 !PREVIEW", "0 !THEME", "0 !HELP")


def loader_name(name):
    """three's LDrawLoader looks up a reference to s/x.dat as parts/s/x.dat and 48/x.dat as
    p/48/x.dat, so the embedded files must carry those names (8/x.dat it looks up as is)."""
    if name.startswith("s/"):
        return "parts/" + name
    if name.startswith("48/"):
        return "p/" + name
    return name


def pack_app(lib, mpd_path, out_dir, name):
    """The app's copy of a model (app/public/models): <name>.mpd, packed with every library file
    it uses and without comments, plus <name>-colours.ldr holding only the colours it uses."""
    os.makedirs(out_dir, exist_ok=True)
    tmp = os.path.join(out_dir, name + ".tmp")
    lib.pack(mpd_path, tmp, lowres=True)
    keep, codes = [], set()
    with open(tmp) as f:
        for ln in f:
            s = " ".join(ln.split())
            if not s or s.startswith(DROP_META) or s == "0":
                continue
            if s.startswith("0 FILE "):
                s = "0 FILE " + loader_name(s[7:])
            t = s.split(" ", 2)
            if t[0] in ("1", "2", "3", "4", "5") and len(t) > 1:
                codes.add(t[1])
            keep.append(s)
    os.remove(tmp)
    # the embedded library files are CC BY 2.0/4.0: their licence lines are dropped above, so
    # one credit line goes after the first FILE block's title (see NOTICE)
    keep.insert(2, "0 // Parts from the LDraw.org Parts Library, CC BY 2.0 / CC BY 4.0. "
                   "See NOTICE.")
    model = os.path.join(out_dir, name + ".mpd")
    with open(model, "w") as f:
        f.write("\n".join(keep) + "\n")
    want = {c for c in codes if c.isdigit()} | {"0", "16", "24"}
    cols = []
    with open(os.path.join(lib.root, "LDConfig.ldr")) as f:
        for ln in f:
            m = re.match(r"0 !COLOUR \S+\s+CODE\s+(\d+)\s", ln.strip())
            if m and m.group(1) in want:
                cols.append(" ".join(ln.split()))
    colours = os.path.join(out_dir, name + "-colours.ldr")
    with open(colours, "w") as f:
        f.write("\n".join(cols) + "\n")
    return model, colours


def main(argv):
    """pack <in.mpd> <out.packed.mpd> <out.json> <title>
    pack-app <in.mpd> <out-dir> <name>"""
    if len(argv) == 5 and argv[1] == "pack-app":
        lib = Library()
        for out in pack_app(lib, argv[2], argv[3], argv[4]):
            print("wrote %s (%d KB)" % (out, os.path.getsize(out) // 1024))
        lib.save()
        return 0
    if len(argv) != 6 or argv[1] != "pack":
        print(main.__doc__)
        return 2
    lib = Library()
    lib.pack(argv[2], argv[3])
    with open(argv[4], "w") as f:
        json.dump(manifest(lib, argv[2], argv[5]), f, indent=1)
    lib.save()
    return 0


if __name__ == "__main__":
    import sys

    sys.exit(main(sys.argv))
