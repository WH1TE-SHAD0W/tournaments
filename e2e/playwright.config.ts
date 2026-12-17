import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const repoRoot = resolve(__dirname, '..');
const baseURL = process.env.BASE_URL ?? 'http://127.0.0.1:4173';
import { requireDatabaseUrl } from '../apps/server/src/lib/database-url';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  outputDir: '../test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI
    ? [['github'], ['html', { outputFolder: '../playwright-report', open: 'never' }]]
    : [['list'], ['html', { outputFolder: '../playwright-report', open: 'never' }]],
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'phone-webkit',
      use: {
        ...devices['iPhone 13'],
        browserName: 'webkit',
        viewport: { width: 390, height: 844 },
      },
    },
    {
      name: 'tv-webkit',
      use: {
        browserName: 'webkit',
        viewport: { width: 1920, height: 1080 },
      },
    },
  ],
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: 'pnpm --dir apps/web run dev --host 127.0.0.1 --port 4173',
        cwd: repoRoot,
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        env: {
          // Only the server this config starts needs a database; a BASE_URL run does not.
          DATABASE_URL: requireDatabaseUrl(),
        },
      },
});
