import { expect, test } from '@playwright/test';

// E-07 (08-TESTING): installable PWA. The manifest has what Chrome's install check needs, every
// icon loads at its stated size, the service worker takes control, and the app shell (Demo mode
// included) starts with the network off.
test('E-07 manifest + icons are installable', async ({ page, request }) => {
  await page.goto('/');
  const href = (await page.locator('link[rel="manifest"]').getAttribute('href')) ?? '';
  expect(href).toBeTruthy();
  const manifestUrl = new URL(href, page.url());
  const res = await request.get(manifestUrl.toString());
  expect(res.ok()).toBe(true);
  const m = await res.json();
  expect(m).toMatchObject({
    name: 'Brickpilot',
    short_name: 'Remote',
    display: 'standalone',
    theme_color: '#e9ece3',
    background_color: '#e9ece3',
  });
  expect(m.start_url).toBeTruthy();

  const png = (m.icons as { src: string; sizes: string; type: string; purpose?: string }[]).filter(
    (i) => i.type === 'image/png',
  );
  // Chrome needs a 192 and a 512; Android needs a maskable one.
  expect(png.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(png.some((i) => i.purpose === 'maskable')).toBe(true);

  const touch = (await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')) ?? '';
  expect(touch).toBeTruthy();
  const icons = [
    ...png.map((i) => ({
      url: new URL(i.src, manifestUrl).toString(),
      size: Number(i.sizes.split('x')[0]),
    })),
    {
      url: new URL(touch, page.url()).toString(),
      size: 180,
    },
  ];
  for (const icon of icons) {
    const dims = await page.evaluate(
      (src) =>
        new Promise<[number, number]>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve([img.naturalWidth, img.naturalHeight]);
          img.onerror = () => reject(new Error('icon failed: ' + src));
          img.src = src;
        }),
      icon.url,
    );
    expect(dims, icon.url).toEqual([icon.size, icon.size]);
  }
});

test('E-07 service worker controls the page and the shell runs offline', async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  // clientsClaim(): the active worker takes over this page without a reload.
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // Chrome's own install check (what decides whether "Install app" is offered).
  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  expect(installabilityErrors).toEqual([]);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Emergency stop' })).toBeVisible();
  await page.getByRole('button', { name: 'Try Demo mode' }).click();
  await expect(page.getByTestId('link-pill')).toContainText('Ready');
  await context.setOffline(false);
  expect(errors).toEqual([]);
});
