/// <reference types="node" />
// Separate config for the specs that need Cloudflare Turnstile ENABLED. The main
// e2e server runs with an empty site key (the widget renders nothing), so these
// specs run against a second dev server on 5198 started with Cloudflare's public
// always-pass TEST site key. Process env VITE_ vars override .env.test.
//   npx playwright test -c playwright.turnstile.config.ts --workers=2 --trace off --reporter=line
import { userInfo } from 'node:os';
import { defineConfig, devices } from '@playwright/test';

const PORT = 5198;
const TEST_SITE_KEY = '1x00000000000000000000AA'; // public Cloudflare always-pass key

export default defineConfig({
  testDir: './tests',
  testMatch: /rsvp-turnstile\.spec\.ts/,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 1 : 2,
  reporter: [['html', { open: 'never', outputFolder: 'playwright-reports/turnstile' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        // Each Edge launch counts as a failed logon for the Codex sandbox account and
        // locks it after 10 (error 1909), so use bundled Chromium there. USERNAME still says User in the sandbox.
        channel:
          process.env.CI || userInfo().username.startsWith('CodexSandbox')
            ? undefined
            : 'msedge',
        viewport: { width: 1280, height: 720 },
      },
    },
    { name: 'tablet', use: { viewport: { width: 768, height: 1024 } } },
    { name: 'mobile', use: { ...devices['Pixel 5'], viewport: { width: 375, height: 812 } } },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort --mode test`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    env: {
      VITE_API_BASE: `http://localhost:${PORT}/__mock_api__`,
      VITE_API_KEY: 'test',
      VITE_API_AUTHOR: 'test',
      VITE_TURNSTILE_SITE_KEY: TEST_SITE_KEY,
      VITE_TURNSTILE_SITE_KEY_RSVP: TEST_SITE_KEY,
    },
  },
});
