import { defineConfig, devices } from '@playwright/test'

// Launched by `pnpm test:e2e` (scripts/e2e.ts), which first builds `dist-e2e/` and migrates the local D1.
// Fixed ports: 3101 for the app (e2e environment) and 3102 for the fake Cloudflare.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3101',
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node scripts/fake-cloudflare.ts',
      port: 3102,
      reuseExistingServer: false,
      timeout: 15_000,
    },
    {
      command: 'pnpm exec vite preview --outDir dist-e2e',
      env: { VUZON_E2E: '1' },
      url: 'http://127.0.0.1:3101/healthz',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
})
