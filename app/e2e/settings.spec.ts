import { expect, test } from '@playwright/test';

// Not about the 3D view: Lanes keeps three.js (and its model parse) out of these runs.
test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes')),
);

// T5.4: Settings behind the gear; live settings send C lines and show the hub's K reply;
// everything persists across a reload; Reset restores the defaults.
test('Settings: live speed, persistence, reset, gear toggles back', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await page.getByTestId('tab-sensors').click();

  await page.getByTestId('settings-gear').click();
  await expect(page.getByTestId('settings')).toBeVisible();
  await expect(page.getByTestId('receipt-vmax')).toContainText('K vmax=60');

  await page.getByTestId('set-speed-turbo').click();
  await expect(page.getByTestId('receipt-vmax')).toContainText('C vmax 100');
  await expect(page.getByTestId('receipt-vmax')).toContainText('K vmax=100');
  await page.getByRole('button', { name: 'Raise telemetry rate' }).click();
  await expect(page.getByTestId('receipt-hz')).toContainText('K hz=11');
  await page.getByTestId('set-haptics').click();
  await expect(page.getByTestId('set-haptics')).toHaveAttribute('aria-checked', 'false');

  await page.reload();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('settings-gear').click();
  await expect(page.getByTestId('set-speed-turbo')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('set-hz')).toContainText('11');
  await expect(page.getByTestId('receipt-vmax')).toContainText('next connect');

  await page.getByTestId('set-reset').click();
  await expect(page.getByTestId('set-speed-turbo')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('set-reset').click();
  await expect(page.getByTestId('set-speed-normal')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('set-haptics')).toHaveAttribute('aria-checked', 'true');

  await page.getByTestId('settings-gear').click();
  await expect(page.getByTestId('settings')).toHaveCount(0);
  await expect(page.getByTestId('tab-drive')).toHaveAttribute('aria-current', 'page');
});
