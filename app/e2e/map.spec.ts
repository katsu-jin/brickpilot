import { expect, test, type Page } from '@playwright/test';

// The Map's specs start from Drive's lanes view: Demo's 3D view would parse its model meanwhile.
test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes')),
);

// T6.3 Map screen (04-APP §5.3) in Demo mode: E-01's "map path grows", the tools, Truth, and the
// 60 fps budget with 5,000 path points.

async function startDemo(page: Page, query = '') {
  await page.goto(`/${query}`);
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
}

async function holdStick(page: Page, dx: number, dy: number, ms: number) {
  const box = await page.getByTestId('joystick').boundingBox();
  if (!box) throw new Error('no joystick');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx * (box.width / 2), cy + dy * (box.height / 2), { steps: 5 });
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

async function dragCanvas(page: Page, dx: number, dy: number) {
  const box = await page.getByTestId('map-canvas').boundingBox();
  if (!box) throw new Error('no canvas');
  const x = box.x + box.width * 0.4;
  const y = box.y + box.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}

test('E-01: Demo → drive → the map path grows', async ({ page }) => {
  await startDemo(page);
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('map-counts')).toContainText('path 0 mm');
  await page.getByTestId('tab-drive').click();
  await holdStick(page, 0, -0.9, 1500);
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('map-counts')).not.toContainText('path 0 mm');
  await expect(page.getByTestId('map-pose')).toContainText(/x\s*\d+\s*mm/);
});

test('Zero needs a second tap, then sends Z and starts a new map', async ({ page }) => {
  await startDemo(page);
  await holdStick(page, 0, -0.9, 1000);
  await page.getByTestId('tab-map').click();
  await expect(page.getByTestId('map-counts')).not.toContainText('path 0 mm');
  const zero = page.getByTestId('map-zero');
  await zero.click();
  await expect(zero).toHaveText('Zero?');
  await expect(page.getByRole('status')).toContainText('Tap again: pose goes to 0');
  await zero.click();
  await expect(zero).toHaveText('Zero');
  await expect(page.getByTestId('map-counts')).toContainText('path 0 mm');
  await expect(page.getByTestId('map-pose')).toContainText(/x\s*0\s*mm/);
  // Left alone, the armed state times out.
  await zero.click();
  await expect(zero).toHaveText('Zero?');
  await expect(zero).toHaveText('Zero', { timeout: 5000 });
});

test('Clear wipes the map at once and Undo brings it back', async ({ page }) => {
  await startDemo(page);
  await holdStick(page, 0, -0.9, 1000);
  await page.getByTestId('tab-map').click();
  const counts = page.getByTestId('map-counts');
  await expect(counts).not.toContainText('path 0 mm');
  // MULE coasts for a moment after the stick lets go: read the path once it has settled.
  const readPath = async () => /path (\S+ m{1,2})/.exec((await counts.textContent()) ?? '')?.[1];
  let path = await readPath();
  await expect
    .poll(async () => {
      const prev = path;
      await page.waitForTimeout(300);
      path = await readPath();
      return path === prev;
    })
    .toBe(true);
  await page.getByTestId('map-clear').click();
  await expect(counts).toContainText('path 0 mm');
  await expect(page.getByTestId('toast').last()).toContainText('Map cleared');
  await page.getByTestId('toast-action').click();
  await expect(counts).toContainText(`path ${path ?? '?'}`);
});

test('panning drops Follow; Follow brings the robot back; Truth is a Demo switch', async ({
  page,
}) => {
  await startDemo(page);
  await page.getByTestId('tab-map').click();
  const follow = page.getByTestId('map-follow');
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await dragCanvas(page, 60, 40);
  await expect(follow).toHaveAttribute('aria-pressed', 'false');
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'true');

  const truth = page.getByTestId('map-truth');
  await expect(truth).toHaveAttribute('aria-checked', 'true');
  await truth.click();
  await expect(truth).toHaveAttribute('aria-checked', 'false');
  await truth.click();

  // Disconnected: no truth source, and the robot tools say why they are off.
  await page.getByTestId('link-pill').click();
  await page.getByRole('button', { name: /Disconnect/ }).click();
  await page.keyboard.press('Escape');
  await expect(truth).toBeHidden();
  await expect(page.getByTestId('map-scan')).toBeDisabled();
  await expect(page.getByTestId('map-zero')).toBeDisabled();
});

test('Scan from the Map writes the nearest hit on it; Auto opens the Map', async ({ page }) => {
  await startDemo(page);
  await page.getByTestId('tab-map').click();
  await page.getByTestId('map-scan').click();
  await expect(page.getByTestId('map-home')).toBeDisabled(); // one run at a time
  await expect(page.getByTestId('map-nearest')).toContainText(/nearest \d+ mm at [−-]?\d+°/, {
    timeout: 20000,
  });
  await expect(page.getByTestId('map-nearest').locator('span')).toBeVisible();
  await expect(page.getByTestId('map-counts')).toContainText('1 scan');
  await page.getByTestId('tab-auto').click();
  await page.getByTestId('scan-open-map').click();
  await expect(page.getByTestId('tab-map')).toHaveAttribute('aria-current', 'page');
});

test('holds 60 fps panning a map of 5,000 path points @perf', async ({ page }) => {
  await startDemo(page, '?e2e');
  await page.getByTestId('tab-map').click();
  await page.evaluate(() => {
    type M = {
      onTelemetry(t: { x: number; y: number; h: number; d: number }): void;
      path: { n: number };
    };
    const s = (window as unknown as { __studio: { store: { map: M; mapChanged(): void } } })
      .__studio.store;
    // A synthetic spiral run: 4,999 points ~12 mm apart (the live pose makes 5,000), each with a hit.
    for (let i = 0; s.map.path.n < 4999; i++) {
      const a = i * 0.05;
      const r = 200 + i * 0.3;
      s.map.onTelemetry({ x: r * Math.cos(a), y: r * Math.sin(a), h: (a * 180) / Math.PI, d: 300 });
    }
    s.mapChanged();
  });
  const box = await page.getByTestId('map-canvas').boundingBox();
  if (!box) throw new Error('no canvas');
  const frames = page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const t: number[] = [];
        const step = (now: number) => {
          t.push(now);
          if (now - (t[0] ?? NaN) < 2000) requestAnimationFrame(step);
          else resolve(t.slice(1).map((v, i) => v - (t[i] ?? NaN)));
        };
        requestAnimationFrame(step);
      }),
  );
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 0; i < 60; i++)
    await page.mouse.move(
      box.x + box.width / 2 + Math.sin(i / 6) * 80,
      box.y + box.height / 2 + Math.cos(i / 6) * 80,
    );
  await page.mouse.up();
  const dts = (await frames).sort((a, b) => a - b);
  const median = dts[Math.floor(dts.length / 2)] ?? NaN;
  const p95 = dts[Math.floor(dts.length * 0.95)] ?? NaN;
  expect(
    await page.evaluate(() => {
      const s = (window as unknown as { __studio: { store: { map: { path: { n: number } } } } })
        .__studio.store;
      return s.map.path.n;
    }),
  ).toBeGreaterThanOrEqual(4999);
  console.log(
    `map perf: ${dts.length} frames, median ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`,
  );
  expect(median).toBeLessThanOrEqual(17.5);
  // GitHub's shared runners draw with no GPU: there >5 % of frames miss one vsync (p95 33.3 ms,
  // median still 16.7) while a real machine holds 16.8. CI allows one missed vsync, no more.
  expect(p95).toBeLessThanOrEqual(process.env.CI ? 34 : 25);
});
