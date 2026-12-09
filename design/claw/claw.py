"""MULE Claw v2 (task D1): option A "HOOK", the strongest of the three concepts.

Twin gear jaws, low chassis:
  * Motor D lies flat along the arm with its output UP, level with the gear cage.
    The 12T on its output drives a 36T on jaw A's axle across the top (1:3).
  * Gear cage: two spine axles along x (z = 0, y = -1 and y = 1) with cross blocks give the
    half-stud jaw spacing (C1). The 20T pair sits between the spines at y = 0.
    Left: a 3x5 L liftarm (32526) takes both spines; long pins fix it through the left rail
    into motor D's side holes. Right: a 2x4 L liftarm (32140) whose axle hole keys the
    upper spine, so the spines and their cross blocks cannot swing as a parallelogram.
  * Jaws: 4x4 liftarms bent 53.13 deg (32348), two layers (y = 2, 3), pinned together at
    the bend and the tip. The axle hole at the pivot end keys each jaw to its axle.
  * Open stop (C2), symmetric: one extra cross block on the lower spine on each side,
    2 studs outboard of its jaw pivot, with a 3L pin hanging down through both jaw layers.
    Each jaw's straight leg lands on its own post, so gear backlash never lets jaw B overshoot
    and the stop load never goes through the 20T mesh.
  * Arm mount (PROVISIONAL, the exact Lift Arm is unknown until the photos come): two 11L side
    rails pinned into motor D's side holes, including the back-end holes at z = 9. Their free
    holes at z = 10 and 11 stick out behind the motor on both sides, holes along x, which is
    how a lift arm's beams turn. See notes.md for why not the 32526 long-leg end.

Coordinates in studs: x right, y DOWN, z toward the robot. The claw points along -z.
Jaw A (left) pivots at x = 0, jaw B (right) at x = 2.5, both at z = -1.

LDraw part frames used here (verified in design/ldraw, see docs/09-REFERENCE.md):
  axles (3706, 44294, 3707, 60485, 32062) lie along x; bushes and gears lie along z;
  pins (61332, 6558) lie along x; motor 54696p01 output faces -y, its origin on the output axis.

Writes claw.mpd (the build, jaws open), claw-open.mpd and claw-closed.mpd.
"""

import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "tools", "cad"))
from ldr import ROT_X90, ROT_Y90, ROT_Z90, Model, matmul  # noqa: E402

BLACK, GREY, YELLOW, TAN, MAGENTA, AZURE, RED, BLUE = 0, 71, 14, 19, 26, 322, 4, 1

REQS = ("C1", "C2", "C3", "C4", "C5", "C6")

# ---- layout (studs)
GAP = 2.5  # (20 + 20) / 16: the 20T pair meshes here; jaw A at x = 0, jaw B at x = GAP
J = -1.0  # jaw pivot z
SPINE_Z = 0.0  # spines run along x; the cross blocks' pin holes sit 1 stud ahead at z = J
MOTOR = (0.0, 0.0, 2.0)  # motor D origin = output axis; 3 studs behind jaw A: (12 + 36) / 16
Y_DRIVE, Y_UP, Y_PAIR, Y_LOW, Y_JAW1, Y_JAW2 = -3, -1, 0, 1, 2, 3
L_X = -3.0  # the left 3x5 L, one stud out from the motor face (the left rail is between)
RAIL_X = 2.0  # side rails at x = +-2, against the motor faces (x = +-1.5)
RAIL_Z = 6.0  # 11L rail centre: holes z = 1 .. 11
MOTOR_PIN_Z = (1, 3, 9)  # motor side holes (row y = +1): local z = -1, +1, +7
STOP_DX = 2.0  # stop post 2 studs outboard of each pivot (v1's 63 deg stop)
POST_R = 0.4  # pin radius
HALF = 0.5  # half a beam width (capsule radius of a jaw)

# Jaw = 32348: axle hole on the pivot, 3 studs straight ahead, then bent inward.
# The tip hole sits 2.4 inward and 4.8 ahead of the pivot.
JAW_PTS = ((0.0, 0.0), (0.0, 3.0), (2.4, 4.8))  # (inward, ahead) from the pivot
BEND = (0.0, 3.0)
STOPS = (-STOP_DX, GAP + STOP_DX)  # post x for jaw A, jaw B (z = J)

CROSS = (1, 0, 0, 0, 0, 1, 0, -1, 0)  # 6536 on an x axle, pin hole 1 stud forward, vertical
UPRIGHT = (0, 1, 0, 0, 0, 1, 1, 0, 0)  # 32140 standing up, holes along x
L_SIDE = (0, 1, 0, -1, 0, 0, 0, 0, 1)  # 32526: short leg up, long leg back, holes along x
FLIP_X = (1, 0, 0, 0, -1, 0, 0, 0, -1)  # 32348 pointing -z, bent toward +x (jaw A)
FLIP_Y = (-1, 0, 0, 0, 1, 0, 0, 0, -1)  # mirror image, bent toward -x (jaw B)


