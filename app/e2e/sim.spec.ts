import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// E-10 on the desktop Sim page (T7.3): axe WCAG 2.1 A + AA, no violations.
test('E-10 Sim page: no axe violations', async ({ page }) => {
  await page.goto('/sim.html');
  await expect(page.getByRole('heading', { name: 'Ready' })).toBeVisible();
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const found = violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
  );
  expect(found).toEqual([]);
});

// T6.5: the desktop Sim page runs Scan hands-free on the crate field and judges it.
test('Sim page: Scan on the crate field passes, and the check is drawn', async ({ page }) => {
  await page.goto('/sim.html');
  await expect(page.getByRole('heading', { name: 'Ready' })).toBeVisible();
  await page.getByLabel('Arena', { exact: true }).selectOption('crates');
  await page.getByLabel('Behaviour', { exact: true }).selectOption('scan');
  await page.getByRole('radio', { name: 'Max' }).click();
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pass' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/^Scan: nearest \d+ mm at/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run again' })).toBeVisible();
  // The sheet is drawn: some pixels are ink, not just paper.
  const inked = await page.locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext('2d');
    if (!ctx) return 0;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 16) if ((d[i] ?? 255) < 80 && (d[i + 3] ?? 0) > 200) n++;
    return n;
  });
  expect(inked).toBeGreaterThan(200);
});
