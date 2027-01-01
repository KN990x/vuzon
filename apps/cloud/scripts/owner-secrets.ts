// The guard `scripts/deploy.ts` applies while the "View owner details" switch is on.

/** The `required` names missing from `wrangler secret list` (names only), or null if it makes no sense. */
export function missingSecrets(listJson: string, required: readonly string[]): string[] | null {
  let list: unknown
  try {
    list = JSON.parse(listJson)
  } catch {
    return null
  }
  if (!Array.isArray(list)) return null
  const set = new Set(list.map((secret: { name?: unknown } | null) => secret?.name))
  return required.filter((name) => !set.has(name))
}
