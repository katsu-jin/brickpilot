// Render a design to PNGs with three.js LDrawLoader in headless Chromium (replaces the
// LeoCAD CLI, whose Homebrew cask was disabled on 2026-09-01; see docs/11).
//
//   node tools/cad/render.mjs <part>          -> design/<part>/renders/*.png
//   node tools/cad/render.mjs <part> --view   -> serve the interactive viewer and print its URL
//
// design/<part>/<part>.mpd is the main model: iso/front/side/top/back views plus one image
// per building step. Every other design/<part>/*.mpd is a motion variant (e.g. claw-open):
// iso + front views only.
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(ROOT, 'app', 'package.json'));
const PY = existsSync(join(ROOT, '.venv/bin/python')) ? join(ROOT, '.venv/bin/python') : 'python3';

const [part, flag] = process.argv.slice(2);
if (!part) {
  console.error('usage: render.mjs <part> [--view]');
  process.exit(2);
}
const dir = join(ROOT, 'design', part);
const models = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.mpd')).sort() : [];
if (!models.length) {
  console.error(`no .mpd in design/${part} (run design/${part}/${part}.py first)`);
  process.exit(2);
}

// 1. pack each model with the library files it uses, plus a build-page manifest
const build = join(dir, 'build');
mkdirSync(build, { recursive: true });
const packed = models.map(f => {
  const name = f.replace(/\.mpd$/, '');
  const out = join(build, name + '.packed.mpd');
  const man = join(build, name + '.json');
  const title = name.toUpperCase().replace(/-/g, ' · ');
  const r = spawnSync(PY, [join(ROOT, 'tools/cad/geometry.py'), 'pack', join(dir, f), out, man, title], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  return { name, main: name === part.replace(/^_/, ''), model: '/' + relative(ROOT, out), manifest: '/' + relative(ROOT, man) };
});

// 2. static server on the repo root (three.js from app/node_modules, LDConfig from design/ldraw)
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const file = join(ROOT, p);
  if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'text/plain' });
  createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(flag === '--view' ? 5180 : 0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/tools/cad/viewer.html`;
const url = m => `${base}?model=${encodeURIComponent(m.model)}&manifest=${encodeURIComponent(m.manifest)}`;

if (flag === '--view') {
  for (const m of packed) console.log(`${m.name}: ${url(m)}`);
  console.log('Ctrl-C to stop.');
} else {
  const { chromium } = require('@playwright/test');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  page.on('pageerror', e => console.error('page error:', e.message));
  const outDir = join(dir, 'renders');
  mkdirSync(outDir, { recursive: true });
  const written = [];
  const shot = async name => {
    const f = join(outDir, name + '.png');
    writeFileSync(f, await page.screenshot());
    written.push(relative(ROOT, f));
  };
  for (const m of packed) {
    await page.goto(url(m) + '&render=1');
    await page.waitForFunction(() => window.studio && (window.studio.ready || window.studio.error), null, { timeout: 120000 });
    const err = await page.evaluate(() => window.studio.error);
    if (err) throw new Error(`${m.name}: ${err}`);
    const steps = await page.evaluate(() => window.studio.steps);
    for (const v of m.main ? ['iso', 'front', 'side', 'top', 'back'] : ['iso', 'front']) {
      await page.evaluate(v => window.studio.view(v), v);
      await shot(`${m.name}-${v}`);
    }
    if (m.main && steps > 1) {
      await page.evaluate(() => window.studio.view('iso'));
      for (let k = 0; k < steps; k++) {
        await page.evaluate(k => window.studio.step(k), k);
        await shot(`${m.name}-step-${String(k + 1).padStart(2, '0')}`);
      }
    }
  }
  await browser.close();
  server.close();
  console.log(written.join('\n'));
}
