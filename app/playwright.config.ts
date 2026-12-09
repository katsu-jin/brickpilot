import { defineConfig, devices, type Project } from '@playwright/test';

// Phone viewports from 08-TESTING §5. Chromium only (Web Bluetooth is Chromium-only anyway).
const PHONES: [string, NonNullable<Project['use']>][] = [
  ['pixel7-portrait', { ...devices['Pixel 7'] }],
  [
    'iphone14-portrait',
    { ...devices['iPhone 14'], browserName: 'chromium', defaultBrowserType: 'chromium' },
  ],
  ['landscape-844x390', { ...devices['Pixel 7'], viewport: { width: 844, height: 390 } }],
];

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: 'http://localhost:4173' },
  webServer: [
    {
      command: 'npx vite build && npx vite preview --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      // E-05: the real hub program behind the fake Web Bluetooth (08-TESTING §5).
      // Runs hub/dist/mule.py as built: `make e2e` rebuilds it first.
      command: '../.venv/bin/python ../tools/hubsim/server.py --port 8779',
      url: 'http://127.0.0.1:8779/health',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
  // Phone projects run every spec but the desktop Sim page's; the desktop project runs only that.
  // Frame-time benchmarks (@perf) run last, in their own projects, once everything else is done:
  // measured beside other workers they time the neighbours, not the app (T7.3).
  projects: [
    ...PHONES.map(([name, use]) => ({ name, use, testIgnore: /sim\.spec/, grepInvert: /@perf/ })),
    {
      name: 'desktop-1440',
      testMatch: /sim\.spec/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    ...PHONES.map(([name, use]) => ({
      name: `perf-${name}`,
      use,
      testIgnore: /sim\.spec/,
      grep: /@perf/,
      dependencies: [...PHONES.map(([n]) => n), 'desktop-1440'],
    })),
  ],
});
