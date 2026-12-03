import { apiRequest } from '@vuzon/panel'

// Domain purchases (`/api/registrar/*`). Amounts arrive as decimal text with their
// currency: they are shown as is (formatted), never computed.

export type Price = { currency: string; registration: string; renewal: string }
export type RegistrarAccount = { id: string; name: string | null }
export type DomainOffer = { name: string; available: boolean; reasonCode: string | null; price: Price | null }
export type PurchaseState = 'quoted' | 'pending' | 'succeeded' | 'failed' | 'unknown'
export type Purchase = {
  id: string
  domain: string
  accountId: string
  state: PurchaseState
  errorCode: string | null
  zoneId: string | null
  price: Price
}

/** Result of `/auth/upgrade` returned in `?upgrade=` (see auth/routes.ts). */
export const UPGRADE_RESULTS = ['granted', 'denied', 'scopes', 'cancelled', 'mismatch', 'failed'] as const
export type UpgradeResult = (typeof UPGRADE_RESULTS)[number]

export const BUY_PATH = '/buy'
export const UPGRADE_URL = `/auth/upgrade?scope=registrar&return_to=${encodeURIComponent(BUY_PATH)}`
export const REGISTRATION_AGREEMENT_URL = 'https://www.cloudflare.com/domain-registration-agreement/'

/** Links to the Cloudflare dashboard for what vuzon cannot fix (payment method, contact…). */
export const paymentInfoUrl = (accountId: string) => `https://dash.cloudflare.com/${encodeURIComponent(accountId)}/billing/payment-info`
export const registrationsUrl = (accountId: string) => `https://dash.cloudflare.com/${encodeURIComponent(accountId)}/domains/registrations`

type Result<T> = { result: T }

export async function registrarAccounts(): Promise<{ hasPermission: boolean; accounts: RegistrarAccount[] }> {
  return (await apiRequest<Result<{ hasPermission: boolean; accounts: RegistrarAccount[] }>>('/api/registrar/accounts')).result
}

export async function searchDomains(accountId: string, q: string): Promise<DomainOffer[]> {
  const query = new URLSearchParams({ accountId, q })
  return (await apiRequest<Result<DomainOffer[]>>(`/api/registrar/search?${query}`)).result
}

export async function quoteDomain(accountId: string, domain: string): Promise<Purchase> {
  const idempotencyKey = crypto.randomUUID()
  return (await apiRequest<Result<Purchase>>('/api/registrar/quotes', 'POST', { accountId, domain, idempotencyKey })).result
}

export async function registerDomain(purchaseId: string): Promise<Purchase> {
  return (await apiRequest<Result<Purchase>>(`/api/registrar/purchases/${encodeURIComponent(purchaseId)}/register`, 'POST', { acceptAgreement: true })).result
}

export async function purchaseStatus(purchaseId: string): Promise<Purchase> {
  return (await apiRequest<Result<Purchase>>(`/api/registrar/purchases/${encodeURIComponent(purchaseId)}`)).result
}

export async function recentPurchases(): Promise<Purchase[]> {
  return (await apiRequest<Result<Purchase[]>>('/api/registrar/purchases')).result
}

/** Did the SPA open on the purchase screen (returning from `/auth/upgrade`)? */
export function onBuyPath(): boolean {
  return window.location.pathname === BUY_PATH
}

/** Reads `?upgrade=` and removes it from the URL: the notice must not survive a reload. */
export function takeUpgradeResult(): UpgradeResult | null {
  const url = new URL(window.location.href)
  const value = url.searchParams.get('upgrade')
  if (value === null) return null
  url.searchParams.delete('upgrade')
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  return (UPGRADE_RESULTS as readonly string[]).includes(value) ? (value as UpgradeResult) : 'failed'
}

/** On leaving the purchase, the URL goes back to `/` (a reload must not reopen it). */
export function leaveBuyPath(): void {
  if (onBuyPath()) window.history.replaceState(window.history.state, '', '/')
}

/** Price with its currency, in the UI language. Without a valid `Intl`, the raw text. */
export function formatPrice(amount: string, currency: string, locale: string): string {
  const value = Number(amount)
  if (!Number.isFinite(value)) return `${amount} ${currency}`
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value)
  } catch {
    return `${amount} ${currency}`
  }
}
