import { apiRequest } from '@vuzon/panel'
import type { Destination } from '@vuzon/panel'

// The hosted service's own calls (zones and onboarding). The panel contract is handled by
// `createHttpPanelApi({ base: zoneBase(id) })` from @vuzon/panel. Same errors as the panel:
// `UnauthorizedError` on a 401 (with its `code`) and `ApiError` for everything else.

export type ManagedZone = { id: string; accountId: string; name: string; status: 'active' | 'lost_access' }
export type CloudflareZone = { id: string; name: string; status: string; added: boolean }
export type ForeignMx = { name: string; content: string; priority?: number }
export type RoutingState = { enabled: boolean; status: string; name: string | null; foreignMx: ForeignMx[]; canEnable: boolean; hasPermission: boolean }

export const zoneBase = (zoneId: string) => `/api/zones/${encodeURIComponent(zoneId)}`

type Result<T> = { result: T }

export async function listManagedZones(): Promise<ManagedZone[]> {
  return (await apiRequest<Result<ManagedZone[]>>('/api/zones')).result
}

export async function listCloudflareZones(): Promise<CloudflareZone[]> {
  return (await apiRequest<Result<CloudflareZone[]>>('/api/cf/zones')).result
}

export async function addZone(zoneId: string): Promise<ManagedZone> {
  return (await apiRequest<Result<ManagedZone>>('/api/zones', 'POST', { zoneId })).result
}

export async function removeZone(zoneId: string): Promise<void> {
  await apiRequest(zoneBase(zoneId), 'DELETE')
}

export async function getRouting(zoneId: string): Promise<RoutingState> {
  return (await apiRequest<Result<RoutingState>>(`${zoneBase(zoneId)}/routing`)).result
}

export async function enableRouting(zoneId: string, replaceForeignMx: boolean): Promise<void> {
  await apiRequest(`${zoneBase(zoneId)}/routing/enable`, 'POST', { replaceForeignMx })
}

export async function listAddresses(zoneId: string): Promise<Destination[]> {
  return (await apiRequest<Result<Destination[]>>(`${zoneBase(zoneId)}/addresses`)).result
}

export async function createAddress(zoneId: string, email: string): Promise<Destination> {
  return (await apiRequest<{ ok: true; result: Destination }>(`${zoneBase(zoneId)}/addresses`, 'POST', { email })).result
}

export async function addressStatus(zoneId: string, addressId: string): Promise<{ id: string; email: string; verified: boolean }> {
  return (await apiRequest<Result<{ id: string; email: string; verified: boolean }>>(`${zoneBase(zoneId)}/addresses/${encodeURIComponent(addressId)}/status`)).result
}

export async function createForwardAlias(zoneId: string, localPart: string, destination: string): Promise<void> {
  await apiRequest(`${zoneBase(zoneId)}/rules`, 'POST', { localPart, action: { type: 'forward', value: [destination] } })
}
