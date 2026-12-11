"""Design pipeline (tools/cad): LDraw writer, gear rules and check.py on a tiny fake
LDraw library, so these tests never need the real 25k-part download."""

import os
import sys
from collections import Counter

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "tools", "cad"))
from check import check_file  # noqa: E402
from geometry import Library  # noqa: E402
from ldr import ROT_X90, ROT_Y90, Model, flatten, mesh_on_grid, meshes, requirements_of  # noqa: E402


# ------------------------------------------------------------------ gear rules (docs/11)
@pytest.mark.parametrize(
    "t1,t2,d", [(12, 36, 3), (20, 28, 3), (12, 20, 2), (8, 24, 2), (24, 24, 3), (28, 36, 4)]
)
def test_documented_pairs_mesh_in_a_straight_line(t1, t2, d):
    assert meshes(t1, t2, d, 0)


def test_40_40_meshes_on_a_3_4_5_diagonal():
    assert meshes(40, 40, 3, 4)
    assert mesh_on_grid(40, 40) in ((0, 5), (3, 4))  # 5 studs straight also works


@pytest.mark.parametrize("t", [12, 20, 28, 36])
def test_equal_double_bevels_need_half_studs(t):
    assert mesh_on_grid(t, t) is None


# ------------------------------------------------------------------ writer
def test_writer_emits_mpd_with_steps_submodels_and_metas():
    m = Model("thing", requirements=("C1", "C2"))
    sub = m.submodel("jaw")
    sub.place("32524", 322, (0, 0, 0))
    m.place("3705", 0, (0.5, -1, 0), angled=True)
    m.step()
    m.place("jaw.ldr", 16, (1, 0, 0))
    text = m.text()
    assert text.startswith("0 FILE thing.ldr\n")
    assert "0 FILE jaw.ldr" in text and "0 STEP" in text and "0 !SS REQ C1 C2" in text
    assert "1 0 10 -20 0 1 0 0 0 1 0 0 0 1 3705.dat" in text
    assert "0 !SS ANGLED\n1 0" in text


def test_flatten_composes_submodels_and_counts_steps(tmp_path):
    m = Model("thing")
    sub = m.submodel("jaw")
    sub.place("32524", 16, (0, 0, 1))
    m.place("3705", 0, (0, 0, 0))
    m.step()
    m.place("jaw.ldr", 4, (2, 0, 0), ROT_X90)
    path = m.write(tmp_path / "thing.mpd")
    parts = flatten(path)
    assert [(p.part, p.colour, p.step) for p in parts] == [("3705.dat", 0, 0), ("32524.dat", 4, 1)]
    assert parts[1].pos == (40.0, -20.0, 0.0)  # (0,0,20) turned a quarter about x


# ------------------------------------------------------------------ check.py on a fake library
BOX = (
    "0 {desc}\n0 !LDRAW_ORG Part\n"
    "4 16 {a} {b} {c} {d} {e} {f} {g} {h} {i} {j} {k} {l}\n"
    "4 16 {m} {n} {o} {p} {q} {r} {s} {t} {u} {v} {w} {x}\n"
)


def box_dat(desc, hx, hy, hz, lo=None, hi=None):
    lo, hi = lo or (-hx, -hy, -hz), hi or (hx, hy, hz)
    c = [
        lo[0],
        lo[1],
        lo[2],
        hi[0],
        lo[1],
        lo[2],
        hi[0],
        hi[1],
        lo[2],
        lo[0],
        hi[1],
        lo[2],
        lo[0],
        lo[1],
        hi[2],
        hi[0],
        lo[1],
        hi[2],
        hi[0],
        hi[1],
        hi[2],
        lo[0],
        hi[1],
        hi[2],
    ]
    return BOX.format(desc=desc, **dict(zip("abcdefghijklmnopqrstuvwx", c, strict=False)))


