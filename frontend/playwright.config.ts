import { defineConfig, devices } from '@playwright/test'

/** Startet ein echtes Backend mit Beispielhaushalt und die gebaute Oberfläche. Voraussetzung: PostgreSQL, siehe INVENTRA_TEST_DATABASE_URL. */
const { defaultBrowserType: _a, ...iphone } = devices['iPhone 15']
const { defaultBrowserType: _b, ...ipad } = devices['iPad Pro 11']
const server = 'cd ../backend && uv run python -m tests.e2e.server'
const env = { ...process.env, UV_SYSTEM_CERTS: '1' } as Record<string, string>

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: 0.02, animations: 'disabled' } },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  snapshotPathTemplate: 'tests/e2e/screens/{projectName}/{arg}{ext}',
  use: { actionTimeout: 10_000,
    baseURL: 'http://localhost:4173', locale: 'de-DE', timezoneId: 'Europe/Berlin', trace: 'retain-on-failure', screenshot: 'only-on-failure', serviceWorkers: 'block',
    launchOptions: { ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    { name: 'iphone', use: { ...iphone, storageState: 'test-results/.auth.json' }, dependencies: ['setup'], testIgnore: /(einrichtung|offline|karg)\.spec/ },
    { name: 'ipad', use: { ...ipad, storageState: 'test-results/.auth.json' }, dependencies: ['setup'], testMatch: /ansichten\.spec/ },
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 }, storageState: 'test-results/.auth.json' }, dependencies: ['setup'], testIgnore: /(einrichtung|offline|karg)\.spec/ },
    { name: 'offline', use: { ...iphone, storageState: 'test-results/.auth.json', serviceWorkers: 'allow' }, dependencies: ['setup'], testMatch: /offline\.spec/ },
    { name: 'einrichtung', use: { ...iphone, baseURL: 'http://localhost:4174' }, testMatch: /einrichtung\.spec/ },
    { name: 'karg', use: { ...iphone, baseURL: 'http://localhost:4174' }, dependencies: ['einrichtung'], testMatch: /karg\.spec/ },
  ],
  webServer: [
    { command: `${server} 8010`, url: 'http://127.0.0.1:8010/api/v1/setup', timeout: 120_000, reuseExistingServer: true, env },
    { command: `${server} 8011 leer`, url: 'http://127.0.0.1:8011/api/v1/setup', timeout: 60_000, reuseExistingServer: false, env: { ...env, E2E_WEB_URL: 'http://localhost:4174' } },
    { command: 'npx vite preview --bypass-lock --host localhost --port 4173', url: 'http://localhost:4173', reuseExistingServer: true, env: { ...env, INVENTRA_API: 'http://127.0.0.1:8010' } },
    { command: 'npx vite preview --bypass-lock --host localhost --port 4174', url: 'http://localhost:4174', reuseExistingServer: true, env: { ...env, INVENTRA_API: 'http://127.0.0.1:8011' } },
  ],
})
