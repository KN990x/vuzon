import { createCloudflareClient } from '../cloudflare/client.js';

const BASE_URL = 'https://api.cloudflare.example/client/v4';
const VERIFIED_AT = '2026-01-01T00:00:00Z';

/**
 * @param {unknown} result
 * @param {{ status?: number, resultInfo?: Record<string, number> }} [options]
 */
function envelope(result, { status = 200, resultInfo } = {}) {
  const body = { success: true, errors: [], messages: [], result };
  if (resultInfo) {
    body.result_info = resultInfo;
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function failure(status, message, code = 1000) {
  return new Response(JSON.stringify({
    success: false,
    errors: [{ code, message }],
    messages: [],
    result: null,
  }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function paginate(items, url) {
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const perPage = Math.max(1, Number(url.searchParams.get('per_page')) || 20);
  const start = (page - 1) * perPage;
  return envelope(items.slice(start, start + perPage), {
    resultInfo: {
      page,
      per_page: perPage,
      count: Math.min(perPage, Math.max(0, items.length - start)),
      total_count: items.length,
      total_pages: Math.max(1, Math.ceil(items.length / perPage)),
    },
  });
}

/**
 * An in-memory Cloudflare Email Routing API, for tests. It answers the REST paths the panel
 * uses (`fetch` has the global `fetch` signature) and keeps the state they act on, so a
 * test can assert what reached "Cloudflare", not only what the panel answered.
 *
 * It mirrors the behaviours the panel's guards exist for: Cloudflare ACCEPTS a second rule
 * with the same matcher, rejects a forward to an unknown or unverified destination with a
 * generic 4xx, and rejects a duplicate destination the same way.
 *
 * Runtime-neutral (plain `Response`/`URL`), so a Worker host can run it too.
 *
 * @param {{ domain?: string, accountId?: string, zoneId?: string }} [options]
 */
export function createFakeCloudflare({
  domain = 'example.com',
  accountId = 'acct_contract',
  zoneId = 'zone_contract',
} = {}) {
  let nextId = 1;
  const newId = (prefix) => `${prefix}${String(nextId++).padStart(6, '0')}`;

  const state = {
    /** @type {Array<{ id: string, email: string, verified: string | null }>} */
    addresses: [],
    /** @type {Array<Record<string, any>>} */
    rules: [],
    catchAll: {
      id: 'catch_all_rule',
      tag: 'catch_all_rule',
      name: 'Catch-all',
      enabled: false,
      matchers: [{ type: 'all' }],
      actions: [{ type: 'drop' }],
    },
    /** Every request, in order: `{ method, path }`. */
    requests: [],
  };

  /** @type {Array<{ method?: string, path?: RegExp | string, status: number, message: string }>} */
  const failures = [];

  const addressesBase = `/accounts/${accountId}/email/routing/addresses`;
  const rulesBase = `/zones/${zoneId}/email/routing/rules`;

  function takeFailure(method, path) {
    const index = failures.findIndex((entry) => (
      (!entry.method || entry.method === method)
      && (!entry.path || (entry.path instanceof RegExp ? entry.path.test(path) : path.includes(entry.path)))
    ));
    return index === -1 ? null : failures.splice(index, 1)[0];
  }

  function findDestination(email) {
    const wanted = String(email).toLowerCase();
    return state.addresses.find((address) => address.email.toLowerCase() === wanted);
  }

  function checkActions(actions) {
    for (const action of Array.isArray(actions) ? actions : []) {
      if (action?.type !== 'forward') {
        continue;
      }
      for (const email of action.value ?? []) {
        const destination = findDestination(email);
        if (!destination || !destination.verified) {
          return failure(400, `destination address not verified: ${email}`, 2020);
        }
      }
    }
    return null;
  }

  async function readBody(init) {
    if (!init?.body) {
      return null;
    }
    return JSON.parse(typeof init.body === 'string' ? init.body : await new Response(init.body).text());
  }

  /** @type {typeof fetch} */
  async function fakeFetch(input, init = {}) {
    // The client under test always passes a string URL; a `Request` is read through `.url`.
    const url = new URL(typeof input === 'string' ? input : /** @type {Request} */ (input).url);
    const method = String(init.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(new URL(BASE_URL).pathname, '');
    state.requests.push({ method, path });

    const injected = takeFailure(method, path);
    if (injected) {
      return failure(injected.status, injected.message);
    }

    const body = await readBody(init);

    if (path === addressesBase) {
      if (method === 'GET') {
        return paginate(state.addresses, url);
      }
      if (method === 'POST') {
        if (findDestination(body?.email)) {
          return failure(400, 'address already exists', 2032);
        }
        const address = { id: newId('addr'), email: body.email, verified: null };
        state.addresses.push(address);
        return envelope(address);
      }
    }

    if (path.startsWith(`${addressesBase}/`) && method === 'DELETE') {
      const id = path.slice(addressesBase.length + 1);
      const index = state.addresses.findIndex((address) => address.id === id);
      if (index === -1) {
        return failure(404, 'address not found', 1001);
      }
      const [removed] = state.addresses.splice(index, 1);
      return envelope(removed);
    }

    if (path === rulesBase) {
      if (method === 'GET') {
        return paginate(state.rules, url);
      }
      if (method === 'POST') {
        const rejected = checkActions(body?.actions);
        if (rejected) {
          return rejected;
        }
        const id = newId('rule');
        const rule = { id, tag: id, priority: 0, ...body };
        state.rules.push(rule);
        return envelope(rule);
      }
    }

    if (path === `${rulesBase}/catch_all`) {
      if (method === 'GET') {
        return envelope(state.catchAll);
      }
      if (method === 'PUT') {
        const rejected = checkActions(body?.actions);
        if (rejected) {
          return rejected;
        }
        state.catchAll = { ...state.catchAll, ...body, id: state.catchAll.id, tag: state.catchAll.tag };
        return envelope(state.catchAll);
      }
    }

    if (path.startsWith(`${rulesBase}/`)) {
      const id = path.slice(rulesBase.length + 1);
      // Cloudflare serves the catch-all under its own id too, on every rule route.
      if (id === state.catchAll.id && method === 'GET') {
        return envelope(state.catchAll);
      }
      const index = state.rules.findIndex((rule) => rule.id === id);
      if (index === -1) {
        return failure(404, 'rule not found', 1001);
      }
      if (method === 'GET') {
        return envelope(state.rules[index]);
      }
      if (method === 'PUT') {
        const rejected = checkActions(body?.actions);
        if (rejected) {
          return rejected;
        }
        state.rules[index] = { ...state.rules[index], ...body, id, tag: id };
        return envelope(state.rules[index]);
      }
      if (method === 'DELETE') {
        const [removed] = state.rules.splice(index, 1);
        return envelope(removed);
      }
    }

    return failure(404, `no fake route for ${method} ${path}`, 7003);
  }

  return {
    domain,
    accountId,
    zoneId,
    baseUrl: BASE_URL,
    state,
    fetch: fakeFetch,
    /** The real Cloudflare client, pointed at this fake. */
    client: createCloudflareClient({ getToken: () => 'fake-token', baseUrl: BASE_URL, fetch: fakeFetch }),

    /** Seeds a destination; verified unless `verified: false`. */
    addDestination(email, { verified = true } = {}) {
      const address = { id: newId('addr'), email, verified: verified ? VERIFIED_AT : null };
      state.addresses.push(address);
      return address;
    },

    /**
     * Seeds an alias rule for `localPart@domain`.
     * @param {string} localPart
     * @param {unknown[]} actions
     * @param {{ enabled?: boolean, name?: string }} [options]
     */
    addRule(localPart, actions, { enabled = true, name } = {}) {
      const alias = `${localPart}@${domain}`;
      const id = newId('rule');
      const rule = {
        id,
        tag: id,
        name: name ?? alias,
        enabled,
        priority: 0,
        matchers: [{ type: 'literal', field: 'to', value: alias }],
        actions,
      };
      state.rules.push(rule);
      return rule;
    },

    /**
     * The next request that matches answers `status` with `message` (Cloudflare's own
     * text — which must never reach the panel's client).
     * @param {{ method?: string, path?: RegExp | string, status?: number, message?: string }} [match]
     */
    failNext({ method, path, status = 403, message = 'upstream secret detail' } = {}) {
      failures.push({ method, path, status, message });
    },
  };
}