@pytest.fixture
def lib(tmp_path):
    parts = tmp_path / "ldraw" / "parts"
    parts.mkdir(parents=True)
    (parts / "32524.dat").write_text(box_dat("Technic Beam  7", 9, 10, 70))
    (parts / "3705.dat").write_text(box_dat("Technic Axle  4", 40, 6, 6))
    (parts / "32270.dat").write_text(box_dat("Technic Gear 12 Tooth Double Bevel", 17, 17, 10))
    (parts / "32498.dat").write_text(box_dat("Technic Gear 36 Tooth Double Bevel", 50, 50, 10))
    (parts / "32123b.dat").write_text(box_dat("Technic Bush 1/2 Smooth", 9, 9, 5))
    (parts / "32523.dat").write_text(box_dat("Technic Beam  3", 9, 10, 30))
    (parts / "64179.dat").write_text(
        box_dat("Technic Beam  7 x  5 with Open Center  5 x  3", 50, 10, 70)
    )
    (parts / "32526.dat").write_text(
        box_dat("Technic Beam  3 x  5 Bent 90", 0, 0, 0, (-9, -10, -9), (49, 10, 89))
    )
    return Library(root=str(tmp_path / "ldraw"), cache=False)


OWNED = Counter(
    {("32524", 322): 2, ("3705", 0): 4, ("32270", 0): 2, ("32498", 0): 2, ("32123b", 14): 2,
     ("32523", 0): 2, ("64179", 0): 1, ("32526", 322): 1}
)


def run(lib, tmp_path, build, notes=None):
    m = Model("t", requirements=("C1",) if notes is not None else ())
    build(m)
    path = m.write(tmp_path / "t.mpd")
    if notes is not None:
        (tmp_path / "notes.md").write_text(notes)
    return check_file(str(path), lib, OWNED, [])


def test_clean_model_passes(lib, tmp_path):
    def build(m):
        m.place("32524", 322, (0, 0, 0))
        m.place("32270", 0, (0, -1, -1), ROT_X90)
        m.place("32498", 0, (0, -1, 2), ROT_X90)  # 12+36 -> 3 studs

    rep = run(lib, tmp_path, build)
    assert rep.ok, rep.errors
    assert any("mesh at 3" in i for i in rep.info)


def test_bom_over_what_you_own_fails(lib, tmp_path):
    rep = run(lib, tmp_path, lambda m: [m.place("32524", 322, (0, 0, k * 2)) for k in range(3)])
    assert any("short by 1" in e for e in rep.errors)


def test_unowned_colour_fails(lib, tmp_path):
    rep = run(lib, tmp_path, lambda m: m.place("32524", 4, (0, 0, 0)))
    assert any(e.startswith("BOM") for e in rep.errors)


def test_off_grid_and_off_axis_fail(lib, tmp_path):
    def build(m):
        m.place("32524", 322, (0.25, 0, 0))
        m.place("32524", 322, (4, 0, 0), (0.8, 0, 0.6, 0, 1, 0, -0.6, 0, 0.8))

    rep = run(lib, tmp_path, build)
    assert any("off the half-stud grid on x" in e for e in rep.errors)
    assert any("rotated off-axis" in e for e in rep.errors)


def test_half_thick_part_may_sit_on_a_quarter_stud_only_along_its_thin_axis(lib, tmp_path):
    def build(m):
        m.place("32123b", 14, (0.25, 0, 0), ROT_Y90)  # thin along x: fills a half-stud gap
        m.place("32123b", 14, (2, 0, 0.25), ROT_Y90)  # 1 stud across on z: still off-grid

    rep = run(lib, tmp_path, build)
    grid = [e for e in rep.errors if e.startswith("grid")]
    assert len(grid) == 1 and "on z" in grid[0], grid


def test_angled_overlap_is_a_studio_warning_not_an_error(lib, tmp_path):
    def build(m):
        m.place("32524", 322, (0, 0, 0))
        m.place("32524", 322, (0.5, 0, 0), (0.8, 0, 0.6, 0, 1, 0, -0.6, 0, 0.8), angled=True)

    rep = run(lib, tmp_path, build)
    assert rep.ok, rep.errors
    assert any("check in Studio" in w for w in rep.warnings)


