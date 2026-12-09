import { expect, test } from '@playwright/test';

// Not about the 3D view: Lanes keeps three.js (and its model parse) out of these runs.
test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes')),
);

// T5.2 (04-APP §5.2): the Sensors screen shows live values, the ports grid and the raw T line.
test('Sensors: Demo → Sensors tab → live distance, ports, raw keys', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await page.getByTestId('tab-sensors').click();
  await expect(page.getByTestId('tab-sensors')).toHaveAttribute('aria-current', 'page');

  await expect(page.getByTestId('s-distance')).toHaveText(/\d+|no echo/);
  await expect(page.getByTestId('s-battery')).toHaveText(/\d+/);
  const ports = page.getByTestId('ports');
  await expect(ports.locator('li').first()).toContainText('Large motor');
  await expect(ports.locator('li').first()).toContainText('left');
  await expect(ports.locator('li').nth(2)).toContainText('Medium motor'); // T6.2: Demo has a lift
  await expect(ports.locator('li').nth(2)).toContainText('lift');
  await expect(page.getByTestId('raw')).toContainText('bat');
  await expect(page.getByRole('img', { name: 'Distance, last 10 seconds' })).toBeVisible();

  // E-STOP stays reachable from this screen, and Drive comes back.
  await page.getByRole('button', { name: 'Emergency stop' }).click();
  await expect(page.getByTestId('estop-banner')).toBeVisible();
  await page.getByTestId('tab-drive').click();
  await expect(page.getByTestId('joystick')).toBeVisible();
});
