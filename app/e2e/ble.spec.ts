import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { HUBSIM, installFakeBluetooth, type FakeBleHooks } from './fakeBluetooth';

// 08-TESTING §5 E-05: the app over a fake Web Bluetooth link to the REAL hub program
// (hub/dist/mule.py on the Pybricks mock, in real time, via tools/hubsim/server.py).

type LogLine = [number, string];

const hooks = (page: Page) =>
  page.evaluate(() => {
    const h = (window as unknown as { __fakeBle: FakeBleHooks }).__fakeBle;
    return { maxWriteSeen: h.maxWriteSeen, writes: h.writes };
  });

async function hubLog(request: APIRequestContext, id: string): Promise<LogLine[]> {
  const res = await request.get(`${HUBSIM}/log/${id}`);
  expect(res.ok()).toBe(true);
  return (await res.json()) as LogLine[];
}

async function hubState(request: APIRequestContext, id: string) {
  const res = await request.get(`${HUBSIM}/state/${id}`);
  return (await res.json()) as { t: number; host: boolean; running: boolean; moving: boolean };
}

async function holdStick(page: Page, dx: number, dy: number) {
  const box = await page.getByTestId('joystick').boundingBox();
  if (!box) throw new Error('no joystick');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx * (box.width / 2), cy + dy * (box.height / 2), { steps: 5 });
  return () => page.mouse.up();
}

async function connect(page: Page, hubId: string, maxWrite: number) {
  await installFakeBluetooth(page, { hubId, maxWrite });
  await page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Connect MULE' }).click();
  // Auto-start, calibration (~2.5 s of real time), E READY → ? → I → config replay.
  await expect(page.getByTestId('link-pill')).toContainText('Ready', { timeout: 20_000 });
}

const newHubId = (project: string) =>
  `${project}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

test('E-05: handshake, telemetry, drive, link drop stops the hub, reconnect, e-stop', async ({
  page,
  request,
}, info) => {
  test.setTimeout(60_000);
  const id = newHubId(info.project.name);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await connect(page, id, 20);

  // Handshake and telemetry came from the hub program itself.
  const boot = (await hubLog(request, id)).map(([, s]) => s);
  expect(boot).toContain('# program start'); // the app auto-started it
  expect(boot.some((s) => s.startsWith('I proto=1 build=MULE '))).toBe(true);
  await expect(page.getByTestId('distance')).toHaveText(/\d+ mm|no echo/);

  // Drive.
  const release = await holdStick(page, 0, -0.9);
  await expect(page.getByTestId('speed')).not.toHaveText(/^0/, { timeout: 5000 });
  await expect.poll(async () => (await hubState(request, id)).moving).toBe(true);

  // Drop the link mid-drive: the app says so and locks the controls…
  await page.evaluate(() => (window as unknown as { __fakeBle: FakeBleHooks }).__fakeBle.drop());
  await expect(page.getByTestId('link-pill')).toContainText('Link lost');
  await expect(page.getByTestId('joystick')).toHaveAttribute('aria-disabled', 'true');
  // …and the hub, hearing nothing, stops the robot on its own (watchdog wd=600 ms; B-12: < 1 s).
  await expect
    .poll(
      async () => {
        const s = await hubState(request, id);
        return !s.host && !s.moving;
      },
      { timeout: 3000 },
    )
    .toBe(true);
  await release();

  // Reconnect: the app retries on its own and finds the same program, parked.
  await page.evaluate(() => (window as unknown as { __fakeBle: FakeBleHooks }).__fakeBle.restore());
  await expect(page.getByTestId('link-pill')).toContainText('Ready', { timeout: 20_000 });
  await expect(page.getByTestId('joystick')).not.toHaveAttribute('aria-disabled', 'true');
  const after = await hubLog(request, id);
  expect(after.filter(([, s]) => s === '# program start')).toHaveLength(1);
  // The hub's log, back on air: its first telemetry shows the robot standing still.
  const back = after.findLastIndex(([, s]) => s === '# host on');
  const firstT = async () =>
    (await hubLog(request, id)).slice(back).find(([, s]) => s.startsWith('T '))?.[1] ?? '';
  await expect.poll(firstT).toMatch(/ v=0 /);

  // E-STOP reaches the hub.
  await page.getByRole('button', { name: 'Emergency stop' }).click();
  await expect(page.getByTestId('estop-banner')).toBeVisible();
  await expect
    .poll(async () => (await hubLog(request, id)).some(([, s]) => s.startsWith('E ESTOP')))
    .toBe(true);

  expect((await hooks(page)).maxWriteSeen).toBeLessThanOrEqual(20);
  expect(errors).toEqual([]);
});

test('E-05: a 100-byte MTU packs commands into bigger writes', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'pixel7-portrait', 'packing does not depend on the viewport');
  test.setTimeout(60_000);
  const id = newHubId(info.project.name);
  await connect(page, id, 100);
  const release = await holdStick(page, 0.5, -0.9);
  await expect(page.getByTestId('speed')).not.toHaveText(/^0/, { timeout: 5000 });
  await release();
  const { maxWriteSeen } = await hooks(page);
  expect(maxWriteSeen).toBeGreaterThan(20);
  expect(maxWriteSeen).toBeLessThanOrEqual(100);
  expect((await hubLog(request, id)).some(([, s]) => s.startsWith('I proto=1 build=MULE '))).toBe(
    true,
  );
});
