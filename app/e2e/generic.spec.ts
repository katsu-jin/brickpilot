import { expect, test, type Page } from '@playwright/test';

// E-11 (08-TESTING), T8.1 (04-APP §12): a build with no profile of its own gets the Generic
// profile: Control (stick if it drives, buttons from caps, raw telemetry), Sensors and Console.
// Demo's simulator is a MULE, so the test announces another build through the `?e2e` handle.
test.beforeEach(({ page }) =>
  page.addInitScript(() => localStorage.setItem('studio.driveView', 'lanes')),
);

const ECHO = 'I proto=1 build=ECHO ver=0.1.0 fw=v4.1.1 name=ECHO ports=A:0 roles=- caps=';

async function startDemo(page: Page) {
  await page.goto('/?e2e');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await settled(page);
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

async function announce(page: Page, line: string) {
  await page.evaluate((l) => {
    const s = (
      window as unknown as {
        __studio: { store: { apply(x: unknown): void }; parse(l: string): unknown };
      }
    ).__studio;
    s.store.apply(s.parse(l));
  }, line);
}

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Screens' }).getByRole('button');

test('E-11 unknown build → Generic: tabs, buttons from caps, raw telemetry, back to MULE', async ({
  page,
}) => {
  await startDemo(page);
  await page.getByTestId('tab-map').click();
  await announce(page, ECHO + 'claw,laser');

  // Map and Auto go; the open Map hands over to Control.
  await expect(tabs(page)).toHaveText(['Control', 'Sensors', 'Console']);
  await expect(page.getByRole('main', { name: 'Control' })).toBeVisible();
  await expect(page.getByTestId('generic-build')).toContainText('ECHO');
  await expect(page.getByTestId('generic-build')).toContainText('0.1.0');

  // No drive cap: no stick, said in words. Claw and Hub buttons; laser listed without controls.
  await expect(page.getByTestId('joystick')).toHaveCount(0);
  await expect(page.getByText('No drive on this build')).toBeVisible();
  await expect(page.getByTestId('cmd-claw-open')).toContainText('G O');
  await expect(page.getByTestId('cmd-lift-up')).toHaveCount(0);
  await expect(page.getByTestId('generic-caps')).toContainText('laser (no controls)');

  // Every telemetry key, live (Demo sends T lines).
  await expect(page.getByTestId('generic-raw')).toContainText('bat');

  // A button sends its line: the Console shows it going out.
  await page.getByTestId('cmd-beep').click();
  await page.getByTestId('cmd-claw-open').click();
  await page.getByTestId('tab-console').click();
  await expect(page.getByTestId('console-log')).toContainText('B 440 100');
  await expect(page.getByTestId('console-log')).toContainText('G O');

  // A build that drives gets the stick.
  await announce(page, ECHO + 'drive');
  await page.getByTestId('tab-drive').click();
  await expect(page.getByTestId('joystick')).toBeVisible();
  await expect(page.getByTestId('cmd-stop')).toBeVisible();
  await expect(page.getByTestId('view-3d')).toHaveCount(0); // Generic has no 3D view
  await expect(page.getByTestId('generic-live')).toContainText('bat='); // raw keys over the stick

  // MULE again: every screen back, Drive is MULE's.
  await announce(page, 'I proto=1 build=MULE ver=0.1.0 fw=v4.1.1 name=MULE caps=drive,lift,claw');
  await expect(tabs(page)).toHaveText(['Drive', 'Sensors', 'Map', 'Auto', 'Console']);
  await expect(page.getByRole('main', { name: 'Drive' })).toBeVisible();
});

test('E-11 Generic buttons are disabled until the link is ready', async ({ page }) => {
  await startDemo(page);
  await announce(page, ECHO + 'lift');
  await expect(page.getByTestId('cmd-lift-up')).toBeEnabled();
  await page.evaluate(() =>
    (
      window as unknown as { __studio: { ctl: { disconnect(): Promise<void> } } }
    ).__studio.ctl.disconnect(),
  );
  await expect(page.getByTestId('cmd-lift-up')).toBeDisabled();
  await expect(tabs(page)).toHaveText(['Control', 'Sensors', 'Console']); // sticky through a drop
});
