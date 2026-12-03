import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

import { createConnection, createUser } from './helpers'

describe('0001_init.sql', () => {
  it('creates every table', async () => {
    const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'd1_%' ORDER BY name").all<{ name: string }>()
    expect(results.map((row) => row.name)).toEqual(['audit_log', 'cf_connections', 'daily_metrics', 'domain_purchases', 'oauth_states', 'quota_usage', 'sessions', 'user_zones', 'users'])
  })

  it('has no email column', async () => {
    const tables = ['users', 'cf_connections', 'user_zones', 'sessions', 'oauth_states', 'audit_log', 'daily_metrics', 'domain_purchases', 'quota_usage']
    for (const table of tables) {
      const { results } = await env.DB.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()
      expect(results.map((column) => column.name).filter((name) => /mail/i.test(name))).toEqual([])
    }
  })

  it('cascades deletion of the rows of the user', async () => {
    const userId = await createUser()
    await createConnection({ userId, accessToken: 'a', refreshToken: 'r', accessExpiresAt: Date.now() + 3_600_000 })
    await env.DB.prepare("INSERT INTO user_zones (user_id, zone_id, account_id, zone_name, added_at) VALUES (?1, 'z', 'a', 'example.com', 0)").bind(userId).run()
    await env.DB.prepare("INSERT INTO audit_log (user_id, action, outcome, created_at) VALUES (?1, 'login', 'ok', 0)").bind(userId).run()
    await env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(userId).run()
    for (const table of ['cf_connections', 'user_zones', 'audit_log']) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?1`).bind(userId).first<{ n: number }>()
      expect(row?.n, table).toBe(0)
    }
  })

  it('rejects unknown statuses', async () => {
    const userId = await createUser()
    await expect(createConnection({ userId, status: 'bogus' as 'active' })).rejects.toThrow(/CHECK/)
  })
})