def test_angled_meta_allows_a_rotation(lib, tmp_path):
    rep = run(
        lib,
        tmp_path,
        lambda m: m.place(
            "32524", 322, (0, 0, 0), (0.8, 0, 0.6, 0, 1, 0, -0.6, 0, 0.8), angled=True
        ),
    )
    assert rep.ok, rep.errors


def test_angled_part_rides_off_the_xz_grid_but_not_off_y(lib, tmp_path):
    turn = (0.8, 0, 0.6, 0, 1, 0, -0.6, 0, 0.8)

    def build(m):
        m.place("32524", 322, (1.37, 0, -2.91), turn, angled=True)  # follows a turned jaw
        m.place("32524", 322, (6.37, 0.3, -2.91), turn, angled=True)  # y still on the grid

    rep = run(lib, tmp_path, build)
    grid = [e for e in rep.errors if e.startswith("grid")]
    assert len(grid) == 1 and "on y" in grid[0], grid


def test_pitched_part_rides_off_the_grid_on_every_axis(lib, tmp_path):
    def build(m):
        m.place("32524", 322, (1.37, 5.45, -2.91), angled="pitched")  # claw on a lift arm
        m.place("32524", 322, (6.37, 5.45, -2.91), angled=True)  # ANGLED alone: y still checked

    rep = run(lib, tmp_path, build)
    grid = [e for e in rep.errors if e.startswith("grid")]
    assert len(grid) == 1 and "on y" in grid[0] and "127.4" in grid[0], grid


def test_equal_gears_one_stud_apart_fail(lib, tmp_path):
    def build(m):
        m.place("32270", 0, (0, 0, 0), ROT_X90)
        m.place("32270", 0, (0, 0, 1), ROT_X90)

    rep = run(lib, tmp_path, build)
    assert any("need exactly 1.5" in e for e in rep.errors)


def test_gears_in_different_planes_are_ignored(lib, tmp_path):
    def build(m):
        m.place("32270", 0, (0, 0, 0), ROT_X90)
        m.place("32270", 0, (0, -2, 1), ROT_X90)

    assert run(lib, tmp_path, build).ok


def test_overlapping_beams_fail_but_axles_inside_beams_do_not(lib, tmp_path):
    def build(m):
        m.place("32524", 322, (0, 0, 0))
        m.place("32524", 322, (0, 0, 1))  # same spot, shifted one stud: solid overlap
        m.place("3705", 0, (0, 0, 0))  # axle through both: allowed

    rep = run(lib, tmp_path, build)
    assert [e for e in rep.errors if e.startswith("overlap")] and len(
        [e for e in rep.errors if "3705" in e]
    ) == 0


def test_gears_on_the_same_axle_are_not_a_mesh_unless_they_overlap(lib, tmp_path):
    def build(m):
        m.place("32270", 0, (0, 0, 0), ROT_X90)
        m.place("32270", 0, (0, -1, 0), ROT_X90)  # side by side on one axle: turn together

    rep = run(lib, tmp_path, build)
    assert rep.ok, rep.errors
    assert any("same axle" in i for i in rep.info)

    def clash(m):
        m.place("32270", 0, (0, 0, 0), ROT_X90)
        m.place("32270", 0, (0, -0.5, 0), ROT_X90)  # half inside each other

    assert any("share an axle and overlap" in e for e in run(lib, tmp_path, clash).errors)


def test_open_frame_is_its_rails_not_its_box(lib, tmp_path):
    def build(m):
        m.place("64179", 0, (0, 0, 0))
        m.place("32523", 0, (0, 0, 0))  # 3L beam in the 5x3 opening: clear

    assert run(lib, tmp_path, build).ok

    def across(m):
        m.place("64179", 0, (0, 0, 0))
        m.place("32523", 0, (0, 0, 2.5))  # z 20..80 runs into the end rail (z 50..70)

    assert any(e.startswith("overlap") for e in run(lib, tmp_path, across).errors)


