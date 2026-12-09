import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// 08-TESTING §5 E-13: the telemetry log (04-APP §5.2 Log) in Demo mode.

test.beforeEach(({ page }) =>
  page.addInitScript(() => {
    localStorage.setItem('studio.driveView', 'lanes');
    // Force Share's download path (a headless share sheet would never close).
    Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
  }),
);

test('E-13: Record on Sensors, drive, Stop, Download CSV', async ({ page }) => {
  test.setTimeout(45_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await page.getByTestId('tab-sensors').click();

  await page.getByTestId('log-record').click();
  await expect(page.getByTestId('log-meta')).toContainText('Logging');
  await expect(page.locator('.status-log')).toHaveText('logging');
  await expect(page.getByTestId('log-meta')).toContainText(/[1-9]\d* rows?/);

  // The log keeps running on another screen: drive a little from Drive.
  await page.getByTestId('tab-drive').click();
  const stick = page.getByTestId('joystick');
  const box = await stick.boundingBox();
  if (!box) throw new Error('no joystick');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - box.height * 0.3, { steps: 4 });
  await page.waitForTimeout(600);
  await page.mouse.up();
  await page.getByTestId('tab-sensors').click();

  await page.getByTestId('log-stop').click();
  await expect(page.getByTestId('log-meta')).toContainText('Last log');
  await expect(page.locator('.status-log')).toHaveCount(0);

  const download = page.waitForEvent('download');
  await page.getByTestId('log-download').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^mule-telemetry-\d{4}-\d\d-\d\d-\d{4}\.csv$/);
  const lines = readFileSync(await file.path(), 'utf8').split('\r\n');
  expect(lines[0]).toBe('ms,t,m,a,st,v,w,x,y,h,d,c,r,p,q,lp,la,g,bat,f,events,sent');
  expect(lines.length).toBeGreaterThan(5);
  expect(lines.some((l) => /,D \d+ -?\d+/.test(l))).toBe(true); // the stick's sends are in it

  // Record again replaces the last log.
  await page.getByTestId('log-record').click();
  await expect(page.getByTestId('log-meta')).toContainText('Logging');
});
