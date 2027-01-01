import { defineConfig } from '@playwright/test';

const CHROMIUM_EXE =
  'C:\\Users\\<user>\\AppData\\Local\\ms-playwright\\chromium-1260\\chrome-win64\\chrome.exe';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  timeout: 120000,
  expect: { timeout: 15000 },
  workers: 1,
  fullyParallel: false,
  globalSetup: './globalSetup.ts',
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:19066',
    headless: true,
    viewport: { width: 390, height: 844 },
    launchOptions: { executablePath: CHROMIUM_EXE },
    screenshot: 'off',
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: 'node serveWeb.mjs',
    cwd: __dirname,
    url: 'http://127.0.0.1:19066',
    reuseExistingServer: false,
    timeout: 300000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
