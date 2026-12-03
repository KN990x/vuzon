import { logEvent } from './log'

/**
 * One cron job: its summary on success, `<event>_failed` with the error class on failure (never its
 * message, which may carry Cloudflare text). Never rejects, so one job failing does not hide the
 * others or leave an unhandled rejection.
 */
// @change The three jobs had no `.catch`: a failure left an unhandled rejection and no log line.
export async function cronJob(event: string, run: () => Promise<Record<string, unknown>>): Promise<void> {
  try {
    logEvent('info', event, await run())
  } catch (error) {
    logEvent('error', `${event}_failed`, { errorName: error instanceof Error ? error.name : typeof error })
  }
}
