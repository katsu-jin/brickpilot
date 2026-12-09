import { expect, test } from '@playwright/test';

// Not about the 3D view: Lanes keeps three.js (and its model parse) out of these runs.
test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes')),
);

// T5.3 (04-APP §5.5): the Console logs both directions, sends a typed line, refuses a bad one,
// copies the log and shows the link panel.
test('Console: Demo → Console tab → log, send, refuse, copy, link panel', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await page.getByTestId('tab-console').click();

  const log = page.getByTestId('console-log');
  await expect(log).toContainText('I proto=1');
  await expect(log).toContainText('E READY');
  await expect(page.getByTestId('console-live')).toContainText('T t=');

  const input = page.getByTestId('console-input');
  await input.fill('C hz 2');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect(log).toContainText('K hz=2');

  await input.fill('d 30 0');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Not sent: commands are uppercase: D, not d').first()).toBeVisible();
  await expect(input).toHaveValue('d 30 0');

  await page.getByTestId('filter-events').click();
  await expect(log).toContainText('E READY');
  await expect(log).not.toContainText('K hz=2');
  await page.getByTestId('filter-all').click();

  await page.getByTestId('copy-log').click();
  await expect(page.getByTestId('copy-log')).toContainText('Copied');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^\d\d:\d\d:\d\d\.\d{3} > \?$/m);

  const panel = page.getByTestId('link-panel');
  await expect(panel).toContainText('512 B');
  await expect(panel).toContainText('MULE 0.1.0');

  // Typing X is the E-STOP.
  await input.fill('X');
  await input.press('Enter');
  await expect(page.getByTestId('estop-banner')).toBeVisible();
});
