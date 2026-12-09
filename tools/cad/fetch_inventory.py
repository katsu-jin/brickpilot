"""Build design/inventory/owned.csv from the Rebrickable inventories of SPIKE Prime 45678-1
and the Expansion Set 45681-1, with LDraw part ids and LDraw colour codes.

Source: Rebrickable bulk CSV downloads (rebrickable.com/downloads). Parts that don't map
to an LDraw file are listed in unmapped.txt instead of being guessed.
Part mapping order: exact .dat (following '~Moved to'), aliases.csv, pattern suffix stripped.
"""

from __future__ import annotations

import csv
import gzip
import os
import re
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from geometry import Library  # noqa: E402
from ldr import LDRAW_DIR, ROOT  # noqa: E402

SETS = ("45678-1", "45681-1")
CDN = "https://cdn.rebrickable.com/media/downloads/"
TABLES = ("inventories", "inventory_parts", "colors", "parts")
INV = os.path.join(ROOT, "design", "inventory")
CACHE = os.path.join(INV, "cache")


def table(name):
    path = os.path.join(CACHE, name + ".csv.gz")
    if not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        print("downloading", name)
        urllib.request.urlretrieve(CDN + name + ".csv.gz", path)
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def ldraw_colours(ldraw_dir=LDRAW_DIR):
    """-> {normalised name: (code, NAME)}, {rgb hex: (code, NAME)} from LDConfig.ldr."""
    by_name, by_rgb = {}, {}
    with open(os.path.join(ldraw_dir, "LDConfig.ldr")) as f:
        for ln in f:
            m = re.match(r"0 !COLOUR (\S+)\s+CODE\s+(\d+)\s+VALUE\s+#([0-9A-Fa-f]{6})", ln.strip())
            if m:
                name, code, rgb = m.group(1), int(m.group(2)), m.group(3).upper()
                by_name.setdefault(norm_colour(name), (code, name))
                by_rgb.setdefault(rgb, (code, name))
    return by_name, by_rgb


def norm_colour(name):
    n = name.lower().replace("gray", "grey").replace("-", "_").replace(" ", "_")
    return re.sub(r"[^a-z0-9_]", "", n)


def load_aliases():
    path = os.path.join(INV, "aliases.csv")
    out = {}
    if os.path.exists(path):
        with open(path) as f:
            for r in csv.DictReader(f):
                out[r["rb_part"]] = r["ldraw_id"]
    return out


def map_part(lib, rb, aliases):
    """-> (ldraw file name or None for 'not a model part', how) or (None, 'UNMAPPED')."""
    if rb in aliases:
        a = aliases[rb]
        return (None, "alias: not a model part") if a == "-" else (a.lower() + ".dat", "alias")
    name = rb.lower() + ".dat"
    if lib.exists(name):
        moved = lib.moved_to(name)
        return (moved, "moved") if moved else (name, "exact")
    base = re.sub(r"(pat|pr)\d+$", "", rb.lower())
    if base != rb.lower() and lib.exists(base + ".dat"):
        return base + ".dat", "pattern stripped"
    return None, "UNMAPPED"


def main():
    lib = Library()
    inventories = table("inventories")
    latest = {}
    for r in inventories:
        if r["set_num"] in SETS and int(r["version"]) > int(
            latest.get(r["set_num"], {"version": 0})["version"]
        ):
            latest[r["set_num"]] = r
    missing = [s for s in SETS if s not in latest]
    if missing:
        print("sets not found on Rebrickable:", missing)
        return 1
    inv_ids = {r["id"]: s for s, r in latest.items()}
    colours = {r["id"]: r for r in table("colors")}
    names = {r["part_num"]: r["name"] for r in table("parts")}
    by_name, by_rgb = ldraw_colours()
    aliases = load_aliases()

    per_set = {s: [] for s in SETS}
    for r in table("inventory_parts"):
        if r["inventory_id"] in inv_ids and r["is_spare"] in ("False", "f", "0"):
            per_set[inv_ids[r["inventory_id"]]].append(r)

    owned, unmapped, notes = {}, [], []
    for s in SETS:
        out_rows = []
        for r in per_set[s]:
            rb, qty = r["part_num"], int(r["quantity"])
            col = colours[r["color_id"]]
            ld, how = map_part(lib, rb, aliases)
            code = by_name.get(norm_colour(col["name"])) or by_rgb.get(col["rgb"].upper())
            out_rows.append([rb, names.get(rb, ""), col["name"], qty, ld or "", how])
            if how == "UNMAPPED":
                unmapped.append("part %s (%s) in %s: no LDraw file" % (rb, names.get(rb, ""), s))
                continue
            if ld is None:
                continue
            if code is None:
                unmapped.append(
                    "colour %s (rgb %s) for %s in %s" % (col["name"], col["rgb"], rb, s)
                )
                continue
            if how != "exact":
                notes.append("%s -> %s (%s)" % (rb, ld, how))
            key = (ld[:-4], code[0])
            o = owned.setdefault(
                key, {"qty": 0, "rb": set(), "colour": code[1], "sets": set(), "desc": ""}
            )
            o["qty"] += qty
            o["rb"].add(rb)
            o["sets"].add(s)
            o["desc"] = lib.description(ld)
        with open(os.path.join(INV, s + ".csv"), "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["rb_part", "name", "colour", "qty", "ldraw_file", "mapping"])
            w.writerows(sorted(out_rows))

    with open(os.path.join(INV, "owned.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["ldraw_id", "colour_code", "colour", "qty", "rb_parts", "sets", "description"])
        for (ld, code), o in sorted(owned.items()):
            w.writerow(
                [
                    ld,
                    code,
                    o["colour"],
                    o["qty"],
                    " ".join(sorted(o["rb"])),
                    " ".join(sorted(o["sets"])),
                    o["desc"],
                ]
            )
    with open(os.path.join(INV, "unmapped.txt"), "w") as f:
        f.write("\n".join(unmapped) + ("\n" if unmapped else ""))
    subs = os.path.join(INV, "substitutions.csv")
    if not os.path.exists(subs):
        with open(subs, "w") as f:
            f.write("ldraw_id,model_colour,owned_colour,note\n")
    lib.save()

    total = sum(o["qty"] for o in owned.values())
    print(
        "owned.csv: %d part/colour rows, %d pieces (sets %s)"
        % (len(owned), total, ", ".join("%s v%s" % (s, latest[s]["version"]) for s in SETS))
    )
    for n in notes:
        print("  mapped", n)
    print("unmapped: %d" % len(unmapped))
    for u in unmapped:
        print("  " + u)
    return 0


if __name__ == "__main__":
    sys.exit(main())
