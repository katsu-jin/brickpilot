import { expect, test } from '@playwright/test';

// E-06 (08-TESTING): every screen at every viewport: no console errors, no horizontal overflow,
// a screenshot in app/e2e/__screenshots__.
for (const tab of ['drive', 'sensors', 'map', 'auto', 'console', 'settings'] as const) {
  test(`E-06 ${tab}: no errors, no horizontal overflow`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto('/');
    await page.getByRole('button', { name: 'Try Demo mode' }).click();
    await expect(page.getByTestId('link-pill')).toContainText('Ready');
    if (tab === 'settings') await page.getByTestId('settings-gear').click();
    else await page.getByTestId(`tab-${tab}`).click();
    await page.waitForTimeout(500);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    await page.screenshot({ path: `e2e/__screenshots__/${tab}-${info.project.name}.png` });
    expect(errors).toEqual([]);
  });
}