def test_l_beam_is_its_two_arms_not_its_box(lib, tmp_path):
    def build(m):
        m.place("32526", 322, (0, 0, 0))
        m.place("32523", 0, (1.5, 0, 2.5))  # in the empty square between the arms

    assert run(lib, tmp_path, build).ok

    def on_arm(m):
        m.place("32526", 322, (0, 0, 0))
        m.place("32523", 0, (0, 0, 2))  # on the 5-long arm

    assert any(e.startswith("overlap") for e in run(lib, tmp_path, on_arm).errors)


def test_untraced_requirement_fails(lib, tmp_path):
    rep = run(
        lib, tmp_path, lambda m: m.place("32524", 322, (0, 0, 0)), notes="# notes\nnothing here\n"
    )
    assert any("requirement C1" in e for e in rep.errors)
    assert requirements_of(str(tmp_path / "t.mpd")) == ["C1"]


def test_traced_requirement_passes(lib, tmp_path):
    rep = run(
        lib, tmp_path, lambda m: m.place("32524", 322, (0, 0, 0)), notes="| C1 | mirrored jaws |\n"
    )
    assert rep.ok, rep.errors


def test_part_missing_from_library_fails(lib, tmp_path):
    rep = run(lib, tmp_path, lambda m: m.place("99999", 0, (0, 0, 0)))
    assert any("not in the LDraw library" in e for e in rep.errors)


def test_pack_inlines_every_referenced_file(lib, tmp_path):
    m = Model("p")
    m.place("32524", 322, (0, 0, 0))
    src = m.write(tmp_path / "p.mpd")
    out = lib.pack(str(src), str(tmp_path / "p.packed.mpd"))
    text = open(out).read()
    assert "0 FILE p.ldr" in text and "0 FILE 32524.dat" in text


def test_pack_lowres_swaps_in_cheaper_primitives(lib, tmp_path):
    """The app's copy (pack-app) uses 8/x.dat over x.dat and 48/x.dat, else x.dat over 48/x.dat;
    a primitive with no cheaper version stays as it is. Design renders keep the full detail."""
    root = tmp_path / "ldraw"
    for d in ("p/8", "p/48"):
        (root / d).mkdir(parents=True)
    tri = "3 16 0 0 0 1 0 0 0 1 0\n"
    for name in ("p/4-4cyli.dat", "p/8/4-4cyli.dat", "p/48/4-4cyli.dat", "p/1-4edge.dat",
                 "p/48/1-4edge.dat", "p/48/1-6edge.dat"):
        (root / name).write_text("0 x\n" + tri)
    ref = "1 16 0 0 0 1 0 0 0 1 0 0 0 1 "
    (root / "parts" / "9.dat").write_text(
        "0 Test\n" + ref + "4-4cyli.dat\n" + ref + "48\\4-4cyli.dat\n" + ref + "48\\1-4edge.dat\n"
        + ref + "48\\1-6edge.dat\n"
    )
    lib = Library(root=str(root), cache=False)
    m = Model("q")
    m.place("9", 0, (0, 0, 0))
    src = m.write(tmp_path / "q.mpd")
    low = open(lib.pack(str(src), str(tmp_path / "low.mpd"), lowres=True)).read()
    refs = [ln.split()[-1] for ln in low.splitlines() if ln.startswith("1 ") and "9.dat" not in ln]
    assert refs == ["8/4-4cyli.dat", "8/4-4cyli.dat", "1-4edge.dat", "48/1-6edge.dat"]
    assert "0 FILE 48/4-4cyli.dat" not in low and "0 FILE 4-4cyli.dat" not in low
    full = open(lib.pack(str(src), str(tmp_path / "full.mpd"))).read()
    assert "0 FILE 48/4-4cyli.dat" in full and " 8/" not in full
