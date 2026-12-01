import { defineConfig, devices } from '@playwright/test';

const remote = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 180_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  outputDir: 'test-results',
  use: {
    baseURL: remote ?? 'http://127.0.0.1:8787',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: remote
    ? undefined
    : {
        command: 'npm run build && npx wrangler dev --port 8787 --local',
        url: 'http://127.0.0.1:8787',
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
