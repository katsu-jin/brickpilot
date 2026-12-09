import { expect, test, type Page } from '@playwright/test';

// These specs drive the lanes view (odometry, Guard, Top speed, Pad); Demo opens in 3D otherwise.
test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes')),
);

// 08-TESTING §5: E-01, E-03, E-04 (Demo mode needs no robot).

async function startDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await expect(page.getByTestId('distance')).toHaveText(/\d+ mm|no echo/);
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
  return async () => page.mouse.up();
}

test('E-01: Demo → drag the joystick → odometry and distance update', async ({ page }) => {
  await startDemo(page);
  const odo0 = await page.getByTestId('odometry').textContent();
  const dist0 = await page.getByTestId('distance').textContent();
  const release = await holdStick(page, 0, -0.9, 1500);
  await expect(page.getByTestId('odometry')).not.toHaveText(odo0 ?? '');
  await expect(page.getByTestId('distance')).not.toHaveText(dist0 ?? '');
  await expect(page.getByTestId('speed')).not.toHaveText(/^0/);
  await release();
  await expect(page.getByTestId('speed')).toHaveText(/^0/, { timeout: 3000 });
});

test('E-03: Demo → E-STOP → banner, speed 0', async ({ page }) => {
  await startDemo(page);
  // Stop while the stick is still held (desktop shortcut: Space), then let go.
  const release = await holdStick(page, 0, -0.9, 800);
  await page.keyboard.press('Space');
  await release();
  await expect(page.getByTestId('estop-banner')).toBeVisible();
  await expect(page.getByTestId('speed')).toHaveText(/^0/, { timeout: 3000 });
  await page.waitForTimeout(500);
  await expect(page.getByTestId('estop-banner')).toBeVisible(); // letting go did not resume

  // The button works too, and a fresh drag drives again.
  await page.getByRole('button', { name: 'Emergency stop' }).click();
  await expect(page.getByTestId('estop-banner')).toBeVisible();
  const again = await holdStick(page, 0, -0.9, 800);
  await expect(page.getByTestId('estop-banner')).toBeHidden();
  await again();
});

test('E-04: no navigator.bluetooth → platform guide visible', async ({ page }) => {
  await page.addInitScript(() => {
    delete (Navigator.prototype as { bluetooth?: unknown }).bluetooth;
    Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true });
  });
  await page.goto('/');
  const guide = page.getByTestId('platform-guide');
  await expect(guide).toBeVisible();
  await expect(guide.getByRole('heading')).toHaveText(/Chrome|Bluefy|Bluetooth browser|hosted/);
  await expect(guide.getByRole('button', { name: 'Try Demo mode' })).toBeVisible();
});

// T5.1 (04-APP §5.1): the lift column, the claw, the guard toggle. Demo simulates both actuators.
async function consoleText(page: Page) {
  await page.locator('.tab', { hasText: 'Console' }).first().click();
  const text = (await page.getByTestId('console').textContent()) ?? '';
  await page.locator('.tab', { hasText: 'Drive' }).first().click();
  return text;
}

async function holdButton(page: Page, testid: string) {
  const box = await page.getByTestId(testid).boundingBox();
  if (!box) throw new Error(`no ${testid}`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}

test('T5.1: lift presets and jog send L and J; the lift follows', async ({ page }) => {
  await startDemo(page);
  const rail = page.getByTestId('lift-rail');
  await page.getByTestId('lift-high').click();
  await expect(rail).toHaveAttribute('aria-valuenow', '100', { timeout: 10_000 });
  await holdButton(page, 'jog-down');
  await page.waitForTimeout(400);
  await page.mouse.up();
  const sent = await consoleText(page);
  for (const l of ['L 100', 'J -50', 'J 0']) expect(sent).toContain(l);
  await expect(rail).not.toHaveAttribute('aria-valuenow', '100');
});

test('T5.1: E-STOP during a jog: the release sends nothing', async ({ page }) => {
  await startDemo(page);
  await holdButton(page, 'jog-up');
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('estop-banner')).toBeVisible();
  await page.mouse.up();
  await page.waitForTimeout(300);
  const sent = await consoleText(page);
  expect(sent).toContain('J 50');
  expect(sent).not.toContain('J 0');
});

test('T5.1: the claw grabs, says empty, opens; a long press frees it', async ({ page }) => {
  await startDemo(page);
  const claw = page.getByTestId('claw-btn');
  await expect(claw).toContainText('Grab');
  await claw.click();
  await expect(page.getByTestId('claw-word')).toHaveText('empty', { timeout: 5000 });
  await expect(claw).toContainText('Open');
  await claw.click();
  await expect(page.getByTestId('claw-word')).toHaveText('open', { timeout: 5000 });
  await holdButton(page, 'claw-btn');
  await page.waitForTimeout(800);
  await page.mouse.up();
  await expect(page.getByTestId('claw-word')).toHaveText('free', { timeout: 3000 });
  const sent = await consoleText(page);
  for (const l of ['G C', 'G O', 'G F']) expect(sent).toContain(l);
});

test('T5.1: the Guard toggle turns the guard off and back on', async ({ page }) => {
  await startDemo(page);
  const guard = page.getByTestId('guard-toggle');
  await expect(guard).toHaveAttribute('aria-pressed', 'true');
  await guard.click();
  await expect(guard).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.lane-hero .lane-note')).toHaveText('guard off');
  await guard.click();
  await expect(guard).toHaveAttribute('aria-pressed', 'true');
  const sent = await consoleText(page);
  for (const l of ['C guard 0', 'C guard 1']) expect(sent).toContain(l);
});

test('T5.1: on a short screen the moved Carry word keeps a notch at its true height; S/T centred', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await startDemo(page);
  const got = await page.evaluate(() => {
    const r = (s: string) => document.querySelector(s)?.getBoundingClientRect();
    const tr = r('.rail-track');
    const word = r('[data-testid=lift-carry]');
    const lead = document.querySelector('[data-testid=lift-carry-notch]');
    const stick = r('.stick');
    const ro = r('.stick-readout');
    if (!tr || !word || !lead || !stick || !ro) return null;
    const lb = lead.getBoundingClientRect();
    const notch = lead.classList.contains('from-above') ? lb.bottom : lb.top;
    return {
      truth: tr.bottom - 0.35 * tr.height,
      notch,
      word: word.top + word.height / 2,
      off: (ro.left + ro.right) / 2 - (stick.left + stick.right) / 2,
    };
  });
  expect(got).not.toBeNull();
  if (!got) return;
  expect(Math.abs(got.word - got.truth)).toBeGreaterThan(2); // the word was pushed off
  expect(Math.abs(got.notch - got.truth)).toBeLessThan(1.5);
  expect(Math.abs(got.off)).toBeLessThan(1.5);
});
