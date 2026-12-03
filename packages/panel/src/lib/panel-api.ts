import { apiRequest } from './api';
import type {
  CatchAllPatch,
  Destination,
  Rule,
  RuleActionInput,
  RulePatch,
} from './types';

/**
 * Everything the Dashboard asks of its host: the panel API of @vuzon/core, one zone.
 *
 * Every method resolves with the unwrapped value or rejects with the panel's own errors:
 * `UnauthorizedError` (any 401 — the Dashboard hands its code to `onUnauthorized`) or
 * `ApiError` (`{ status, code, params }`, rendered in the user's language). A host that
 * speaks the HTTP contract gets this for free from `createHttpPanelApi`; one that does
 * not can implement the interface directly.
 */
export interface PanelApi {
  listRules(): Promise<Rule[]>;
  listAddresses(): Promise<Destination[]>;
  getCatchAll(): Promise<Rule | null>;
  createRule(input: { localPart: string; action: RuleActionInput }): Promise<unknown>;
  createAddress(input: { email: string }): Promise<unknown>;
  updateRule(id: string, patch: RulePatch): Promise<unknown>;
  setRuleEnabled(id: string, enabled: boolean): Promise<unknown>;
  updateCatchAll(patch: CatchAllPatch): Promise<unknown>;
  deleteRule(id: string): Promise<unknown>;
  deleteAddress(id: string): Promise<unknown>;
}

interface ResultEnvelope {
  result?: unknown;
}

/**
 * `{ result }` narrowed to a real array.
 *
 * `apiRequest` casts its success body without validating it, so a `result` that was
 * anything other than an array — `{}` from a proxy rewrite, a future API change, a
 * partially cached response — would blow up on the first `.filter` DURING RENDER, the one
 * failure the panel cannot recover from on its own. It is checked at the boundary instead.
 */
function asList<T>(value: unknown): T[] {
  const result = (value as ResultEnvelope | null)?.result;
  return Array.isArray(result) ? (result as T[]) : [];
}

function asRecord<T>(value: unknown): T | null {
  const result = (value as ResultEnvelope | null)?.result;
  return result && typeof result === 'object' ? (result as T) : null;
}

const segment = (id: string) => encodeURIComponent(id);

/**
 * `PanelApi` over the HTTP contract (`GET {base}/rules`, `POST {base}/addresses`…),
 * with the panel's session cookie. `base` is where the host mounts the API: `/api` for
 * the self-hosted server.
 */
export function createHttpPanelApi({ base = '/api' }: { base?: string } = {}): PanelApi {
  // Trailing slashes off, without a regex (a `/+$` pattern backtracks on long runs of `/`).
  let root = base;
  while (root.endsWith('/')) root = root.slice(0, -1);
  return {
    listRules: async () => asList<Rule>(await apiRequest(`${root}/rules`)),
    listAddresses: async () => asList<Destination>(await apiRequest(`${root}/addresses`)),
    getCatchAll: async () => asRecord<Rule>(await apiRequest(`${root}/rules/catch-all`)),
    createRule: (input) => apiRequest(`${root}/rules`, 'POST', input),
    createAddress: (input) => apiRequest(`${root}/addresses`, 'POST', input),
    updateRule: (id, patch) => apiRequest(`${root}/rules/${segment(id)}`, 'PUT', patch),
    setRuleEnabled: (id, enabled) => apiRequest(
      `${root}/rules/${segment(id)}/${enabled ? 'enable' : 'disable'}`,
      'POST',
    ),
    updateCatchAll: (patch) => apiRequest(`${root}/rules/catch-all`, 'PUT', patch),
    deleteRule: (id) => apiRequest(`${root}/rules/${segment(id)}`, 'DELETE'),
    deleteAddress: (id) => apiRequest(`${root}/addresses/${segment(id)}`, 'DELETE'),
  };
}
