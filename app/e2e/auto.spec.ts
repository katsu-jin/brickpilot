import { expect, test, type Page } from '@playwright/test';

// Not about the 3D view: Lanes keeps three.js (and its model parse) out of these runs.
test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes')),
);

// 08-TESTING §5 E-02 and the Auto screen (04-APP §5.4), in Demo mode.

async function openAuto(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await page.getByTestId('tab-auto').click();
  await expect(page.getByTestId('auto-fetch-start')).toBeEnabled();
}

test('E-02: Demo → Auto → Fetch → AUTO_DONE toast', async ({ page }) => {
  test.setTimeout(60_000);
  await openAuto(page);
  await page.getByTestId('auto-fetch-start').click();
  await expect(page.getByTestId('run-banner')).toContainText('Fetch');
  await expect(page.getByTestId('auto-scan-start')).toBeDisabled(); // one run at a time
  await expect(page.getByTestId('toast').last()).toContainText(/Fetch: done in \d:\d\d/, {
    timeout: 45_000,
  });
  await expect(page.getByTestId('run-banner')).toHaveCount(0);
  await expect(page.getByTestId('auto-fetch-result')).toContainText(/done in \d:\d\d/);
});

test('the run banner shows on every screen; Abort ends the run', async ({ page }) => {
  await openAuto(page);
  await page.getByTestId('auto-scan-start').click();
  await expect(page.getByTestId('run-banner')).toContainText('Scan 360');
  await page.getByTestId('tab-sensors').click();
  await expect(page.getByTestId('run-banner')).toBeVisible();
  await page.getByTestId('run-abort').click();
  await expect(page.getByTestId('run-banner')).toHaveCount(0);
  await expect(page.getByTestId('toast').last()).toHaveText(/Scan 360: aborted/);
  await page.getByTestId('tab-auto').click();
  await expect(page.getByTestId('auto-scan-result')).toContainText('aborted');
});

test('Scan 360 reports the nearest thing', async ({ page }) => {
  test.setTimeout(45_000);
  await openAuto(page);
  await page.getByTestId('auto-scan-start').click();
  await expect(page.getByTestId('auto-scan-result')).toContainText(
    /nearest \d+ mm at -?\d+°|nothing in range/,
    { timeout: 30_000 },
  );
});

test('touching the stick takes over and the toast says so', async ({ page }) => {
  await openAuto(page);
  await page.getByTestId('auto-scan-start').click();
  await expect(page.getByTestId('run-banner')).toBeVisible();
  await page.getByTestId('tab-drive').click();
  const box = await page.getByTestId('joystick').boundingBox();
  if (!box) throw new Error('no joystick');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.2, { steps: 4 });
  await expect(page.getByTestId('toast').last()).toHaveText(/Scan 360 aborted: you took the stick/);
  await page.mouse.up();
  await expect(page.getByTestId('run-banner')).toHaveCount(0);
});

test('Follow Line settings unfold; Calibrate edge sets the target', async ({ page }) => {
  await openAuto(page);
  await page.getByTestId('auto-line-fold').click();
  await expect(page.getByTestId('auto-line-fold')).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('auto-ledge-R').click();
  await expect(page.getByTestId('auto-line-fold')).toContainText('right edge');
  await page.getByTestId('auto-cal-black').click();
  await expect(page.getByTestId('auto-cal-note')).toContainText('on white');
  await page.getByTestId('auto-cal-white').click();
  await expect(page.getByTestId('auto-cal-note')).toContainText(/Target set to \d+ %/);
  const note = (await page.getByTestId('auto-cal-note').textContent()) ?? '';
  const target = /(\d+) %/.exec(note)?.[1];
  await expect(page.getByTestId('auto-ltgt')).toContainText(String(target));
  // Start sends the edge shown.
  await page.getByTestId('auto-line-start').click();
  await page.getByTestId('tab-console').click();
  await expect(page.getByText('A LINE R')).toBeVisible();
});
