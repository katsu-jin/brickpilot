import { expect, test, type Page } from '@playwright/test';

// 08-TESTING §5 E-12: macros (04-APP §5.4) in Demo mode.

test.beforeEach(({ page }) =>
  page.addInitScript(() => {
    localStorage.setItem('studio.driveView', 'lanes');
    // Force Share's download path (a headless share sheet would never close).
    Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
  }),
);

const macro = (name: string, steps: [number, string][], precise: string[] = []) =>
  JSON.stringify({ kind: 'studio-macro', v: 1, name, steps, precise });

async function openAuto(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await page.getByTestId('tab-auto').click();
  await expect(page.getByTestId('macro-record')).toBeEnabled();
}

async function importJson(page: Page, json: string) {
  await page.getByTestId('macro-import-open').click();
  await page.getByTestId('macro-paste').fill(json);
  await page.getByTestId('macro-import-add').click();
}

const row = (page: Page, name: string) => page.getByTestId('macro-row').filter({ hasText: name });

test('E-12: record the stick and the claw, save, play it back', async ({ page }) => {
  test.setTimeout(45_000);
  await openAuto(page);
  await expect(page.getByTestId('macros-empty')).toBeVisible();
  await page.getByTestId('macro-record').click();
  // Record goes to Drive; the banner counts the steps.
  const stick = page.getByTestId('joystick');
  await expect(stick).toBeVisible();
  await expect(page.getByTestId('macro-banner')).toContainText('Recording');
  const box = await stick.boundingBox();
  if (!box) throw new Error('no joystick');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3, { steps: 4 });
  await page.waitForTimeout(800);
  await page.mouse.up();
  await page.getByTestId('claw-btn').click();
  await expect(page.getByTestId('macro-banner')).toContainText(/[3-9]\d* steps|\d{2,} steps/);
  await page.getByTestId('macro-save').click();
  await expect(page.getByTestId('macro-banner')).toHaveCount(0);
  await expect(page.getByTestId('toast').last()).toContainText('Saved Macro 1');

  await page.getByTestId('tab-auto').click();
  const r = row(page, 'Macro 1');
  await expect(r).toContainText(/0:0\d · \d+ steps · \d+ precise moves?/);
  await r.getByTestId('macro-play').click();
  await expect(page.getByTestId('macro-banner')).toContainText('Macro 1');
  await expect(page.getByTestId('auto-fetch-start')).toBeDisabled(); // one run at a time
  await expect(page.getByTestId('toast').last()).toContainText(/Macro 1: done in 0:0\d/, {
    timeout: 10_000,
  });
  await expect(page.getByTestId('macro-banner')).toHaveCount(0);
  // The Console shows what was played: the drive and the grab.
  await page.getByTestId('tab-console').click();
  await expect(page.getByTestId('console-log')).toContainText('G C');
});

test('E-STOP mid-play stops the macro and nothing resumes', async ({ page }) => {
  await openAuto(page);
  await importJson(
    page,
    macro('Long push', [
      [0, 'D 30 0'],
      [8000, 'D 0 0'],
    ]),
  );
  await expect(page.getByTestId('toast').last()).toContainText('Imported Long push');
  await row(page, 'Long push').getByTestId('macro-play').click();
  await expect(page.getByTestId('macro-banner')).toContainText('Long push');
  await page.getByRole('button', { name: 'Emergency stop' }).click();
  await expect(page.getByTestId('estop-banner')).toBeVisible();
  await expect(page.getByTestId('macro-banner')).toHaveCount(0);
  await expect(page.getByTestId('toasts')).toContainText('Long push stopped: E-STOP');
  await page.waitForTimeout(500);
  await expect(page.getByTestId('estop-banner')).toBeVisible(); // the macro sent nothing more
});

test('precise playback runs MOVE and TURN to the end, step by step', async ({ page }) => {
  test.setTimeout(45_000);
  await openAuto(page);
  await importJson(page, macro('Back and turn', [[0, 'S']], ['A MOVE -150', 'A TURN 90']));
  await row(page, 'Back and turn').getByTestId('macro-precise').click();
  await expect(page.getByTestId('macro-banner')).toContainText(/step [12] of 2/);
  await expect(page.getByTestId('run-banner')).toHaveCount(0); // the macro's banner speaks for it
  await expect(page.getByTestId('toast').last()).toContainText(/Back and turn: done in/, {
    timeout: 30_000,
  });
  await expect(page.getByTestId('toasts')).not.toContainText('Move:');
});

test('share downloads the JSON; import adds it back; a bad paste says why', async ({ page }) => {
  await openAuto(page);
  await importJson(
    page,
    macro(
      'Crate run',
      [
        [0, 'G O'],
        [500, 'L 35'],
      ],
      ['G O', 'L 35'],
    ),
  );
  const download = page.waitForEvent('download');
  await row(page, 'Crate run').getByTestId('macro-share').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('crate-run.macro.json');
  const path = await file.path();
  const text = (await import('node:fs')).readFileSync(path, 'utf8');
  expect(JSON.parse(text)).toMatchObject({ kind: 'studio-macro', name: 'Crate run' });

  await page.getByTestId('macro-import-open').click();
  await page.getByTestId('macro-paste').fill('{nope');
  await page.getByTestId('macro-import-add').click();
  await expect(page.getByTestId('macro-import-why')).toHaveText('Not added: not JSON.');
  await page.getByTestId('macro-paste').fill(macro('Bad', [[0, 'X']]));
  await page.getByTestId('macro-import-add').click();
  await expect(page.getByTestId('macro-import-why')).toContainText('"X" is not allowed');
  await page.getByTestId('macro-import-file').setInputFiles(path);
  await expect(page.getByTestId('macro-row')).toHaveCount(2);
});

test('rename, delete and Undo', async ({ page }) => {
  await openAuto(page);
  await importJson(page, macro('Wiggle', [[0, 'S']]));
  const r = row(page, 'Wiggle');
  await r.getByTestId('macro-rename').click();
  await page.getByTestId('macro-rename-input').fill('Shelf pick');
  await page.getByTestId('macro-rename-save').click();
  await expect(row(page, 'Shelf pick')).toBeVisible();
  await row(page, 'Shelf pick').getByTestId('macro-delete').click();
  await expect(page.getByTestId('macros-empty')).toBeVisible();
  await page.getByTestId('toast-action').click();
  await expect(row(page, 'Shelf pick')).toBeVisible();
  // Saved across a reload.
  await page.reload();
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await page.getByTestId('tab-auto').click();
  await expect(row(page, 'Shelf pick')).toBeVisible();
});