def roty(deg):
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    return (c, 0, s, 0, 1, 0, -s, 0, c)


# ---- jaw motion in the (x, z) plane. Each jaw is capsules of radius HALF: pivot -> bend -> tip.
# check.py only warns about the turned jaws (loose boxes); this is the real sweep check.
def jaw_pts(side, deg):
    """World (x, z) points of jaw A (side=+1) or B (side=-1), turned `deg` outward."""
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    px = 0.0 if side > 0 else GAP
    return [(px + side * (u * c - v * s), J - u * s - v * c) for u, v in JAW_PTS]


def seg_dist(p, q, a, b):
    """Shortest distance between segments pq and ab (2D)."""

    def pt_seg(o, s0, s1):
        dx, dz = s1[0] - s0[0], s1[1] - s0[1]
        n = dx * dx + dz * dz
        t = 0.0 if n == 0 else max(0.0, min(1.0, ((o[0] - s0[0]) * dx + (o[1] - s0[1]) * dz) / n))
        return math.hypot(o[0] - s0[0] - t * dx, o[1] - s0[1] - t * dz)

    def cross(o, s0, s1):
        return (s1[0] - s0[0]) * (o[1] - s0[1]) - (s1[1] - s0[1]) * (o[0] - s0[0])

    if cross(p, a, b) * cross(q, a, b) < 0 and cross(a, p, q) * cross(b, p, q) < 0:
        return 0.0
    return min(pt_seg(p, a, b), pt_seg(q, a, b), pt_seg(a, p, q), pt_seg(b, p, q))


def segments(pts):
    return list(zip(pts, pts[1:], strict=False))


def jaw_gap(deg):
    """Clearance between the two jaws (negative = they would overlap)."""
    sa, sb = segments(jaw_pts(1, deg)), segments(jaw_pts(-1, deg))
    return min(seg_dist(*p, *q) for p in sa for q in sb) - 2 * HALF


def post_gap(deg):
    """Smallest clearance between a jaw and its own stop post (both sides)."""
    gaps = []
    for side, x in ((1, STOPS[0]), (-1, STOPS[1])):
        post = (x, J)
        d = min(seg_dist(post, post, *s) for s in segments(jaw_pts(side, deg)))
        gaps.append(d - HALF - POST_R)
    return min(gaps)


def solve(f, lo, hi):
    """Bisection for f(deg) == 0 with f(lo) and f(hi) of opposite signs."""
    for _ in range(60):
        mid = (lo + hi) / 2
        if (f(mid) > 0) == (f(lo) > 0):
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def closed_angle():
    """Outward turn (deg) where the jaw tips first touch: C2's closed-empty stop."""
    return solve(jaw_gap, 0.0, 45.0)


def open_angle():
    """Outward turn (deg) where each jaw's straight leg meets its post: C2's open stop."""
    return solve(post_gap, 30.0, 89.0)


def tip_gap(deg):
    """Clear gap between the jaw tips (C3)."""
    (ax, _), (bx, _) = jaw_pts(1, deg)[-1], jaw_pts(-1, deg)[-1]
    return bx - ax - 2 * HALF


def sweep_ok(closed, opened, steps=200):
    """Between the stops the jaws never overlap each other or a post."""
    for i in range(steps + 1):
        deg = closed + (opened - closed) * i / steps
        if jaw_gap(deg) < -1e-6 or post_gap(deg) < -1e-6:
            return False, deg
    return True, None


# ---- building
def spine(m, y, stops):
    """Spine axle along x (LDraw axles lie along x): the 32526 at x = -3, then a stop block
    (lower spine) or a bush at -2, a bush, block A, three 1/2 bushes (the half stud), block B,
    the 32140 at 3.5, and on the lower spine the right stop block at 4.5."""
    left = L_X - 0.5
    right = (STOPS[1] + 0.5) if stops else (GAP + 1.5)
    length = math.ceil(right - left)
    axle, colour = {8: ("3707", BLACK), 9: ("60485", GREY)}[length]
    m.place(axle, colour, (left + length / 2, y, SPINE_Z))
    if stops:
        m.place("6536", BLACK, (STOPS[0], y, SPINE_Z), CROSS)
    else:
        m.place("3713", GREY, (STOPS[0], y, SPINE_Z), ROT_Y90)
    m.place("3713", GREY, (-1, y, SPINE_Z), ROT_Y90)
    m.place("6536", BLACK, (0, y, SPINE_Z), CROSS)
    for i in range(int(round((GAP - 1) / 0.5))):
        m.place("32123b", YELLOW, (0.75 + 0.5 * i, y, SPINE_Z), ROT_Y90)
    m.place("6536", BLACK, (GAP, y, SPINE_Z), CROSS)
    if stops:
        m.place("6536", BLACK, (STOPS[1], y, SPINE_Z), CROSS)
    if left + length > right:  # the axle pokes out: cap it with a half bush
        m.place("32123b", YELLOW, (right + 0.25, y, SPINE_Z), ROT_Y90)


