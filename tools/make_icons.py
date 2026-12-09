#!/usr/bin/env python3
"""Brickpilot app icon ("Throw"): the stick at full throw around its red rest point.

Writes the SVG sources into app/public/ and renders the PNG icons with headless Chrome.
Run: `make icons` (or `python3 tools/make_icons.py`). The outputs are committed.

Geometry (256-unit canvas, ring centred at 128,128):
- master: ring R96/r72, knob r40 thrown 76 units at exactly 45 deg up-right,
  cut-out 14 around the knob, red rest dot r14 at the ring centre (8 units clear of the cut-out).
- small: heavier cut for 16-32 px (the favicon): ring R92/r60, knob r44 at 80, cut-out 18, dot r18,
  nudged down-left 4 units so the whole mark sits centred.
The cut-out is real geometry (arcs), not a paper-coloured disc, so the mark works on any ground.
Colours: ink #1d2333, margin red #c22f26, paper #e9ece3 (DESIGN.md).
"""
import math
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, 'app', 'public')
ICONS = os.path.join(PUBLIC, 'icons')
INK, RED, PAPER = '#1d2333', '#c22f26', '#e9ece3'

MASTER = dict(R=96, r=72, k=40, gap=14, d=76, dot=14)
SMALL = dict(R=92, r=60, k=44, gap=18, d=80, dot=18, cx=124, cy=132)


def f(v):
    return ('%.2f' % v).rstrip('0').rstrip('.')


def mark(R, r, k, gap, d, dot, cx=128, cy=128):
    K = k + gap
    t = math.radians(-45)
    kx, ky = cx + d * math.cos(t), cy + d * math.sin(t)

    def alpha(rad):  # half-angle (around the ring centre) where a ring edge meets the cut-out
        return math.acos((rad * rad + d * d - K * K) / (2 * rad * d))

    ao, ai = alpha(R), alpha(r)

    def p(rad, a):
        return (cx + rad * math.cos(a), cy + rad * math.sin(a))

    po1, po2 = p(R, t + ao), p(R, t - ao)
    pi2, pi1 = p(r, t - ai), p(r, t + ai)

    def ksweep(a, b):  # cut-out arc on the short side
        a1 = math.atan2(a[1] - ky, a[0] - kx)
        a2 = math.atan2(b[1] - ky, b[0] - kx)
        return 1 if (a2 - a1 + math.pi) % (2 * math.pi) - math.pi > 0 else 0

    ring = (
        'M%s %s A%s %s 0 1 1 %s %s ' % (f(po1[0]), f(po1[1]), f(R), f(R), f(po2[0]), f(po2[1]))
        + 'A%s %s 0 0 %d %s %s ' % (f(K), f(K), ksweep(po2, pi2), f(pi2[0]), f(pi2[1]))
        + 'A%s %s 0 1 0 %s %s ' % (f(r), f(r), f(pi1[0]), f(pi1[1]))
        + 'A%s %s 0 0 %d %s %s Z' % (f(K), f(K), ksweep(pi1, po1), f(po1[0]), f(po1[1]))
    )
    return (
        '<path fill="%s" d="%s"/>' % (INK, ring)
        + '<circle cx="%s" cy="%s" r="%s" fill="%s"/>' % (f(kx), f(ky), f(k), INK)
        + '<circle cx="%s" cy="%s" r="%s" fill="%s"/>' % (f(cx), f(cy), f(dot), RED)
    )


def svg(body, tile=None, scale=1.0):
    bg = ''
    if tile == 'round':
        bg = '<rect width="256" height="256" rx="56" fill="%s"/>' % PAPER
    elif tile == 'full':
        bg = '<rect width="256" height="256" fill="%s"/>' % PAPER
    if scale != 1.0:
        g = '<g transform="translate(128 128) scale(%s) translate(-128 -128)">%s</g>'
        body = g % (f(scale), body)
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">'
        '<title>Brickpilot</title>%s%s</svg>\n' % (bg, body)
    )


# name -> (svg text, png sizes).
# Maskable: the mark's far edge (116 units) stays inside the 40 % safe circle.
FILES = {
    'favicon.svg': (svg(mark(**SMALL), 'round', 0.92), []),
    'icons/icon.svg': (
        svg(mark(**MASTER), 'round', 0.8),
        [('icons/icon-192.png', 192), ('icons/icon-512.png', 512)],
    ),
    'icons/maskable.svg': (svg(mark(**MASTER), 'full', 0.72), [('icons/maskable-512.png', 512)]),
    'icons/apple-touch.svg': (svg(mark(**MASTER), 'full', 0.78), [('apple-touch-icon.png', 180)]),
}

CHROMES = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'google-chrome', 'chromium', 'chromium-browser',
]


def find_chrome():
    for c in CHROMES:
        if os.path.isabs(c) and os.path.exists(c):
            return c
        if not os.path.isabs(c) and shutil.which(c):
            return shutil.which(c)
    return None


def render(svg_path, png_path, size, chrome):
    with tempfile.TemporaryDirectory() as tmp:
        html = os.path.join(tmp, 'icon.html')
        with open(svg_path) as fh:
            inner = fh.read().replace('<svg ', '<svg width="%d" height="%d" ' % (size, size), 1)
        with open(html, 'w') as fh:
            style = 'html,body{margin:0;background:transparent}svg{display:block}'
            fh.write('<!doctype html><style>%s</style>%s' % (style, inner))
        cmd = [chrome, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
               '--default-background-color=00000000', '--force-device-scale-factor=1',
               '--window-size=%d,%d' % (size, size), '--screenshot=%s' % png_path, 'file://' + html]
        subprocess.run(cmd, check=True, capture_output=True, timeout=60)


def main():
    os.makedirs(ICONS, exist_ok=True)
    chrome = find_chrome()
    for name, (text, pngs) in FILES.items():
        path = os.path.join(PUBLIC, name)
        with open(path, 'w') as fh:
            fh.write(text)
        print('wrote', os.path.relpath(path, ROOT))
        for png, size in pngs:
            if not chrome:
                sys.exit('No Chrome/Chromium found: cannot render %s' % png)
            out = os.path.join(PUBLIC, png)
            render(path, out, size, chrome)
            print('wrote', os.path.relpath(out, ROOT), '%dx%d' % (size, size))


if __name__ == '__main__':
    main()
