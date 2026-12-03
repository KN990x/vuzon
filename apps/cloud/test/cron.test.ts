import { afterEach, describe, expect, it, vi } from 'vitest'

import { cronJob } from '../src/worker/lib/cron'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('cronJob', () => {
  it('logs the summary when the job works', async () => {
    const info = vi.spyOn(console, 'log').mockImplementation(() => {})
    await cronJob('cron.purge', async () => ({ sessions: 2 }))
    expect(info).toHaveBeenCalledWith(JSON.stringify({ level: 'info', event: 'cron.purge', sessions: 2 }))
  })

  it('never rejects: a failure is logged with the error class, never its message', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(
      cronJob('cron.purchases', async () => {
        throw new TypeError('Cloudflare said: something with ana@example.com')
      }),
    ).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledWith(JSON.stringify({ level: 'error', event: 'cron.purchases_failed', errorName: 'TypeError' }))
  })
})
