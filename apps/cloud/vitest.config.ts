import path from 'node:path'

import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

// Self-contained config on purpose (no `wrangler`): with `wrangler`, the integration loads
// `.dev.vars`, and the tests would use the real secrets of whoever runs them. The bindings the
// tests need are declared here with synthetic values.
const TEST_KEY_1 = btoa('1'.repeat(32))
const TEST_KEY_2 = btoa('2'.repeat(32))

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      main: './src/worker/index.ts',
      miniflare: {
        compatibilityDate: '2026-11-01',
        d1Databases: ['DB'],
        durableObjects: { CONNECTION_BROKER: { className: 'ConnectionBroker', useSQLite: true } },
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, 'migrations')),
          TOKEN_ENC_KEYS: JSON.stringify({ '1': TEST_KEY_1, '2': TEST_KEY_2 }),
          OAUTH_CLIENT_ID: 'test-client',
          OAUTH_CLIENT_SECRET: 'test-secret',
          CF_API_BASE: 'https://api.cloudflare.test/client/v4',
          CF_OAUTH_BASE: 'https://dash.cloudflare.test',
          // The host gate (src/worker/hosts.ts): test/oauth-flow.ts talks to https://app.test.
          APP_HOSTS: 'app.test',
          SITE_HOSTS: 'site.test',
        },
      },
    })),
  ],
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/apply-migrations.ts'],
  },
})