def place_jaw(m, side, deg, y):
    rot = matmul(roty(deg if side > 0 else -deg), FLIP_X if side > 0 else FLIP_Y)
    px = 0.0 if side > 0 else GAP
    m.place("32348", BLACK, (px, y, J), rot, angled=True)


def jaw_link(m, side, deg):
    """Pins tie the two jaw layers together at the bend (round hole) and the tip (axle hole)."""
    pts = jaw_pts(side, deg)
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    px = 0.0 if side > 0 else GAP
    u, v = BEND
    bend = (px + side * (u * c - v * s), J - u * s - v * c)
    m.place("61332", BLACK, (bend[0], 2.5, bend[1]), ROT_Z90, angled=True)  # pin, both layers
    m.place("32062", RED, (pts[-1][0], 2.5, pts[-1][1]), ROT_Z90, angled=True)  # axle 2 at the tip


def build(name, deg):
    m = Model(name, requirements=REQS)
    m.comment("MULE Claw v2, option A (HOOK). Jaws turned %.1f deg outward" % deg)

    # Step 1: motor D, flat along the arm, output up
    m.place("54696p01", AZURE, MOTOR)
    m.step()

    # Step 2: right rail (arm mount, provisional): 11L beam on the motor's right face
    m.comment("arm mount (provisional): 11L rails, free holes at z = 10, 11 behind the motor")
    m.place("32525", MAGENTA, (RAIL_X, Y_LOW, RAIL_Z), ROT_Z90)
    for z in MOTOR_PIN_Z:
        m.place("61332", BLACK, (1.5, Y_LOW, z))
    m.step()

    # Step 3: left rail and the left 3x5 L: long pins go through both into the motor
    m.place("32525", MAGENTA, (-RAIL_X, Y_LOW, RAIL_Z), ROT_Z90)
    m.place("61332", BLACK, (-1.5, Y_LOW, MOTOR_PIN_Z[2]))
    m.place("32526", AZURE, (L_X, Y_LOW, SPINE_Z), L_SIDE)
    for z in MOTOR_PIN_Z[:2]:
        m.place("6558", BLUE, (-2, Y_LOW, z))  # 3L: 32526 + rail + motor
    m.step()

    # Step 4: lower spine with both stop blocks, the right 2x4 L, and the two stop posts
    m.place("32140", YELLOW, (GAP + 1, Y_UP, SPINE_Z), UPRIGHT)  # slide on now; keyed in step 6
    spine(m, Y_LOW, stops=True)
    for x in STOPS:
        m.place("6558", BLUE, (x, Y_LOW + 1, J), ROT_Z90)  # 3L pin, y 0.5 .. 3.5: both jaw layers
    m.step()

    # Step 5: jaw axles and the meshing 20T pair
    m.place("44294", YELLOW, (0, 0, J), ROT_Z90)  # axle 7, y -3.5 .. 3.5
    m.place("3706", RED, (GAP, 0.5, J), ROT_Z90)  # axle 6, y -2.5 .. 3.5
    m.place("18575", TAN, (0, Y_PAIR, J), ROT_X90)
    m.place("18575", TAN, (GAP, Y_PAIR, J), ROT_X90)
    m.step()

    # Step 6: upper spine (the 32140's axle hole keys it) and the spacers on the jaw axles
    spine(m, Y_UP, stops=False)
    m.place("3713", GREY, (0, -2, J), ROT_X90)  # spacer under the 36T
    m.place("3713", GREY, (GAP, -2, J), ROT_X90)  # keeps jaw B's axle down
    m.step()

    # Step 7: drive: 12T on the motor output, 36T on jaw A, across the top
    m.place("32062", RED, (0, -2.5, MOTOR[2]), ROT_Z90)  # axle 2, y -3.5 .. -1.5
    m.place("32270", BLACK, (0, Y_DRIVE, MOTOR[2]), ROT_X90)
    m.place("32498", BLACK, (0, Y_DRIVE, J), ROT_X90)
    m.step()

    # Step 8: two-layer jaws, linked at the bend and the tip (their pose is what the variants change)
    for y in (Y_JAW1, Y_JAW2):
        place_jaw(m, 1, deg, y)
        place_jaw(m, -1, deg, y)
    jaw_link(m, 1, deg)
    jaw_link(m, -1, deg)
    m.step()
    return m


def main():
    closed, opened = closed_angle(), open_angle()
    ok, bad = sweep_ok(closed, opened)
    print(
        "jaw travel: closed %.1f deg, open %.1f deg outward (%.1f deg per jaw, %.0f deg at motor)"
        % (closed, opened, opened - closed, 3 * (opened - closed))
    )
    print("tip gap when open: %.1f studs (%.0f mm)" % (tip_gap(opened), 8 * tip_gap(opened)))
    print("jaw sweep: %s" % ("clear between the stops" if ok else "COLLIDES at %.1f deg" % bad))
    if not ok:
        sys.exit(1)
    for name, deg in (("claw", opened), ("claw-open", opened), ("claw-closed", closed)):
        print("wrote", build(name, deg).write(os.path.join(HERE, name + ".mpd")))


if __name__ == "__main__":
    main()
