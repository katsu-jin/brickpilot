import { expect, test, type Page } from '@playwright/test';

// These specs drive the lanes view (odometry, Guard, Top speed, Pad); Demo opens in 3D otherwise.
test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes')),
);

// 08-TESTING E-08: tilt drive as a dead-man pad, and the landscape thumb cluster (04-APP §5.1).
// Orientation readings are synthetic: a page interval fires `deviceorientation` every 50 ms.

const landscape = (page: Page) => {
  const v = page.viewportSize();
  return !!v && v.width > v.height;
};

/** Hold the phone `fwd` degrees tipped forward from 40° toward the user, in any screen angle. */
async function tilt(page: Page, fwd: number) {
  await page.evaluate((f) => {
    const w = window as unknown as { __tilt?: number };
    clearInterval(w.__tilt);
    const y = 40 - f; // screen axis: top edge toward the user
    const a = (((Math.round((screen.orientation?.angle ?? 0) / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
    const pairs: [number, number][] = [
      [y, 0],
      [0, -y],
      [-y, 0],
      [0, y],
    ];
    const [beta, gamma] = pairs[a] ?? [y, 0];
    const fire = () =>
      window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta, gamma }));
    fire();
    w.__tilt = window.setInterval(fire, 50);
  }, fwd);
}

async function start(page: Page) {
  await page.context().grantPermissions(['accelerometer', 'gyroscope', 'magnetometer']);
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await tilt(page, 0);
  await page.getByTestId('tilt-toggle').click();
  await expect(page.getByTestId('tilt-pad')).toBeVisible();
}

async function holdPad(page: Page) {
  const box = await page.getByTestId('tilt-pad').boundingBox();
  if (!box) throw new Error('no tilt pad');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}

test('E-08: tilt drives only while the pad is held', async ({ page }) => {
  await start(page);
  await tilt(page, 14); // tipped forward, thumb off: nothing moves
  await page.waitForTimeout(800);
  await expect(page.getByTestId('speed')).toHaveText(/^0/);

  await tilt(page, 0);
  await holdPad(page); // neutral is captured here
  await tilt(page, 14);
  await expect(page.getByTestId('speed')).not.toHaveText(/^0/, { timeout: 3000 });

  await page.mouse.up(); // lift the thumb: D 0 0
  await expect(page.getByTestId('speed')).toHaveText(/^0/, { timeout: 3000 });
});

test('E-08: E-STOP while held stays stopped until a new touch', async ({ page }) => {
  await start(page);
  await holdPad(page);
  await tilt(page, 14);
  await expect(page.getByTestId('speed')).not.toHaveText(/^0/, { timeout: 3000 });
  await page.keyboard.press('Space');
  await expect(page.getByTestId('estop-banner')).toBeVisible();
  await expect(page.getByTestId('pad-status')).toHaveText('Lift to re-arm'); // announced
  await tilt(page, 0); // back through neutral, still held
  await tilt(page, 14);
  await page.waitForTimeout(800);
  await expect(page.getByTestId('estop-banner')).toBeVisible();
  await page.mouse.up();
  await page.waitForTimeout(500);
  await expect(page.getByTestId('estop-banner')).toBeVisible(); // lifting sent nothing
  await tilt(page, 0);
  await holdPad(page); // a new touch re-arms
  await tilt(page, 14);
  await expect(page.getByTestId('estop-banner')).toBeHidden({ timeout: 3000 });
  await page.mouse.up();
});

test('E-08: hiding the page turns tilt off; no reading says so', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByTestId('tilt-pad')).toBeHidden();
  await expect(page.getByTestId('joystick')).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      get: () => 'visible',
      configurable: true,
    });
    clearInterval((window as unknown as { __tilt?: number }).__tilt);
  });
  await page.getByTestId('tilt-toggle').click();
  const note = page.getByTestId('drive-say');
  await expect(note).toBeVisible();
  await expect(note).toHaveText('No tilt sensor on this phone', {
    timeout: 3000,
  });
  await expect(page.getByTestId('joystick')).toBeVisible();
});

test('E-08: the gamepad hint clearing does not move the stick', async ({ page }) => {
  test.skip(landscape(page), 'the Gamepad button is portrait only');
  await page.addInitScript(() => {
    screen.orientation.lock = () => Promise.reject(new DOMException('no', 'NotSupportedError'));
    // No WebGL: Demo has no 3D view, so Pad keeps its place in the stick's foot (as on a live hub).
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      id: string,
      o?: unknown,
    ) {
      return /webgl/.test(id)
        ? null
        : get.call(this, id as '2d', o as CanvasRenderingContext2DSettings);
    } as typeof get;
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await expect(page.getByTestId('view-3d')).toHaveCount(0);
  await page.getByTestId('gamepad-btn').click();
  const say = page.getByTestId('drive-say');
  await expect(say).toHaveText('Turn the phone sideways for the gamepad');
  const before = await page.getByTestId('joystick').boundingBox();
  await expect(say).toHaveText('', { timeout: 6000 });
  expect(await page.getByTestId('joystick').boundingBox()).toEqual(before);
});

test('E-08 / T5.1: the Top speed row sets the top speed (both orientations)', async ({ page }) => {
  await start(page);
  await page.getByTestId('pad-speed-turbo').click();
  await expect(page.getByTestId('pad-speed-turbo')).toHaveAttribute('aria-checked', 'true');
  await page.locator('.tab', { hasText: 'Console' }).first().click();
  await expect(page.getByTestId('console')).toContainText('C vmax 100');
});
