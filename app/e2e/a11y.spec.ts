import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// E-10 (08-TESTING): accessibility budget (04-APP §10). axe-core's WCAG 2.1 A + AA rules on the
// first-run sheet and on every screen in Demo mode, at every viewport, and on the desktop Sim
// page. Any violation fails, listed by rule and target. With reduced motion asked for, nothing
// keeps animating.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function audit(page: Page, what: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const found = violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
  );
  expect(found, `${what}: axe violations`).toEqual([]);
}

async function startDemo(page: Page, view: '3d' | 'lanes' = 'lanes') {
  // Drive's default 3D view is audited once (drive); other screens skip the model parse.
  await page.addInitScript((v) => localStorage.setItem('studio.driveView', v), view);
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
}

test('E-10 first-run sheet', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Try Demo mode' })).toBeVisible();
  await audit(page, 'first-run sheet');
});

for (const tab of ['drive', 'sensors', 'map', 'auto', 'console', 'settings'] as const) {
  test(`E-10 ${tab}`, async ({ page }) => {
    await startDemo(page, tab === 'drive' ? '3d' : 'lanes');
    if (tab === 'settings') await page.getByTestId('settings-gear').click();
    else await page.getByTestId(`tab-${tab}`).click();
    if (tab === 'drive')
      await expect(page.getByTestId('mule-scene')).toHaveAttribute('data-load', /ready|failed/, {
        timeout: 60_000,
      });
    await audit(page, tab);
  });
}

/** Demo answers `?` twice (on connect, and again after `E READY`): wait for the second `I`, so a
 * late MULE reply cannot undo the ECHO a test announces. */
async function settled(page: Page) {
  await page.waitForFunction(() => {
    const s = (
      window as unknown as { __studio?: { store: { consoleLines: { value: { text: string }[] } } } }
    ).__studio;
    const t = s?.store.consoleLines.value.map((l) => l.text) ?? [];
    const ready = t.findIndex((l) => l.startsWith('E READY'));
    return ready >= 0 && t.slice(ready).some((l) => l.startsWith('I '));
  });
}

test('E-10 generic (Control, a build with no profile of its own)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes'));
  await page.goto('/?e2e');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await settled(page);
  await page.evaluate(() => {
    const s = (
      window as unknown as {
        __studio: { store: { apply(x: unknown): void }; parse(l: string): unknown };
      }
    ).__studio;
    s.store.apply(s.parse('I proto=1 build=ECHO ver=0.1.0 caps=drive,lift,claw,laser'));
  });
  await expect(page.getByRole('main', { name: 'Control' })).toBeVisible();
  await expect(page.getByTestId('generic-raw')).toBeVisible();
  await audit(page, 'generic');
});

test('E-10 reduced motion: no endless animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await startDemo(page);
  for (const tab of ['drive', 'sensors', 'map', 'auto', 'console'] as const) {
    await page.getByTestId(`tab-${tab}`).click();
    const endless = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations === Infinity)
        .map((a) => {
          const t = (a.effect as KeyframeEffect | null)?.target;
          return `${(a as CSSAnimation).animationName ?? 'anim'} on ${t?.className || t?.tagName}`;
        }),
    );
    expect(endless, `${tab}: animations that never stop`).toEqual([]);
  }
});
