import { expect, test } from '@playwright/test';

test('app shell loads with the top bar and E-STOP', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page).toHaveTitle('Brickpilot');
  await expect(page.getByRole('button', { name: 'Emergency stop' })).toBeVisible();
  await expect(page.getByTestId('link-pill')).toContainText('Not connected');
  expect(errors).toEqual([]);
});
