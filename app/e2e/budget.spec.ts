import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

// E-09 (08-TESTING): bundle budgets (04-APP §10) on the build Playwright serves (app/dist).
// The shell is what the service worker precaches, so what every phone downloads and keeps.
// Demo's 3D view (three.js chunk + stand-in model) loads only on demand and has its own cap.
const SHELL_BUDGET = 200 * 1024;
const DEMO_3D_BUDGET = 360 * 1024; // ~10 % over 8 Dec (chunk 160 KB + model 164 KB)
const DIST = join(import.meta.dirname, '..', 'dist');

const gz = (rel: string) => gzipSync(readFileSync(join(DIST, rel)), { level: 9 }).length;
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;

test('E-09 bundle budgets', () => {
  const info = test.info();
  test.skip(info.project.name !== 'pixel7-portrait', 'reads files on disk: one project is enough');

  // workbox-build writes the precache list into sw.js as {url:"…",revision:…} entries.
  const sw = readFileSync(join(DIST, 'sw.js'), 'utf8');
  const precached = [...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1] ?? '');
  expect(precached).toContain('index.html');
  // sw.js loads its workbox runtime as an AMD module: define(["./workbox-<hash>"], …).
  const workbox = /(workbox-[0-9a-f]+)/.exec(sw)?.[1];
  expect(workbox, 'workbox runtime').toBeTruthy();
  // 04-APP §10 excludes icons.
  const shell = [...precached, 'sw.js', `${workbox}.js`].filter((f) => !/\.(png|svg)$/.test(f));
  const shellBytes = shell.reduce((s, f) => s + gz(f), 0);

  const assets = readdirSync(join(DIST, 'assets')).map((f) => `assets/${f}`);
  const threeChunk = assets.filter((f) => /^assets\/mule3d-.*\.js$/.test(f));
  expect(threeChunk, 'the 3D view stays a lazy chunk').toHaveLength(1);
  expect(precached.filter((f) => f.startsWith('assets/mule3d-'))).toEqual([]);
  const models = readdirSync(join(DIST, 'models')).map((f) => `models/${f}`);
  const demo3dBytes = [...threeChunk, ...models].reduce((s, f) => s + gz(f), 0);

  info.annotations.push({
    type: 'budget',
    description: `shell ${kb(shellBytes)} / ${kb(SHELL_BUDGET)}; Demo 3D ${kb(demo3dBytes)} / ${kb(DEMO_3D_BUDGET)}`,
  });
  expect(shellBytes, `app shell gzipped (${shell.join(', ')})`).toBeLessThan(SHELL_BUDGET);
  expect(demo3dBytes, 'Demo 3D chunk + model gzipped').toBeLessThan(DEMO_3D_BUDGET);
});
