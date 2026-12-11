import { expect, test, type Page } from '@playwright/test';

// Demo's 3D view (camera monitor): the stand-in MULE loads, follows the stick, orbits and returns
// to Chase, and the 3D | Lanes switch swaps back to the lanes. Software WebGL is slow on CI.
test.setTimeout(90_000);

async function startDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
}

test('3D: Demo opens Drive on the stand-in model, and it drives with the stick', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await startDemo(page);
  const scene = page.getByTestId('mule-scene');
  await expect(scene).toHaveAttribute('data-load', 'ready', { timeout: 60_000 });
  await expect(page.locator('.scene-note')).toHaveText('stand-in model');
  const gl = page.getByTestId('scene-gl');
  await expect(gl).toHaveAttribute('data-pose', /^-?\d+,-?\d+,-?\d+$/);
  const x0 = Number((await gl.getAttribute('data-pose'))?.split(',')[0]);

  const box = await page.getByTestId('joystick').boundingBox();
  if (!box) throw new Error('no joystick');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - box.height * 0.45, { steps: 5 });
  await expect
    .poll(async () => Number((await gl.getAttribute('data-pose'))?.split(',')[0]) - x0, {
      timeout: 15_000,
    })
    .toBeGreaterThan(50);
  // driving straight turns both wheels forward, together
  const [l = 0, r = 0] = ((await gl.getAttribute('data-wheels')) ?? '0,0').split(',').map(Number);
  expect(l).toBeGreaterThan(1);
  expect(Math.abs(l - r)).toBeLessThan(0.5);
  // Draw calls per frame while driving: the baked model draws in ~150; unbaked it was ~1,335,
  // which a budget phone could not keep up with (bake.ts). Counted between two of our frames.
  const draws = await page.evaluate(async () => {
    const c = document.querySelector('[data-testid=scene-gl] canvas') as HTMLCanvasElement;
    const gl = c.getContext('webgl2') as WebGL2RenderingContext;
    const el = gl.drawElements;
    const ar = gl.drawArrays;
    let n = 0;
    gl.drawElements = (...a) => (n++, el.apply(gl, a));
    gl.drawArrays = (...a) => (n++, ar.apply(gl, a));
    const frame = () => new Promise((res) => requestAnimationFrame(res));
    const counts: number[] = [];
    await frame();
    for (let i = 0; i < 3; i++) {
      n = 0;
      await frame();
      counts.push(n);
    }
    gl.drawElements = el;
    gl.drawArrays = ar;
    return Math.max(...counts);
  });
  expect(draws).toBeGreaterThan(0);
  expect(draws).toBeLessThan(400);
  await page.mouse.up();
  expect(errors).toEqual([]);
});

test('3D: a drag orbits, Chase comes back; Lanes swaps the view and is remembered', async ({
  page,
}) => {
  await startDemo(page);
  await expect(page.getByTestId('mule-scene')).toHaveAttribute('data-load', 'ready', {
    timeout: 60_000,
  });
  const chase = page.getByTestId('scene-chase');
  await expect(chase).toHaveAttribute('aria-pressed', 'true');
  const s = await page.getByTestId('scene-gl').boundingBox();
  if (!s) throw new Error('no scene');
  await page.mouse.move(s.x + s.width * 0.3, s.y + s.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width * 0.6, s.y + s.height * 0.5, { steps: 6 });
  await page.mouse.up();
  await expect(chase).toHaveAttribute('aria-pressed', 'false');
  await chase.click();
  await expect(chase).toHaveAttribute('aria-pressed', 'true');

  await page.getByTestId('view-lanes').click();
  await expect(page.getByTestId('mule-scene')).toHaveCount(0);
  await expect(page.getByTestId('odometry')).toBeVisible();
  // Lanes keeps the gamepad, beside the way back to 3D
  // (sideways the gamepad layout is already showing, so Pad hides as it does on a live hub)
  if (!test.info().project.name.includes('landscape'))
    await expect(page.getByTestId('gamepad-btn')).toBeVisible();
  await expect(page.getByTestId('view-3d')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('odometry')).toBeVisible();
  await page.getByTestId('view-3d').click();
  await expect(page.getByTestId('mule-scene')).toBeVisible();
});
