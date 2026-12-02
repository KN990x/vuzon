import {
  CloudflareApiError,
  createCloudflareClient as createCoreCloudflareClient,
} from '@vuzon/core/cloudflare';

export { CloudflareApiError };

/**
 * The self-hosted panel's Cloudflare client: the shared @vuzon/core client with the static
 * `CF_API_TOKEN` from the environment. Read on every request, so a test (or an operator)
 * that swaps the value sees it take effect without rebuilding the client.
 * @param {{ env?: Record<string, string | undefined> }} [options]
 */
export function createCloudflareClient({ env = process.env } = {}) {
  return createCoreCloudflareClient({ getToken: () => env.CF_API_TOKEN });
}
