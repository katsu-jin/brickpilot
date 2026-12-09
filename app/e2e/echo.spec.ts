import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { HUBSIM, installFakeBluetooth } from './fakeBluetooth';

// E-14 (08-TESTING), T8.4: ECHO, the dummy build made with the add-a-build kit, runs as the REAL
// hub program (hub/dist/echo.py on the Pybricks mock, via tools/hubsim/server.py) and the app
// serves it through the Generic profile: no app code knows about ECHO.

type LogLine = [number, string];

async function hubLog(request: APIRequestContext, id: string): Promise<string[]> {
  const res = await request.get(`${HUBSIM}/log/${id}`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as LogLine[]).map(([, s]) => s);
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

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Screens' }).getByRole('button');

test('E-14: the ECHO hub program works through the Generic profile', async ({
  page,
  request,
}, info) => {
  test.setTimeout(45_000);
  const id = `echo-${info.project.name}-${Date.now().toString(36)}`;
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await installFakeBluetooth(page, { hubId: id, program: 'echo' });
  await page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes'));
  await page.goto('/');
  await page.getByRole('button', { name: /^Connect/ }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready', { timeout: 20_000 });

  // The hub said who it is; the app picked Generic from that alone.
  expect((await hubLog(request, id)).some((s) => s.startsWith('I proto=1 build=ECHO '))).toBe(true);
  await expect(tabs(page)).toHaveText(['Control', 'Sensors', 'Console']);
  await expect(page.getByTestId('generic-build')).toContainText('ECHO');
  await expect(page.getByTestId('generic-build')).toContainText('0.1.0');
  await expect(page.getByTestId('generic-caps')).toContainText('drive');
  await expect(page.getByTestId('cmd-lift-up')).toHaveCount(0); // ECHO has no lift

  // Live telemetry from the hub (the app's config replay turned it on).
  await expect(page.getByTestId('generic-raw')).toContainText('bat');
  await expect(page.getByTestId('generic-live')).toContainText(/m=MAN/);

  // A button reaches the hub, and ECHO echoes it back into the Console.
  await page.getByTestId('cmd-beep').click();
  await expect
    .poll(async () => (await hubLog(request, id)).includes('# echo B 440 100'))
    .toBe(true);

  // The stick drives the real program (caps has drive).
  const release = await holdStick(page, 0, -0.9);
  const moving = async () =>
    ((await (await request.get(`${HUBSIM}/state/${id}`)).json()) as { moving: boolean }).moving;
  await expect.poll(moving, { timeout: 5000 }).toBe(true);
  await release();
  await expect.poll(moving, { timeout: 5000 }).toBe(false);

  // E-STOP reaches the hub.
  await page.getByRole('button', { name: 'Emergency stop' }).click();
  await expect(page.getByTestId('estop-banner')).toBeVisible();
  await expect
    .poll(async () => (await hubLog(request, id)).some((s) => s.startsWith('E ESTOP src=app')))
    .toBe(true);

  await page.getByTestId('tab-console').click();
  await expect(page.getByTestId('console-log')).toContainText('# echo B 440 100');
  expect(errors).toEqual([]);
});
