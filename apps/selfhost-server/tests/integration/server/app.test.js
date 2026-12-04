import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from '../../../bootstrap/create-app.js';
import { CloudflareApiError } from '../../../platform/cloudflare/client.js';
import {
  createApiRateLimiter,
  createLoginRateLimiter,
  createPagesRateLimiter,
} from '../../../platform/http/rate-limiters.js';
import { ERROR_CODES } from '@vuzon/core/http/error-codes';
import {
  CATCH_ALL_MUTATION_CODE,
  CATCH_ALL_MUTATION_ERROR,
} from '@vuzon/core/email-routing/catch-all-guard';
import {
  NOT_EDITABLE_RULE_CODE,
  NOT_EDITABLE_RULE_ERROR,
} from '@vuzon/core/email-routing/rule-actions';
import { resetSessionEpochForTests } from '../../../features/auth/session-epoch.js';

function createMockCloudflareClient() {
  return {
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.endsWith('/email/routing/rules/catch_all') && method === 'GET') {
        return {
          id: 'catch_all_rule',
          name: 'Catch-all',
          enabled: true,
          matchers: [{ type: 'all' }],
          actions: [{ type: 'forward', value: ['catchall@example.com'] }],
        };
      }

      const isRuleItem = /\/email\/routing\/rules\/[^/]+$/.test(requestPath)
        && !requestPath.endsWith('/email/routing/rules/catch_all');

      if (isRuleItem && method === 'GET') {
        if (requestPath.endsWith('/catch_all_rule')) {
          return {
            id: 'catch_all_rule',
            name: 'Catch-all',
            enabled: true,
            matchers: [{ type: 'all' }],
            actions: [{ type: 'forward', value: ['catchall@example.com'] }],
          };
        }

        return {
          id: 'rule1',
          name: 'alias@example.com',
          enabled: true,
          matchers: [{ type: 'literal', field: 'to', value: 'alias@example.com' }],
          actions: [{ type: 'forward', value: ['dest@example.com'] }],
        };
      }

      if (isRuleItem && method === 'PUT') {
        return { ...body, id: 'rule1' };
      }

      if (requestPath.includes('/email/routing/addresses') && method === 'DELETE') {
        return { id: 'deleted' };
      }

      if (requestPath.includes('/email/routing/rules') && method === 'DELETE') {
        return { id: 'deleted' };
      }

      if (requestPath.includes('/email/routing/rules') && method === 'POST') {
        return { id: 'new-rule', name: body?.name };
      }

      return {};
    },

    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/rules')) {
        return [{
          id: 'rule1',
          name: 'alias@example.com',
          enabled: true,
          matchers: [],
          actions: [],
        }];
      }
      if (requestPath.includes('/email/routing/addresses')) {
        return [{
          id: 'addr1',
          email: 'dest@example.com',
          verified: true,
        }];
      }
      return [];
    },
  };
}

function listen(app) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
    server.on('error', reject);
  });
}

async function readJson(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Signed Set-Cookie headers (cookie + .sig); `get('set-cookie')` is unreliable with several cookies. */
function sessionCookieHeaderFromResponse(res) {
  const list = res.headers.getSetCookie();
  assert.ok(list && list.length > 0, 'expected at least one Set-Cookie');
  return list.map((line) => line.split(';')[0].trim()).join('; ');
}

/**
 * In-memory stand-in for `createCredentialStore`, with the same contract.
 *
 * The real store runs scrypt on purpose, which would add seconds across a file with 35
 * apps and a login in most of them. What is exercised here is the HTTP contract; the
 * hashing itself has its own unit tests (tests/unit/credential-store.test.js), and one
 * case below wires the real store end to end.
 */
function createTestCredentialStore({ username = 'testuser', password = 'test-secret-pass' } = {}) {
  let record = username ? { username: username.trim(), password: password.trim() } : null;
  let generation = 0;
  const commit = (next) => {
    record = next;
    generation += 1;
  };

  return {
    isConfigured: () => record !== null,
    getGeneration: () => generation,
    getUsername: () => record?.username ?? '',
    async save({ username: nextUser, password: nextPassword }) {
      commit({ username: nextUser.trim(), password: nextPassword });
    },
    async updatePassword(nextPassword) {
      if (record === null) {
        throw new Error('Cannot update the password before the panel has credentials');
      }
      commit({ ...record, password: nextPassword });
    },
    async updateUsername(nextUser) {
      if (record === null) {
        throw new Error('Cannot update the username before the panel has credentials');
      }
      commit({ ...record, username: nextUser.trim() });
    },
    async verify({ username: candidateUser, password: candidatePassword }) {
      return record !== null
        && candidateUser === record.username
        && candidatePassword === record.password;
    },
  };
}

/**
 * Disposable data directory. `createApp` always binds the session epoch to `dataDir`
 * (default `<repo>/data`), and `resetSessionEpochForTests()` deletes that file. A test
 * that omits `dataDir` would wipe the local panel's revocation mark.
 */
function tempDataDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vuzon-app-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * `createApp` for HTTP tests: always an isolated data dir so the suite cannot touch
 * the repository's `data/session-epoch`.
 */
function createTestApp(t, opts = {}) {
  return createApp({
    ...opts,
    dataDir: opts.dataDir ?? tempDataDir(t),
  });
}

const SETUP_PASSWORD = 'a-long-enough-password';

test('HTTP integration: tests bind the session epoch to a temp dir, not the repo', () => {
  const src = fs.readFileSync(new URL(import.meta.url), 'utf8');
  const direct = [...src.matchAll(/^\s*(?:const \{ app[^;\n]*\} = createApp\()/gm)];
  assert.deepEqual(
    direct.map((match) => match[0]),
    [],
    'createApp() in a test case binds the epoch to <repo>/data; go through createTestApp(t, …)',
  );
});

test('HTTP integration: healthz, auth, API with a simulated Cloudflare', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const cloudflareClient = createMockCloudflareClient();
  const { app } = createTestApp(t, {
    env,
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    {
      const res = await fetch(`${baseUrl}/healthz`);
      assert.equal(res.status, 200);
      const data = await readJson(res);
      assert.deepEqual(data, { ok: true });
    }

    {
      const res = await fetch(`${baseUrl}/api/me`);
      assert.equal(res.status, 401);
    }

    {
      const res = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'testuser', password: 'wrong' }),
      });
      assert.equal(res.status, 401);
    }

    let sessionCookie = '';
    {
      const res = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
      });
      assert.equal(res.status, 200);
      const data = await readJson(res);
      assert.deepEqual(data, { success: true });
      sessionCookie = sessionCookieHeaderFromResponse(res);
    }

    {
      const res = await fetch(`${baseUrl}/api/me`, {
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 200);
      const data = await readJson(res);
      assert.deepEqual(data, { rootDomain: 'example.com', username: 'testuser' });
    }

    {
      // Invariant: /api JSON 404 is registered before the SPA catch-all.
      const res = await fetch(`${baseUrl}/api/desconocido`, {
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 404);
      assert.match(res.headers.get('content-type') || '', /application\/json/);
      const data = await readJson(res);
      assert.equal(data.error, 'Not found');
      assert.equal(data.code, ERROR_CODES.SERVER_NOT_FOUND);
    }

    {
      const res = await fetch(`${baseUrl}/api/rules`, {
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 200);
      const data = await readJson(res);
      assert.ok(Array.isArray(data.result));
      assert.equal(data.result[0].id, 'rule1');
    }

    {
      const res = await fetch(`${baseUrl}/api/rules/catch-all`, {
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 200);
      const data = await readJson(res);
      assert.equal(data.result.id, 'catch_all_rule');
      assert.ok(Array.isArray(data.result.actions));
      assert.equal(data.result.actions[0].type, 'forward');
    }

    {
      const res = await fetch(`${baseUrl}/api/rules/not%20valid!/disable`, {
        method: 'POST',
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 400);
      const data = await readJson(res);
      assert.ok(data && typeof data.error === 'string');
    }

    {
      const res = await fetch(`${baseUrl}/api/rules/rule1/enable`, {
        method: 'POST',
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 200);
      const data = await readJson(res);
      assert.equal(data.ok, true);
      assert.ok(data.result);
    }

    {
      const res = await fetch(`${baseUrl}/api/rules/rule1/disable`, {
        method: 'POST',
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 200);
      const data = await readJson(res);
      // Mutation contract: always `ok`, plus `result` when Cloudflare returns it.
      assert.equal(data.ok, true);
      assert.ok(data.result);
    }

    // DELETEs share the same `{ ok: true }` envelope.
    {
      const res = await fetch(`${baseUrl}/api/rules/rule1`, {
        method: 'DELETE',
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await readJson(res), { ok: true });
    }

    {
      const res = await fetch(`${baseUrl}/api/addresses/addr1`, {
        method: 'DELETE',
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await readJson(res), { ok: true });
    }
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: login trims the submitted credentials', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: '  example.com  ',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore({ username: 'trimuser', password: 'trim-pass' }),
  });

  const { server, baseUrl } = await listen(app);

  try {
    const res = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Padded on the wire: `loginBodySchema` trims before comparing, which is what
      // makes a password pasted with a trailing space still work.
      body: JSON.stringify({ username: '  trimuser  ', password: '  trim-pass  ' }),
    });
    assert.equal(res.status, 200);
    const data = await readJson(res);
    assert.deepEqual(data, { success: true });

    const sessionCookie = sessionCookieHeaderFromResponse(res);

    const me = await fetch(`${baseUrl}/api/me`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(me.status, 200);
    const meData = await readJson(me);
    assert.deepEqual(meData, { rootDomain: 'example.com', username: 'trimuser' });
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: before the setup, /api/me and /api/login say so', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore({ username: '' }),
  });

  const { server, baseUrl } = await listen(app);

  try {
    {
      // 401 and not 500: this code is what makes the SPA render the setup wizard instead
      // of the login form, and it has to ride the status the client already handles.
      const res = await fetch(`${baseUrl}/api/me`);
      assert.equal(res.status, 401);
      const data = await readJson(res);
      assert.equal(data.code, ERROR_CODES.AUTH_SETUP_REQUIRED);
    }

    {
      const res = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'anyone', password: 'anything-at-all' }),
      });
      assert.equal(res.status, 409);
      const data = await readJson(res);
      assert.equal(data.code, ERROR_CODES.AUTH_SETUP_REQUIRED);
    }
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: security headers on /healthz', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    const res = await fetch(`${baseUrl}/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.ok((res.headers.get('referrer-policy') || '').length > 0);
    const csp = res.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));
    // The footer's support control embeds the Ko-fi widget in a modal (KofiDialog.tsx), so
    // frame-src is open for that origin — and for that origin only. The assertion used to
    // read the other way ("do not reopen frame-src for it"); it is inverted rather than
    // deleted so it keeps guarding the part that still matters: ko-fi.com must not appear
    // in any OTHER directive, which is what would let their scripts, styles or images run
    // in the panel's own document.
    assert.ok(csp.includes('frame-src https://ko-fi.com'));
    assert.ok(csp.includes("script-src 'self'"));
    assert.ok(csp.includes("connect-src 'self'"));
    assert.ok(csp.includes("style-src 'self'"));
    assert.equal(csp.includes("'unsafe-inline'"), false);
    assert.equal(csp.replaceAll('frame-src https://ko-fi.com', '').includes('ko-fi.com'), false);
    assert.ok((res.headers.get('permissions-policy') || '').includes('camera=()'));
    // Express advertises itself by default; nothing useful comes from telling the world.
    assert.equal(res.headers.get('x-powered-by'), null);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: logout invalidates a copy of the session cookie', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
    });
    assert.equal(loginRes.status, 200);
    // Copy of the cookie, as an attacker who had stolen it would hold.
    const stolenCookie = sessionCookieHeaderFromResponse(loginRes);

    const before = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: stolenCookie } });
    assert.equal(before.status, 200);

    // Legitimate logout must carry the session cookie — that is what bumps revocation.
    const logoutRes = await fetch(`${baseUrl}/api/logout`, {
      method: 'POST',
      headers: { Cookie: stolenCookie },
    });
    assert.equal(logoutRes.status, 200);

    // The cookie is still within its maxAge, but the revocation mark invalidates it.
    const after = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: stolenCookie } });
    assert.equal(after.status, 401);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: anonymous logout does not revoke other sessions', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
    });
    assert.equal(loginRes.status, 200);
    const sessionCookie = sessionCookieHeaderFromResponse(loginRes);

    const logoutRes = await fetch(`${baseUrl}/api/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);

    const meRes = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: sessionCookie } });
    assert.equal(meRes.status, 200);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: anonymous logout is idempotent (200)', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    const logoutRes = await fetch(`${baseUrl}/api/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    const body = await logoutRes.json();
    assert.deepEqual(body, { success: true });
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: /api responses are not cached', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
    });
    const sessionCookie = sessionCookieHeaderFromResponse(loginRes);

    const res = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: sessionCookie } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');

    // The anonymous 401 must not be cached as a valid response either.
    const anon = await fetch(`${baseUrl}/api/rules`);
    assert.equal(anon.status, 401);
    assert.equal(anon.headers.get('cache-control'), 'no-store');
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: login rate limit answers 429', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
    loginLimiter: createLoginRateLimiter({ max: 3, windowMs: 60_000 }),
  });

  const { server, baseUrl } = await listen(app);

  try {
    for (let i = 0; i < 3; i += 1) {
      const res = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'testuser', password: 'wrong' }),
      });
      assert.equal(res.status, 401);
    }

    const limited = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'wrong' }),
    });
    assert.equal(limited.status, 429);
    const data = await readJson(limited);
    assert.ok(data && typeof data.error === 'string' && data.error.length > 0);
    assert.equal(data.code, ERROR_CODES.RATE_LIMIT_LOGIN);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: an invalid login body answers 400', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    const res = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 123 }),
    });
    assert.equal(res.status, 400);
    const data = await readJson(res);
    assert.ok(data && typeof data.error === 'string');
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: authenticated API rate limit answers 429', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
    apiLimiter: createApiRateLimiter({ max: 2, windowMs: 60_000 }),
  });

  const { server, baseUrl } = await listen(app);

  try {
    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = sessionCookieHeaderFromResponse(loginRes);

    for (let i = 0; i < 2; i += 1) {
      const res = await fetch(`${baseUrl}/api/me`, {
        headers: { Cookie: cookie },
      });
      assert.equal(res.status, 200);
    }

    const limited = await fetch(`${baseUrl}/api/me`, {
      headers: { Cookie: cookie },
    });
    assert.equal(limited.status, 429);
    const data = await readJson(limited);
    assert.ok(data && typeof data.error === 'string' && data.error.length > 0);
    assert.equal(data.code, ERROR_CODES.RATE_LIMIT_API);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: a deep link spends one unit of the pages quota, not two', async (t) => {
  const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vuzon-public-'));
  t.after(() => fs.rmSync(publicDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><div id="root"></div>');
  const { app } = createTestApp(t, {
    env: { CF_ZONE_ID: 'zone_test_1', CF_ACCOUNT_ID: 'acct_test_1', DOMAIN: 'example.com', NODE_ENV: 'development' },
    cloudflareClient: createMockCloudflareClient(),
    credentialStore: createTestCredentialStore(),
    publicDir,
    pagesLimiter: createPagesRateLimiter({ max: 2, windowMs: 60_000 }),
  });
  const { server, baseUrl } = await listen(app);
  try {
    // Both miss the static directory and reach the SPA catch-all.
    assert.equal((await fetch(`${baseUrl}/settings/a`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/settings/b`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/settings/c`)).status, 429);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: sessionless requests do not consume the API rate-limit quota', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
    apiLimiter: createApiRateLimiter({ max: 2, windowMs: 60_000 }),
  });

  const { server, baseUrl } = await listen(app);

  try {
    // Far more anonymous requests than the limiter's max: always 401, never 429.
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${baseUrl}/api/me`);
      assert.equal(res.status, 401);
    }

    // The quota is still intact for the authenticated user.
    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = sessionCookieHeaderFromResponse(loginRes);

    for (let i = 0; i < 2; i += 1) {
      const res = await fetch(`${baseUrl}/api/me`, {
        headers: { Cookie: cookie },
      });
      assert.equal(res.status, 200);
    }

    const limited = await fetch(`${baseUrl}/api/me`, {
      headers: { Cookie: cookie },
    });
    assert.equal(limited.status, 429);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: HSTS is only sent with COOKIE_SECURE on', async (t) => {
  const baseEnv = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  for (const [cookieSecure, expectedHeader] of [
    ['1', 'max-age=31536000'],
    [undefined, null],
  ]) {
    const env = { ...baseEnv };
    if (cookieSecure !== undefined) {
      env.COOKIE_SECURE = cookieSecure;
    }

    const { app } = createTestApp(t, {
      env,
      cloudflareClient: createMockCloudflareClient(),
      sessionSecret: 'test-session-secret-32chars!!',
      credentialStore: createTestCredentialStore(),
    });

    const { server, baseUrl } = await listen(app);

    try {
      const res = await fetch(`${baseUrl}/healthz`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('strict-transport-security'), expectedHeader);
    } finally {
      await new Promise((resolve) => {
        server.close(resolve);
      });
    }
  }
});

test('HTTP integration: without apps/selfhost-web/dist the SPA answers 503 with a clear message', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
    publicDir: path.join(import.meta.dirname, 'no-such-dist'),
  });

  const { server, baseUrl } = await listen(app);

  try {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 503);
    const text = await res.text();
    assert.match(text, /pnpm run build/);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: hashed assets are immutable; the HTML shell is not', async (t) => {
  const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vuzon-public-'));
  fs.mkdirSync(path.join(publicDir, 'assets'));
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<div id="root"></div>\n');
  fs.writeFileSync(path.join(publicDir, 'assets', 'app.js'), 'console.log(1);\n');
  fs.writeFileSync(path.join(publicDir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n');

  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
    publicDir,
  });

  const { server, baseUrl } = await listen(app);

  try {
    const html = await fetch(`${baseUrl}/`);
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('cache-control'), 'no-cache');

    const asset = await fetch(`${baseUrl}/assets/app.js`);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');

    const favicon = await fetch(`${baseUrl}/favicon.svg`);
    assert.equal(favicon.status, 200);
    assert.equal(
      (favicon.headers.get('cache-control') || '').toLowerCase().includes('immutable'),
      false,
      'unhashed files at the public root must not inherit the assets policy',
    );

    const api = await fetch(`${baseUrl}/api/me`);
    assert.ok((api.headers.get('cache-control') || '').includes('no-store'));
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
    fs.rmSync(publicDir, { recursive: true, force: true });
  }
});

test('HTTP integration: the catch-all cannot be mutated or deleted', async (t) => {
  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
    });
    assert.equal(loginRes.status, 200);
    const sessionCookie = sessionCookieHeaderFromResponse(loginRes);

    const bySlug = await fetch(`${baseUrl}/api/rules/catch_all/disable`, {
      method: 'POST',
      headers: { Cookie: sessionCookie },
    });
    assert.equal(bySlug.status, 400);
    const bySlugBody = await readJson(bySlug);
    assert.equal(bySlugBody.error, CATCH_ALL_MUTATION_ERROR);
    assert.equal(bySlugBody.code, CATCH_ALL_MUTATION_CODE);

    const byId = await fetch(`${baseUrl}/api/rules/catch_all_rule`, {
      method: 'DELETE',
      headers: { Cookie: sessionCookie },
    });
    assert.equal(byId.status, 400);
    const byIdBody = await readJson(byId);
    assert.equal(byIdBody.error, CATCH_ALL_MUTATION_ERROR);
    assert.equal(byIdBody.code, CATCH_ALL_MUTATION_CODE);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

/** Login + session cookie, for tests that just need to get authenticated. */
async function loginAndGetCookie(baseUrl, username = 'testuser', password = 'test-secret-pass') {
  const loginRes = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(loginRes.status, 200);
  return sessionCookieHeaderFromResponse(loginRes);
}

const DIAGNOSTICS_ENV = {
  CF_ZONE_ID: 'zone_test_1',
  CF_ACCOUNT_ID: 'acct_test_1',
  DOMAIN: 'example.com',
  NODE_ENV: 'development',
};

test('HTTP integration: POST/PUT /api/rules write the canonical destination email', async (t) => {
  const posts = [];
  const puts = [];
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/rules') && method === 'POST') {
        posts.push(body);
      }
      if (method === 'PUT') {
        puts.push({ requestPath, body });
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);
    const headers = { 'Content-Type': 'application/json', Cookie: sessionCookie };

    const created = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ localPart: 'nuevo', action: { type: 'forward', value: ['DEST@Example.com'] } }),
    });
    assert.equal(created.status, 200);
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0].actions, [{ type: 'forward', value: ['dest@example.com'] }]);

    const updated = await fetch(`${baseUrl}/api/rules/rule1`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ action: { type: 'forward', value: ['DEST@Example.com'] } }),
    });
    assert.equal(updated.status, 200);
    assert.equal(puts.length, 1);
    assert.deepEqual(puts[0].body.actions, [{ type: 'forward', value: ['dest@example.com'] }]);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: creating an alias with an unverified destination gives an actionable message', async (t) => {
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/addresses')) {
        return [{ id: 'addr1', email: 'dest@example.com', verified: false }];
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ localPart: 'nuevo', action: { type: 'forward', value: ['dest@example.com'] } }),
    });

    assert.equal(res.status, 400);
    const data = await readJson(res);
    // The wording lives in the SPA catalogue; the wire carries the code and the params
    // it interpolates, plus an English fallback.
    assert.equal(data.code, ERROR_CODES.DEST_UNVERIFIED);
    assert.deepEqual(data.params, { email: 'dest@example.com' });
    assert.match(data.error, /dest@example\.com/);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: creating an alias with an unknown destination says so explicitly', async (t) => {
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ localPart: 'nuevo', action: { type: 'forward', value: ['desconocido@example.com'] } }),
    });

    assert.equal(res.status, 400);
    const data = await readJson(res);
    assert.equal(data.code, ERROR_CODES.DEST_UNKNOWN);
    assert.deepEqual(data.params, { email: 'desconocido@example.com' });
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: a duplicate alias is rejected even when Cloudflare would accept it', async (t) => {
  // The dangerous case: Cloudflare accepts a duplicate matcher and answers 200, but only
  // the first rule processes the mail. Diagnosing on the error branch never sees it, so
  // the check has to happen before the POST — and the POST must never be issued.
  const posts = [];
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/rules') && method === 'POST') {
        posts.push(body);
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/rules')) {
        return [{
          id: 'rule1',
          name: 'duplicado@example.com',
          matchers: [{ type: 'literal', field: 'to', value: 'duplicado@example.com' }],
          actions: [],
        }];
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ localPart: 'duplicado', action: { type: 'forward', value: ['dest@example.com'] } }),
    });

    assert.equal(res.status, 400);
    const data = await readJson(res);
    assert.equal(data.code, ERROR_CODES.RULES_DUPLICATE_ALIAS);
    assert.deepEqual(data.params, { alias: 'duplicado@example.com' });
    assert.deepEqual(posts, [], 'no duplicate rule may reach Cloudflare');
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: concurrent alias creates for the same localPart yield one success', async (t) => {
  // In-process lock + pre-check: the second create must see the first rule and stop
  // before another POST. Without the lock both would race past an empty list.
  const stored = [];
  const posts = [];
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/rules') && method === 'POST') {
        posts.push(body);
        const rule = {
          id: `created-${posts.length}`,
          name: body?.name,
          enabled: true,
          matchers: body?.matchers ?? [],
          actions: body?.actions ?? [],
        };
        stored.push(rule);
        return rule;
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/rules')) {
        return stored.map((rule) => ({ ...rule }));
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);
    const body = JSON.stringify({
      localPart: 'race',
      action: { type: 'forward', value: ['dest@example.com'] },
    });
    const headers = { 'Content-Type': 'application/json', Cookie: sessionCookie };

    const [a, b] = await Promise.all([
      fetch(`${baseUrl}/api/rules`, { method: 'POST', headers, body }),
      fetch(`${baseUrl}/api/rules`, { method: 'POST', headers, body }),
    ]);

    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 400]);
    const loser = a.status === 400 ? a : b;
    assert.equal((await readJson(loser)).code, ERROR_CODES.RULES_DUPLICATE_ALIAS);
    assert.equal(posts.length, 1, 'only one create may reach Cloudflare');
    assert.equal(stored.length, 1);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: post-create recount rolls back a duplicate that slipped past pre-check', async (t) => {
  // Simulates a twin that appears only after our POST (another process, or a rule
  // Cloudflare already held outside the pre-flight snapshot): we must DELETE ours and
  // answer rules.duplicate_alias instead of leaving a silent blackhole.
  let posted = false;
  const deletions = [];
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/rules') && method === 'POST') {
        posted = true;
        return { id: 'new-rule', name: body?.name };
      }
      if (requestPath.endsWith('/email/routing/rules/new-rule') && method === 'DELETE') {
        deletions.push('new-rule');
        return { id: 'deleted' };
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/rules')) {
        if (!posted) {
          return [];
        }
        return [
          {
            id: 'twin',
            name: 'slip@example.com',
            matchers: [{ type: 'literal', field: 'to', value: 'slip@example.com' }],
            actions: [],
          },
          {
            id: 'new-rule',
            name: 'slip@example.com',
            matchers: [{ type: 'literal', field: 'to', value: 'slip@example.com' }],
            actions: [],
          },
        ];
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ localPart: 'slip', action: { type: 'forward', value: ['dest@example.com'] } }),
    });

    assert.equal(res.status, 400);
    assert.equal((await readJson(res)).code, ERROR_CODES.RULES_DUPLICATE_ALIAS);
    assert.deepEqual(deletions, ['new-rule']);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: a duplicate alias is diagnosed after the Cloudflare failure', async (t) => {
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/rules') && method === 'POST') {
        throw new CloudflareApiError('mensaje_upstream_secreto', { status: 400, code: 'x' });
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/rules')) {
        return [{
          id: 'rule1',
          name: 'duplicado@example.com',
          matchers: [{ type: 'literal', field: 'to', value: 'duplicado@example.com' }],
          actions: [],
        }];
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ localPart: 'duplicado', action: { type: 'forward', value: ['dest@example.com'] } }),
    });

    assert.equal(res.status, 400);
    const data = await readJson(res);
    assert.equal(data.code, ERROR_CODES.RULES_DUPLICATE_ALIAS);
    assert.deepEqual(data.params, { alias: 'duplicado@example.com' });
    // The invariant holds: none of Cloudflare's text reaches the client.
    assert.ok(!data.error.includes('mensaje_upstream'));
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: an upstream 429 on create is NOT diagnosed (no extra Cloudflare calls)', async (t) => {
  // 429 and 408 say nothing about the payload, so there is nothing to diagnose. Running
  // the diagnostics anyway fired two more GETs, each of which the client retries twice on
  // 429 — up to six extra requests and roughly a second of backoff spent while already
  // rate-limited, only to fall through to the same generic message.
  const base = createMockCloudflareClient();
  // The pre-flight duplicate check legitimately lists rules BEFORE the POST, so only the
  // calls made after the failure tell us whether the diagnostics ran.
  let postAttempted = false;
  let listCallsAfterFailure = 0;
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/rules') && method === 'POST') {
        postAttempted = true;
        throw new CloudflareApiError('slow down', { status: 429, code: 'x', retryable: true });
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      if (postAttempted) {
        listCallsAfterFailure += 1;
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ localPart: 'throttled', action: { type: 'drop' } }),
    });

    assert.equal(res.status, 429);
    const data = await readJson(res);
    assert.equal(data.code, ERROR_CODES.CLOUDFLARE_GENERIC);
    assert.ok(!data.error.includes('slow down'), 'no upstream text reaches the client');
    assert.ok(postAttempted, 'the POST must actually have been attempted');
    assert.equal(
      listCallsAfterFailure, 0,
      'the diagnostic listing must not run while rate-limited',
    );
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: a Cloudflare failure with no identifiable cause stays generic', async (t) => {
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/rules') && method === 'POST') {
        throw new CloudflareApiError('mensaje_upstream_secreto', { status: 400, code: 'x' });
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ localPart: 'otro', action: { type: 'forward', value: ['dest@example.com'] } }),
    });

    assert.equal(res.status, 400);
    const data = await readJson(res);
    assert.ok(!data.error.includes('mensaje_upstream'));
    assert.equal(data.code, ERROR_CODES.CLOUDFLARE_GENERIC);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: PUT /api/rules/:id changes the destination and respects the catch-all', async (t) => {
  const puts = [];
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (method === 'PUT') {
        puts.push({ requestPath, body });
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);
    const headers = { 'Content-Type': 'application/json', Cookie: sessionCookie };

    const ok = await fetch(`${baseUrl}/api/rules/rule1`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ action: { type: 'forward', value: ['dest@example.com'] } }),
    });
    assert.equal(ok.status, 200);
    assert.equal(puts.length, 1);
    assert.deepEqual(puts[0].body.actions, [{ type: 'forward', value: ['dest@example.com'] }]);
    // The matcher (the alias address) is left untouched.
    assert.deepEqual(puts[0].body.matchers, [
      { type: 'literal', field: 'to', value: 'alias@example.com' },
    ]);

    // The catch-all stays read-only, both by slug and by real id.
    const bySlug = await fetch(`${baseUrl}/api/rules/catch_all`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ action: { type: 'forward', value: ['dest@example.com'] } }),
    });
    assert.equal(bySlug.status, 400);
    const bySlugBody = await readJson(bySlug);
    assert.equal(bySlugBody.error, CATCH_ALL_MUTATION_ERROR);
    assert.equal(bySlugBody.code, CATCH_ALL_MUTATION_CODE);

    const byId = await fetch(`${baseUrl}/api/rules/catch_all_rule`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ action: { type: 'forward', value: ['dest@example.com'] } }),
    });
    assert.equal(byId.status, 400);
    const byIdBody = await readJson(byId);
    assert.equal(byIdBody.error, CATCH_ALL_MUTATION_ERROR);
    assert.equal(byIdBody.code, CATCH_ALL_MUTATION_CODE);

    assert.equal(puts.length, 1, 'no catch-all mutation may reach Cloudflare');

    // An unverified destination is rejected just like on creation.
    const unverified = await fetch(`${baseUrl}/api/rules/rule1`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ action: { type: 'forward', value: ['desconocido@example.com'] } }),
    });
    assert.equal(unverified.status, 400);
    assert.equal((await readJson(unverified)).code, ERROR_CODES.DEST_UNKNOWN);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

/** Rules whose actions the panel must handle without destroying them. */
function createSpecialRulesClient(puts) {
  const base = createMockCloudflareClient();
  const rules = {
    worker_rule: {
      id: 'worker_rule',
      name: 'worker@example.com',
      enabled: true,
      matchers: [{ type: 'literal', field: 'to', value: 'worker@example.com' }],
      actions: [{ type: 'worker', value: ['my-worker'] }],
      source: 'wrangler',
      owner_worker_tag: 'tag_abc123',
    },
    fanout_rule: {
      id: 'fanout_rule',
      name: 'fanout@example.com',
      enabled: true,
      matchers: [{ type: 'literal', field: 'to', value: 'fanout@example.com' }],
      actions: [{ type: 'forward', value: ['a@example.com', 'b@example.com'] }],
    },
    alien_rule: {
      id: 'alien_rule',
      name: 'alien@example.com',
      enabled: true,
      matchers: [{ type: 'literal', field: 'to', value: 'alien@example.com' }],
      // An action type vuzon has never heard of — exactly what a future Cloudflare
      // feature looks like from here.
      actions: [{ type: 'quarantine', value: ['somewhere'] }],
    },
  };

  return {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (method === 'PUT') {
        puts.push({ requestPath, body });
      }
      if (method === 'GET') {
        const id = Object.keys(rules).find((key) => requestPath.endsWith(`/rules/${key}`));
        if (id) {
          return rules[id];
        }
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
  };
}

test('HTTP integration: a rule with an unknown action type cannot be edited, but can be deleted', async (t) => {
  const puts = [];
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createSpecialRulesClient(puts),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);
    const headers = { 'Content-Type': 'application/json', Cookie: sessionCookie };

    // The PUT replaces `actions` wholesale, so a rule the panel cannot even describe is
    // never rewritten — not even to rename it.
    for (const body of [
      { action: { type: 'forward', value: ['dest@example.com'] } },
      { name: 'Renamed' },
      { enabled: false },
    ]) {
      const res = await fetch(`${baseUrl}/api/rules/alien_rule`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 400, JSON.stringify(body));
      const data = await readJson(res);
      assert.equal(data.code, NOT_EDITABLE_RULE_CODE);
      assert.equal(data.error, NOT_EDITABLE_RULE_ERROR);
    }

    assert.deepEqual(puts, [], 'no undescribable rule may be overwritten in Cloudflare');

    // enable/disable share the same guard as PUT: both go through buildRuleUpdatePayload,
    // which sends the whole object back.
    for (const pathSuffix of ['/enable', '/disable']) {
      const res = await fetch(`${baseUrl}/api/rules/alien_rule${pathSuffix}`, {
        method: 'POST',
        headers,
      });
      assert.equal(res.status, 400, pathSuffix);
      assert.equal((await readJson(res)).code, NOT_EDITABLE_RULE_CODE);
    }
    assert.deepEqual(puts, [], 'enable/disable must not rewrite an undescribable rule either');

    // DELETE, on the other hand, IS allowed. The guard above exists because a PUT would
    // rewrite an action the panel could not read; deleting reconstructs nothing, so the
    // reason does not carry over. Refusing here too left a rule with no actions at all
    // removable only from Cloudflare's own dashboard — the panel would show it forever
    // and offer no way out. The SPA warns that the action is unreadable before asking.
    {
      const res = await fetch(`${baseUrl}/api/rules/alien_rule`, {
        method: 'DELETE',
        headers,
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await readJson(res), { ok: true });
    }
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: renaming a Worker rule preserves its action untouched', async (t) => {
  const puts = [];
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createSpecialRulesClient(puts),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);
    const headers = { 'Content-Type': 'application/json', Cookie: sessionCookie };

    // The panel never WRITES a worker action; omitting `action` hands back the one
    // Cloudflare gave us, so the binding (and the wrangler ownership) survives.
    const renamed = await fetch(`${baseUrl}/api/rules/worker_rule`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ name: 'Support inbox', enabled: false }),
    });
    assert.equal(renamed.status, 200);
    assert.equal(puts.length, 1);
    assert.deepEqual(puts[0].body.actions, [{ type: 'worker', value: ['my-worker'] }]);
    assert.equal(puts[0].body.name, 'Support inbox');
    assert.equal(puts[0].body.enabled, false);
    assert.equal(puts[0].body.source, 'wrangler');
    assert.equal(puts[0].body.owner_worker_tag, 'tag_abc123');

    // Switching it to a plain forward IS allowed — the panel asks first, and the whole
    // point of the feature is that the user can take a rule back.
    const switched = await fetch(`${baseUrl}/api/rules/worker_rule`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ action: { type: 'drop' } }),
    });
    assert.equal(switched.status, 200);
    assert.deepEqual(puts[1].body.actions, [{ type: 'drop' }]);

    // Same for a fan-out rule: preserved when untouched, replaceable on request.
    const fanout = await fetch(`${baseUrl}/api/rules/fanout_rule`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(fanout.status, 200);
    assert.deepEqual(puts[2].body.actions, [
      { type: 'forward', value: ['a@example.com', 'b@example.com'] },
    ]);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: POST /api/rules can create a rule that drops the mail', async (t) => {
  const posts = [];
  const listed = [];
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/rules') && method === 'POST') {
        posts.push(body);
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      listed.push(requestPath);
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ localPart: 'papelera', action: { type: 'drop' } }),
    });

    assert.equal(res.status, 200);
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0].actions, [{ type: 'drop' }]);
    assert.deepEqual(posts[0].matchers, [
      { type: 'literal', field: 'to', value: 'papelera@example.com' },
    ]);
    // Dropping mail has no destination to verify, so the address list is never fetched.
    // The rules list still is: a duplicate matcher would silently shadow this rule.
    assert.equal(listed.some((path) => path.includes('/email/routing/addresses')), false);
    assert.equal(listed.some((path) => path.includes('/email/routing/rules')), true);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: enable/disable actually flip the rule state', async (t) => {
  const puts = [];
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (method === 'PUT') {
        puts.push(body);
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);
    const headers = { Cookie: sessionCookie };

    // The mock returns `enabled: true`, like Cloudflare does on every GET. Pausing must
    // send `false` regardless — see the regression note in buildRuleUpdatePayload.
    const paused = await fetch(`${baseUrl}/api/rules/rule1/disable`, { method: 'POST', headers });
    assert.equal(paused.status, 200);
    assert.equal(puts[0].enabled, false);

    const resumed = await fetch(`${baseUrl}/api/rules/rule1/enable`, { method: 'POST', headers });
    assert.equal(resumed.status, 200);
    assert.equal(puts[1].enabled, true);

    // Neither touches the action.
    assert.deepEqual(puts[0].actions, [{ type: 'forward', value: ['dest@example.com'] }]);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: PUT /api/rules/catch-all edits the fallback rule safely', async (t) => {
  const puts = [];
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (method === 'PUT') {
        puts.push({ requestPath, body });
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);
    const headers = { 'Content-Type': 'application/json', Cookie: sessionCookie };

    // Pausing it touches nothing else: the configured action is handed straight back,
    // which is what keeps a Worker-backed catch-all intact.
    const paused = await fetch(`${baseUrl}/api/rules/catch-all`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(paused.status, 200);
    assert.equal(puts.length, 1);
    assert.match(puts[0].requestPath, /\/email\/routing\/rules\/catch_all$/);
    assert.equal(puts[0].body.enabled, false);
    assert.deepEqual(puts[0].body.actions, [
      { type: 'forward', value: ['catchall@example.com'] },
    ]);

    // Re-pointing it writes the canonical address and NEVER a different matcher: a
    // catch-all that stopped catching everything would blackhole mail in silence.
    const repointed = await fetch(`${baseUrl}/api/rules/catch-all`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        enabled: true,
        action: { type: 'forward', value: ['DEST@Example.com'] },
        matchers: [{ type: 'literal', field: 'to', value: 'sneaky@example.com' }],
      }),
    });
    assert.equal(repointed.status, 200);
    assert.deepEqual(puts[1].body.actions, [{ type: 'forward', value: ['dest@example.com'] }]);
    assert.deepEqual(puts[1].body.matchers, [{ type: 'all' }]);
    assert.equal(puts[1].body.enabled, true);

    const dropped = await fetch(`${baseUrl}/api/rules/catch-all`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ action: { type: 'drop' } }),
    });
    assert.equal(dropped.status, 200);
    assert.deepEqual(puts[2].body.actions, [{ type: 'drop' }]);
    assert.deepEqual(puts[2].body.matchers, [{ type: 'all' }]);

    // Same destination checks as an alias.
    const unknown = await fetch(`${baseUrl}/api/rules/catch-all`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ action: { type: 'forward', value: ['desconocido@example.com'] } }),
    });
    assert.equal(unknown.status, 400);
    assert.equal((await readJson(unknown)).code, ERROR_CODES.DEST_UNKNOWN);

    // An empty patch is a client bug, not a no-op write.
    const empty = await fetch(`${baseUrl}/api/rules/catch-all`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(empty.status, 400);
    assert.equal((await readJson(empty)).code, ERROR_CODES.VALIDATION_INVALID);

    // There is no way to delete it, and the generic rule routes still refuse it.
    const deleted = await fetch(`${baseUrl}/api/rules/catch-all`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(deleted.status, 400);
    assert.equal((await readJson(deleted)).code, CATCH_ALL_MUTATION_CODE);

    assert.equal(puts.length, 3, 'only the three valid edits may reach Cloudflare');
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: a malformed or oversized JSON body answers 4xx, not 500', async (t) => {
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);
    const headers = { 'Content-Type': 'application/json', Cookie: sessionCookie };

    // Truncated JSON: express.json throws before any route runs. It used to fall through
    // to the generic branch and answer 500, which reads like a panel bug.
    const malformed = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers,
      body: '{"localPart": "x"',
    });
    assert.equal(malformed.status, 400);
    assert.equal((await readJson(malformed)).code, ERROR_CODES.REQUEST_MALFORMED);

    // Over the 256 kb limit.
    const tooLarge = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ localPart: 'x'.repeat(300 * 1024), action: { type: 'forward', value: ['a@example.com'] } }),
    });
    assert.equal(tooLarge.status, 413);
    assert.equal((await readJson(tooLarge)).code, ERROR_CODES.REQUEST_TOO_LARGE);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: an async rejection without try/catch reaches the API error handler', async (t) => {
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/rules')) {
        throw new Error('fallo simulado en listado');
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
    });
    assert.equal(loginRes.status, 200);
    const sessionCookie = sessionCookieHeaderFromResponse(loginRes);

    const res = await fetch(`${baseUrl}/api/rules`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(res.status, 500);
    const data = await readJson(res);
    assert.equal(data.error, 'Internal server error');
    assert.equal(data.code, ERROR_CODES.SERVER_INTERNAL);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: a CloudflareApiError 401 is not exposed as 401 to the client', async (t) => {
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/addresses')) {
        throw new CloudflareApiError('mensaje_upstream_secreto', { status: 401, code: '9109' });
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
    });
    assert.equal(loginRes.status, 200);
    const sessionCookie = sessionCookieHeaderFromResponse(loginRes);

    const res = await fetch(`${baseUrl}/api/addresses`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(res.status, 502);
    const data = await readJson(res);
    assert.ok(typeof data.error === 'string');
    assert.ok(!data.error.includes('mensaje_upstream'));
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: an uppercase /API path does not bypass the /api middlewares', async (t) => {
  // Express matches routes case-insensitively by default, but the Cache-Control middleware,
  // the same-origin guard and the API error handler all test `req.path` against a lowercase
  // '/api/' prefix. Before `case sensitive routing`, GET /API/rules reached the handler with
  // all three skipped: a Cloudflare failure answered with its upstream status, the upstream
  // message and a full stack trace instead of the { error, code } envelope.
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/rules')) {
        throw new CloudflareApiError('mensaje_upstream_secreto', { status: 401, code: '9109' });
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
    });
    assert.equal(loginRes.status, 200);
    const sessionCookie = sessionCookieHeaderFromResponse(loginRes);

    // The lowercase route still behaves: the upstream 401 is normalized and the message
    // never travels. This is the baseline the uppercase variants must not undercut.
    {
      const res = await fetch(`${baseUrl}/api/rules`, { headers: { Cookie: sessionCookie } });
      assert.equal(res.status, 502);
      const body = await res.text();
      assert.ok(!body.includes('mensaje_upstream'));
    }

    for (const variant of ['/API/rules', '/Api/Rules', '/aPi/rules']) {
      const res = await fetch(`${baseUrl}${variant}`, { headers: { Cookie: sessionCookie } });
      const body = await res.text();
      assert.ok(
        !body.includes('mensaje_upstream'),
        `${variant} leaked the upstream Cloudflare message`,
      );
      assert.ok(
        !/at\s+\S+\s+\(.*node_modules/.test(body),
        `${variant} leaked a stack trace`,
      );
      assert.notEqual(res.status, 401, `${variant} answered a raw upstream 401`);
    }

    // A mutation on an uppercase path must not slip past the same-origin guard either.
    {
      const res = await fetch(`${baseUrl}/API/rules`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sessionCookie,
          Origin: 'http://evil.example',
          'Sec-Fetch-Site': 'cross-site',
        },
        body: JSON.stringify({ localPart: 'x', action: { type: 'drop' } }),
      });
      assert.notEqual(res.status, 200, 'a cross-origin POST to /API/rules was accepted');
    }
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: POST /api/addresses names a duplicate instead of the generic error', async (t) => {
  // Cloudflare rejects an address it already holds with a plain 4xx, which reached the user
  // as `cloudflare.generic` ("Could not complete the operation…") — true and useless, when
  // the actual answer is "it is already in your list". Diagnosed on the error branch only.
  const base = createMockCloudflareClient();
  let listCallsAfterFailure = 0;
  let postAttempted = false;
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/addresses') && method === 'POST') {
        postAttempted = true;
        throw new CloudflareApiError('mensaje_upstream_secreto', { status: 400, code: 'x' });
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      if (postAttempted && requestPath.includes('/email/routing/addresses')) {
        listCallsAfterFailure += 1;
        return [{ id: 'addr1', email: 'dest@example.com', verified: '2024-01-01T00:00:00Z' }];
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/addresses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ email: 'dest@example.com' }),
    });

    assert.equal(res.status, 400);
    const data = await readJson(res);
    assert.equal(data.code, ERROR_CODES.DEST_DUPLICATE);
    assert.deepEqual(data.params, { email: 'dest@example.com' });
    // The invariant still holds: no Cloudflare text reaches the client.
    assert.ok(!data.error.includes('mensaje_upstream'));
    assert.equal(listCallsAfterFailure, 1, 'the address list is checked exactly once');
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: POST /api/addresses stays generic when the address is genuinely new', async (t) => {
  // Same failure, but the address is NOT in the list, so there is no cause to name and the
  // original Cloudflare error must survive untouched rather than being mislabelled.
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/addresses') && method === 'POST') {
        throw new CloudflareApiError('mensaje_upstream_secreto', { status: 400, code: 'x' });
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/addresses')) {
        return [{ id: 'addr1', email: 'someone-else@example.com', verified: null }];
      }
      return base.fetchAllCloudflare(requestPath);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/addresses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ email: 'brand-new@example.com' }),
    });

    assert.equal(res.status, 400);
    const data = await readJson(res);
    assert.equal(data.code, ERROR_CODES.CLOUDFLARE_GENERIC);
    assert.ok(!data.error.includes('mensaje_upstream'));
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: POST /api/addresses rejects a malformed email before calling Cloudflare', async (t) => {
  const base = createMockCloudflareClient();
  let posts = 0;
  const cloudflareClient = {
    ...base,
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/addresses') && method === 'POST') {
        posts += 1;
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    for (const body of [{ email: 'not-an-email' }, { email: '' }, {}, { email: 42 }]) {
      const res = await fetch(`${baseUrl}/api/addresses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 400, JSON.stringify(body));
      const data = await readJson(res);
      assert.equal(data.code, ERROR_CODES.VALIDATION_INVALID);
      // Slugs, never zod's own English prose — the SPA translates by code.
      for (const issue of data.params.issues) {
        assert.match(issue.code, /^[a-z_]+\.[a-z_]+$/, JSON.stringify(issue));
      }
    }
    assert.equal(posts, 0, 'a malformed address must never reach Cloudflare');
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: DELETE /api/addresses/:id refuses a destination still used by a rule', async (t) => {
  let addressDeleteCalls = 0;
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/addresses') && method === 'DELETE') {
        addressDeleteCalls += 1;
        return { id: 'deleted' };
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/rules')) {
        return [{
          id: 'rule1',
          name: 'alias@example.com',
          enabled: true,
          matchers: [{ type: 'literal', field: 'to', value: 'alias@example.com' }],
          actions: [{ type: 'forward', value: ['dest@example.com'] }],
        }];
      }
      if (requestPath.includes('/email/routing/addresses')) {
        return [{
          id: 'addr1',
          email: 'dest@example.com',
          verified: true,
        }, {
          id: 'addr-free',
          email: 'free@example.com',
          verified: true,
        }];
      }
      return [];
    },
  };

  const env = {
    CF_ZONE_ID: 'zone_test_1',
    CF_ACCOUNT_ID: 'acct_test_1',
    DOMAIN: 'example.com',
    NODE_ENV: 'development',
  };

  const { app } = createTestApp(t, {
    env,
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });

  const { server, baseUrl } = await listen(app);

  try {
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const blocked = await fetch(`${baseUrl}/api/addresses/addr1`, {
      method: 'DELETE',
      headers: { Cookie: sessionCookie },
    });
    assert.equal(blocked.status, 400);
    const blockedBody = await readJson(blocked);
    assert.equal(blockedBody.code, ERROR_CODES.DEST_IN_USE);
    assert.equal(blockedBody.params.email, 'dest@example.com');
    assert.match(blockedBody.params.aliases, /alias@example.com/);
    assert.equal(addressDeleteCalls, 0);

    const free = await fetch(`${baseUrl}/api/addresses/addr-free`, {
      method: 'DELETE',
      headers: { Cookie: sessionCookie },
    });
    assert.equal(free.status, 200);
    assert.deepEqual(await readJson(free), { ok: true });
    assert.equal(addressDeleteCalls, 1);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: DELETE /api/addresses/:id fails explicitly when catch-all cannot be checked', async (t) => {
  let addressDeleteCalls = 0;
  const base = createMockCloudflareClient();
  const cloudflareClient = {
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/addresses') && method === 'DELETE') {
        addressDeleteCalls += 1;
        return { id: 'deleted' };
      }
      if (requestPath.endsWith('/email/routing/rules/catch_all') && method === 'GET') {
        throw new CloudflareApiError('upstream catch-all failure', { status: 500, code: 'x' });
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/addresses')) {
        return [{ id: 'addr-free', email: 'free@example.com', verified: true }];
      }
      if (requestPath.includes('/email/routing/rules')) {
        return [];
      }
      return [];
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const res = await fetch(`${baseUrl}/api/addresses/addr-free`, {
      method: 'DELETE',
      headers: { Cookie: sessionCookie },
    });
    assert.equal(res.status, 502);
    const data = await readJson(res);
    assert.equal(data.code, ERROR_CODES.DEST_USAGE_CHECK_FAILED);
    assert.equal(addressDeleteCalls, 0, 'must not DELETE when catch-all check fails');
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: DELETE /api/addresses/:id fails closed on a malformed catch-all', async (t) => {
  for (const catchAllBody of [null, {}]) {
    let addressDeleteCalls = 0;
    const base = createMockCloudflareClient();
    const cloudflareClient = {
      async fetchCloudflare(requestPath, method = 'GET', body = null) {
        if (requestPath.includes('/email/routing/addresses') && method === 'DELETE') {
          addressDeleteCalls += 1;
          return { id: 'deleted' };
        }
        if (requestPath.endsWith('/email/routing/rules/catch_all') && method === 'GET') {
          return catchAllBody;
        }
        return base.fetchCloudflare(requestPath, method, body);
      },
      async fetchAllCloudflare(requestPath) {
        if (requestPath.includes('/email/routing/addresses')) {
          return [{ id: 'addr-free', email: 'free@example.com', verified: true }];
        }
        if (requestPath.includes('/email/routing/rules')) {
          return [];
        }
        return [];
      },
    };

    const { app } = createTestApp(t, {
      env: { ...DIAGNOSTICS_ENV },
      cloudflareClient,
      sessionSecret: 'test-session-secret-32chars!!',
      credentialStore: createTestCredentialStore(),
    });
    const { server, baseUrl } = await listen(app);

    try {
      resetSessionEpochForTests();
      const sessionCookie = await loginAndGetCookie(baseUrl);

      const res = await fetch(`${baseUrl}/api/addresses/addr-free`, {
        method: 'DELETE',
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 502, `catch-all ${JSON.stringify(catchAllBody)} must fail closed`);
      const data = await readJson(res);
      assert.equal(data.code, ERROR_CODES.DEST_USAGE_CHECK_FAILED);
      assert.equal(addressDeleteCalls, 0, 'must not DELETE when catch-all is not scannable');
    } finally {
      resetSessionEpochForTests();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    }
  }
});

test('HTTP integration: same-origin guard blocks a mismatched Origin on mutations', async (t) => {
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    const blocked = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
        Origin: 'http://evil.test',
      },
      body: JSON.stringify({ localPart: 'x', action: { type: 'forward', value: ['dest@example.com'] } }),
    });
    assert.equal(blocked.status, 403);
    const blockedBody = await readJson(blocked);
    assert.equal(blockedBody.code, ERROR_CODES.CSRF_BLOCKED);

    // curl-style: no Origin and no Sec-Fetch-Site still works.
    const allowed = await fetch(`${baseUrl}/api/addresses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
      },
      body: JSON.stringify({ email: 'new@example.com' }),
    });
    assert.equal(allowed.status, 200);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: same-origin guard covers /api/login and /api/logout', async (t) => {
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    const blockedLogin = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://evil.test',
      },
      body: JSON.stringify({ username: 'testuser', password: 'test-secret-pass' }),
    });
    assert.equal(blockedLogin.status, 403);
    assert.equal((await readJson(blockedLogin)).code, ERROR_CODES.CSRF_BLOCKED);

    const sessionCookie = await loginAndGetCookie(baseUrl);
    const blockedLogout = await fetch(`${baseUrl}/api/logout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
        Origin: 'http://evil.test',
      },
    });
    assert.equal(blockedLogout.status, 403);
    assert.equal((await readJson(blockedLogout)).code, ERROR_CODES.CSRF_BLOCKED);

    // Cookie still valid: the CSRF block must not have revoked anything.
    const me = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: sessionCookie } });
    assert.equal(me.status, 200);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: same-origin guard blocks same-site Sec-Fetch-Site with a mismatched Origin', async (t) => {
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);
    const host = new URL(baseUrl).host;

    const blockedPost = await fetch(`${baseUrl}/api/rules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
        'Sec-Fetch-Site': 'same-site',
        Origin: 'http://evil.test',
      },
      body: JSON.stringify({ localPart: 'x', action: { type: 'forward', value: ['dest@example.com'] } }),
    });
    assert.equal(blockedPost.status, 403);
    assert.equal((await readJson(blockedPost)).code, ERROR_CODES.CSRF_BLOCKED);

    const blockedDelete = await fetch(`${baseUrl}/api/rules/rule1`, {
      method: 'DELETE',
      headers: {
        Cookie: sessionCookie,
        'Sec-Fetch-Site': 'same-site',
        Origin: 'http://evil.test',
      },
    });
    assert.equal(blockedDelete.status, 403);
    assert.equal((await readJson(blockedDelete)).code, ERROR_CODES.CSRF_BLOCKED);

    // same-site without Origin must also fail closed (cannot skip the Origin check).
    const blockedNoOrigin = await fetch(`${baseUrl}/api/rules/rule1`, {
      method: 'DELETE',
      headers: {
        Cookie: sessionCookie,
        'Sec-Fetch-Site': 'same-site',
      },
    });
    assert.equal(blockedNoOrigin.status, 403);
    assert.equal((await readJson(blockedNoOrigin)).code, ERROR_CODES.CSRF_BLOCKED);

    // Legitimate SPA traffic still passes.
    const sameOrigin = await fetch(`${baseUrl}/api/addresses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
        'Sec-Fetch-Site': 'same-origin',
        Origin: `http://${host}`,
      },
      body: JSON.stringify({ email: 'spa@example.com' }),
    });
    assert.equal(sameOrigin.status, 200);

    // curl-style: no Origin and no Sec-Fetch-Site still works.
    const curlStyle = await fetch(`${baseUrl}/api/addresses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
      },
      body: JSON.stringify({ email: 'curl@example.com' }),
    });
    assert.equal(curlStyle.status, 200);
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: DELETE /api/addresses/:id separates "already gone" from "cannot verify"', async (t) => {
  let addressDeleteCalls = 0;
  const base = createMockCloudflareClient();
  // The address listing is what tells the two cases apart, so it is swapped per request.
  let addressListing = [{ id: 'addr-known', email: 'known@example.com', verified: true }];
  let rulesListing = [];
  const cloudflareClient = {
    async fetchCloudflare(requestPath, method = 'GET', body = null) {
      if (requestPath.includes('/email/routing/addresses') && method === 'DELETE') {
        addressDeleteCalls += 1;
        return { id: 'deleted' };
      }
      return base.fetchCloudflare(requestPath, method, body);
    },
    async fetchAllCloudflare(requestPath) {
      if (requestPath.includes('/email/routing/addresses')) {
        return addressListing;
      }
      if (requestPath.includes('/email/routing/rules')) {
        return rulesListing;
      }
      return [];
    },
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient,
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: createTestCredentialStore(),
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const sessionCookie = await loginAndGetCookie(baseUrl);

    {
      // The listing succeeded and the id is not in it: the destination is already gone
      // (another tab, or Cloudflare's own panel). 502 "try again later" was misleading —
      // retrying can never resolve it.
      const res = await fetch(`${baseUrl}/api/addresses/addr-missing`, {
        method: 'DELETE',
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 404);
      assert.equal((await readJson(res)).code, ERROR_CODES.DEST_NOT_FOUND);
      assert.equal(addressDeleteCalls, 0);
    }

    {
      // The address exists but carries no usable email: the usage scan cannot run, so the
      // route still fails closed with 502 rather than deleting blindly.
      addressListing = [{ id: 'addr-known', email: '   ', verified: true }];
      const res = await fetch(`${baseUrl}/api/addresses/addr-known`, {
        method: 'DELETE',
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 502);
      assert.equal((await readJson(res)).code, ERROR_CODES.DEST_USAGE_CHECK_FAILED);
      assert.equal(addressDeleteCalls, 0, 'must not DELETE when the destination email cannot be resolved');
    }

    {
      // A listing that is not a list at all means the check could not run either.
      addressListing = null;
      const res = await fetch(`${baseUrl}/api/addresses/addr-known`, {
        method: 'DELETE',
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 502);
      assert.equal((await readJson(res)).code, ERROR_CODES.DEST_USAGE_CHECK_FAILED);
      assert.equal(addressDeleteCalls, 0);
    }

    {
      // Same fail-closed for a rules listing that is not a list: treating it as [] would
      // skip every alias and look like the destination was unused.
      addressListing = [{ id: 'addr-known', email: 'known@example.com', verified: true }];
      rulesListing = null;
      const res = await fetch(`${baseUrl}/api/addresses/addr-known`, {
        method: 'DELETE',
        headers: { Cookie: sessionCookie },
      });
      assert.equal(res.status, 502);
      assert.equal((await readJson(res)).code, ERROR_CODES.DEST_USAGE_CHECK_FAILED);
      assert.equal(addressDeleteCalls, 0);
    }
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

/**
 * Setup wizard and password change, end to end and against the REAL credential store:
 * this is the one place where the on-disk record and scrypt are exercised through HTTP.
 */

test('HTTP integration: the setup wizard claims the panel exactly once', async (t) => {
  const dataDir = tempDataDir(t);
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    dataDir,
  });

  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    {
      const res = await fetch(`${baseUrl}/api/me`);
      assert.equal(res.status, 401);
      assert.equal((await readJson(res)).code, ERROR_CODES.AUTH_SETUP_REQUIRED);
    }

    {
      // Confirmation that does not match: rejected before anything is written.
      const res = await fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'kn',
          password: SETUP_PASSWORD,
          passwordConfirm: `${SETUP_PASSWORD}!`,
        }),
      });
      assert.equal(res.status, 400);
      const data = await readJson(res);
      assert.equal(data.code, ERROR_CODES.VALIDATION_INVALID);
      assert.deepEqual(data.params.issues, [
        { field: 'passwordConfirm', code: 'password.mismatch' },
      ]);
      assert.equal(fs.existsSync(path.join(dataDir, 'auth.json')), false);
    }

    {
      const res = await fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'kn', password: 'short', passwordConfirm: 'short' }),
      });
      assert.equal(res.status, 400);
      assert.deepEqual((await readJson(res)).params.issues, [
        { field: 'password', code: 'password.too_short' },
      ]);
    }

    let sessionCookie = '';
    {
      const res = await fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'kn',
          password: SETUP_PASSWORD,
          passwordConfirm: SETUP_PASSWORD,
        }),
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await readJson(res), { success: true });
      // Signed in straight away: no trip through the login screen.
      sessionCookie = sessionCookieHeaderFromResponse(res);
    }

    {
      const res = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: sessionCookie } });
      assert.equal(res.status, 200);
      assert.deepEqual(await readJson(res), { rootDomain: 'example.com', username: 'kn' });
    }

    {
      // The window closes for good: a second wizard cannot take the panel over.
      const res = await fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'attacker',
          password: SETUP_PASSWORD,
          passwordConfirm: SETUP_PASSWORD,
        }),
      });
      assert.equal(res.status, 409);
      assert.equal((await readJson(res)).code, ERROR_CODES.SETUP_ALREADY_DONE);
    }

    {
      const res = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'kn', password: SETUP_PASSWORD }),
      });
      assert.equal(res.status, 200);
    }

    {
      const res = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'kn', password: 'not-the-password' }),
      });
      assert.equal(res.status, 401);
      assert.equal((await readJson(res)).code, ERROR_CODES.AUTH_INVALID_CREDENTIALS);
    }
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

/**
 * POST /api/setup with an explicit Host header. `fetch` (undici) silently replaces Host with
 * the URL's, so the DNS-rebinding cases go through node:http.
 */
function postSetupWithHost(baseUrl, host, body) {
  const url = new URL('/api/setup', baseUrl);
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method: 'POST',
      headers: {
        Host: host,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        // What a browser sends on a rebinding page: same origin as the forged host.
        Origin: `http://${host}`,
        'Sec-Fetch-Site': 'same-origin',
      },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

test('HTTP integration: only a local or allow-listed host can run the setup wizard', async (t) => {
  const dataDir = tempDataDir(t);
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (message) => warnings.push(String(message));
  t.after(() => { console.warn = originalWarn; });

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV, VUZON_ALLOWED_HOSTS: 'panel.example.net' },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    dataDir,
  });
  const { server, baseUrl } = await listen(app);
  const body = { username: 'kn', password: SETUP_PASSWORD, passwordConfirm: SETUP_PASSWORD };

  try {
    resetSessionEpochForTests();

    // A DNS-rebinding page: its own host name, re-pointed at the panel. Refused, nothing written.
    const refused = await postSetupWithHost(baseUrl, 'rebind.attacker.example:8001', body);
    assert.equal(refused.status, 403);
    assert.equal(refused.json?.code, ERROR_CODES.SETUP_HOST_NOT_ALLOWED);
    assert.equal(fs.existsSync(path.join(dataDir, 'auth.json')), false);
    assert.ok(warnings.some((message) => message.includes('"rebind.attacker.example"')));

    // The allow-listed name (and, by extension, every local one) claims it as before.
    const claimed = await postSetupWithHost(baseUrl, 'panel.example.net', body);
    assert.equal(claimed.status, 200);
    assert.equal(fs.existsSync(path.join(dataDir, 'auth.json')), true);

    // Once configured, every host gets the same 409: the guard reveals nothing more.
    const after = await postSetupWithHost(baseUrl, 'rebind.attacker.example', body);
    assert.equal(after.status, 409);
    assert.equal(after.json?.code, ERROR_CODES.SETUP_ALREADY_DONE);
  } finally {
    server.close();
  }
});

test('HTTP integration: concurrent setup claims yield exactly one 200', async (t) => {
  const dataDir = tempDataDir(t);
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    dataDir,
  });

  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    const [ownerRes, attackerRes] = await Promise.all([
      fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'owner',
          password: SETUP_PASSWORD,
          passwordConfirm: SETUP_PASSWORD,
        }),
      }),
      fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'attacker',
          password: SETUP_PASSWORD,
          passwordConfirm: SETUP_PASSWORD,
        }),
      }),
    ]);

    const statuses = [ownerRes.status, attackerRes.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const winnerRes = ownerRes.status === 200 ? ownerRes : attackerRes;
    const loserRes = ownerRes.status === 409 ? ownerRes : attackerRes;
    assert.equal((await readJson(loserRes)).code, ERROR_CODES.SETUP_ALREADY_DONE);
    assert.deepEqual(await readJson(winnerRes), { success: true });

    const winnerCookie = sessionCookieHeaderFromResponse(winnerRes);
    {
      const res = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: winnerCookie } });
      assert.equal(res.status, 200);
    }

    // Whichever username landed on disk is the only one that can log in.
    const ownerLogin = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'owner', password: SETUP_PASSWORD }),
    });
    const attackerLogin = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'attacker', password: SETUP_PASSWORD }),
    });
    const loginStatuses = [ownerLogin.status, attackerLogin.status].sort();
    assert.deepEqual(loginStatuses, [200, 401]);

    {
      const res = await fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'latecomer',
          password: SETUP_PASSWORD,
          passwordConfirm: SETUP_PASSWORD,
        }),
      });
      assert.equal(res.status, 409);
      assert.equal((await readJson(res)).code, ERROR_CODES.SETUP_ALREADY_DONE);
    }
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: re-running the setup after an auth.json reset revokes old cookies', async (t) => {
  // credential-store.js documents deleting auth.json as the way to recover a lost password.
  // `session-secret` and `session-epoch` are separate files that survive that deletion, so a
  // cookie captured before the reset stayed signed with the same key and passed
  // isSessionIssuanceValid — the panel got new credentials while the old session kept
  // working for the rest of its 7-day maxAge.
  const dataDir = tempDataDir(t);
  const authFile = path.join(dataDir, 'auth.json');

  let stolenCookie;
  {
    const { app } = createTestApp(t, {
      env: { ...DIAGNOSTICS_ENV },
      cloudflareClient: createMockCloudflareClient(),
      dataDir,
    });
    const { server, baseUrl } = await listen(app);

    try {
      resetSessionEpochForTests();

      const res = await fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'kn',
          password: SETUP_PASSWORD,
          passwordConfirm: SETUP_PASSWORD,
        }),
      });
      assert.equal(res.status, 200);
      stolenCookie = sessionCookieHeaderFromResponse(res);

      const me = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: stolenCookie } });
      assert.equal(me.status, 200, 'the cookie should work before the reset');
    } finally {
      await new Promise((resolve) => {
        server.close(resolve);
      });
    }
  }

  // The operator forgets the password and follows the documented recovery path.
  fs.rmSync(authFile);

  {
    // Same data directory, so the signing key and the revocation mark are the real ones.
    const { app } = createTestApp(t, {
      env: { ...DIAGNOSTICS_ENV },
      cloudflareClient: createMockCloudflareClient(),
      dataDir,
    });
    const { server, baseUrl } = await listen(app);

    try {
      const res = await fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'kn',
          password: `${SETUP_PASSWORD}-v2`,
          passwordConfirm: `${SETUP_PASSWORD}-v2`,
        }),
      });
      assert.equal(res.status, 200);
      const freshCookie = sessionCookieHeaderFromResponse(res);

      const stolen = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: stolenCookie } });
      assert.equal(stolen.status, 401, 'the pre-reset cookie must not survive the new claim');

      const fresh = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: freshCookie } });
      assert.equal(fresh.status, 200, 'the caller who ran the wizard stays signed in');
    } finally {
      resetSessionEpochForTests();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    }
  }
});

/** A promise plus the function that settles it, to pause a store call mid-flight. */
function gate() {
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  return { opened, open };
}

function changePassword(baseUrl, cookie, currentPassword, newPassword) {
  return fetch(`${baseUrl}/api/account/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ currentPassword, newPassword, newPasswordConfirm: newPassword }),
  });
}

test('HTTP integration: a login whose check straddles a password change gets no session', async (t) => {
  const store = createTestCredentialStore({ username: 'kn', password: SETUP_PASSWORD });
  const loginPaused = gate();
  const loginEntered = gate();
  const verify = store.verify.bind(store);
  let pauseNextLogin = false;
  store.verify = async (credentials) => {
    const result = await verify(credentials);
    if (pauseNextLogin) {
      // The old password checks out, then the KDF "takes" until the change has landed.
      pauseNextLogin = false;
      loginEntered.open();
      await loginPaused.opened;
    }
    return result;
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: store,
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const ownCookie = await loginAndGetCookie(baseUrl, 'kn', SETUP_PASSWORD);

    pauseNextLogin = true;
    const racingLogin = fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'kn', password: SETUP_PASSWORD }),
    });
    await loginEntered.opened;

    const changed = await changePassword(baseUrl, ownCookie, SETUP_PASSWORD, 'another-long-password');
    assert.equal(changed.status, 200);

    loginPaused.open();
    const res = await racingLogin;
    assert.equal(res.status, 401);
    assert.equal((await readJson(res)).code, ERROR_CODES.AUTH_INVALID_CREDENTIALS);
    assert.deepEqual(res.headers.getSetCookie(), []);
  } finally {
    server.close();
  }
});

test('HTTP integration: a login that finishes while the new password is being stored is revoked', async (t) => {
  const store = createTestCredentialStore({ username: 'kn', password: SETUP_PASSWORD });
  const updatePaused = gate();
  const updateEntered = gate();
  const updatePassword = store.updatePassword.bind(store);
  store.updatePassword = async (password) => {
    // The change has already moved the revocation mark; the new hash is not live yet.
    updateEntered.open();
    await updatePaused.opened;
    return updatePassword(password);
  };

  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    credentialStore: store,
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();
    const ownCookie = await loginAndGetCookie(baseUrl, 'kn', SETUP_PASSWORD);

    const change = changePassword(baseUrl, ownCookie, SETUP_PASSWORD, 'another-long-password');
    await updateEntered.opened;
    // The old password still verifies, and its stamp lands above the first mark.
    const racingCookie = await loginAndGetCookie(baseUrl, 'kn', SETUP_PASSWORD);

    updatePaused.open();
    const changed = await change;
    assert.equal(changed.status, 200);
    const callerCookie = sessionCookieHeaderFromResponse(changed);

    const racing = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: racingCookie } });
    assert.equal(racing.status, 401, 'the session from the old password must not survive the change');
    const caller = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: callerCookie } });
    assert.equal(caller.status, 200, 'the caller stays signed in');
  } finally {
    server.close();
  }
});

test('HTTP integration: changing the password revokes every other session', async (t) => {
  const dataDir = tempDataDir(t);
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    dataDir,
  });

  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    {
      const res = await fetch(`${baseUrl}/api/account/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: SETUP_PASSWORD,
          newPassword: 'another-long-password',
          newPasswordConfirm: 'another-long-password',
        }),
      });
      assert.equal(res.status, 401, 'the route is guarded before the panel even exists');
    }

    const setupRes = await fetch(`${baseUrl}/api/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'kn',
        password: SETUP_PASSWORD,
        passwordConfirm: SETUP_PASSWORD,
      }),
    });
    assert.equal(setupRes.status, 200);
    const ownCookie = sessionCookieHeaderFromResponse(setupRes);
    // A second browser (or a copied cookie): it must not survive the change.
    const otherCookie = await loginAndGetCookie(baseUrl, 'kn', SETUP_PASSWORD);

    {
      const res = await fetch(`${baseUrl}/api/account/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownCookie },
        body: JSON.stringify({
          currentPassword: 'not-the-current-one',
          newPassword: 'another-long-password',
          newPasswordConfirm: 'another-long-password',
        }),
      });
      assert.equal(res.status, 400);
      assert.equal((await readJson(res)).code, ERROR_CODES.AUTH_CURRENT_PASSWORD_INVALID);
    }

    let rotatedCookie = '';
    {
      const res = await fetch(`${baseUrl}/api/account/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownCookie },
        body: JSON.stringify({
          currentPassword: SETUP_PASSWORD,
          newPassword: 'another-long-password',
          newPasswordConfirm: 'another-long-password',
        }),
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await readJson(res), { success: true });
      rotatedCookie = sessionCookieHeaderFromResponse(res);
    }

    {
      // The caller stays signed in: the response re-stamps their session.
      const res = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: rotatedCookie } });
      assert.equal(res.status, 200);
    }

    {
      const res = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: otherCookie } });
      assert.equal(res.status, 401, 'every other session must be dropped by a password change');
    }

    {
      const res = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'kn', password: SETUP_PASSWORD }),
      });
      assert.equal(res.status, 401, 'the old password must stop working');
    }

    {
      const res = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'kn', password: 'another-long-password' }),
      });
      assert.equal(res.status, 200);
    }
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: a failed epoch write does not persist the new password', async (t) => {
  // Revoke-then-save: if writing session-epoch fails (full or read-only volume), auth.json
  // must still hold the old hash. The previous order saved first, so a 500 left stolen
  // cookies valid against the NEW password.
  const dataDir = tempDataDir(t);
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    dataDir,
  });
  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    const setupRes = await fetch(`${baseUrl}/api/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'kn',
        password: SETUP_PASSWORD,
        passwordConfirm: SETUP_PASSWORD,
      }),
    });
    assert.equal(setupRes.status, 200);
    const cookie = sessionCookieHeaderFromResponse(setupRes);
    const hashBefore = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'auth.json'), 'utf8'),
    ).password.hash;

    fs.chmodSync(dataDir, 0o555);
    try {
      const res = await fetch(`${baseUrl}/api/account/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          currentPassword: SETUP_PASSWORD,
          newPassword: 'another-long-password',
          newPasswordConfirm: 'another-long-password',
        }),
      });
      assert.equal(res.status, 500);
      const hashAfter = JSON.parse(
        fs.readFileSync(path.join(dataDir, 'auth.json'), 'utf8'),
      ).password.hash;
      assert.equal(hashAfter, hashBefore, 'the password must not change if revocation did not persist');
    } finally {
      fs.chmodSync(dataDir, 0o700);
    }

    const login = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'kn', password: SETUP_PASSWORD }),
    });
    assert.equal(login.status, 200, 'the previous password must still work');
  } finally {
    try {
      fs.chmodSync(dataDir, 0o700);
    } catch {
      // already restored
    }
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: password-change revocation survives a process restart', async (t) => {
  // The epoch mark used to live only in memory: a restart set it back to 0 and every
  // cookie issued before the change became valid again. It is now under the data dir.
  const dataDir = tempDataDir(t);
  const shared = {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    dataDir,
  };

  const { app: app1 } = createTestApp(t, shared);
  const { server: server1, baseUrl: base1 } = await listen(app1);

  let stolenCookie;
  try {
    const setupRes = await fetch(`${base1}/api/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'kn',
        password: SETUP_PASSWORD,
        passwordConfirm: SETUP_PASSWORD,
      }),
    });
    assert.equal(setupRes.status, 200);
    const ownCookie = sessionCookieHeaderFromResponse(setupRes);
    stolenCookie = await loginAndGetCookie(base1, 'kn', SETUP_PASSWORD);

    const changeRes = await fetch(`${base1}/api/account/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownCookie },
      body: JSON.stringify({
        currentPassword: SETUP_PASSWORD,
        newPassword: 'another-long-password',
        newPasswordConfirm: 'another-long-password',
      }),
    });
    assert.equal(changeRes.status, 200);
    assert.ok(fs.existsSync(path.join(dataDir, 'session-epoch')));
  } finally {
    // Do NOT reset the epoch here: the second createApp must reload it from disk.
    await new Promise((resolve) => {
      server1.close(resolve);
    });
  }

  const { app: app2 } = createTestApp(t, shared);
  const { server: server2, baseUrl: base2 } = await listen(app2);
  try {
    const res = await fetch(`${base2}/api/me`, { headers: { Cookie: stolenCookie } });
    assert.equal(res.status, 401, 'a stolen cookie must stay dead after the process restarts');
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server2.close(resolve);
    });
  }
});

test('HTTP integration: changing the username revokes every other session', async (t) => {
  const dataDir = tempDataDir(t);
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    dataDir,
  });

  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    {
      const res = await fetch(`${baseUrl}/api/account/username`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newUsername: 'owner',
          currentPassword: SETUP_PASSWORD,
        }),
      });
      assert.equal(res.status, 401, 'the route is guarded before the panel even exists');
    }

    const setupRes = await fetch(`${baseUrl}/api/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'kn',
        password: SETUP_PASSWORD,
        passwordConfirm: SETUP_PASSWORD,
      }),
    });
    assert.equal(setupRes.status, 200);
    const ownCookie = sessionCookieHeaderFromResponse(setupRes);
    const otherCookie = await loginAndGetCookie(baseUrl, 'kn', SETUP_PASSWORD);

    const passwordBefore = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'auth.json'), 'utf8'),
    ).password;

    {
      const res = await fetch(`${baseUrl}/api/account/username`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownCookie },
        body: JSON.stringify({
          newUsername: 'owner',
          currentPassword: 'not-the-current-one',
        }),
      });
      assert.equal(res.status, 400);
      assert.equal((await readJson(res)).code, ERROR_CODES.AUTH_CURRENT_PASSWORD_INVALID);
    }

    let rotatedCookie = '';
    {
      const res = await fetch(`${baseUrl}/api/account/username`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: ownCookie },
        body: JSON.stringify({
          newUsername: 'owner',
          currentPassword: SETUP_PASSWORD,
        }),
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await readJson(res), { success: true });
      rotatedCookie = sessionCookieHeaderFromResponse(res);
    }

    const passwordAfter = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'auth.json'), 'utf8'),
    ).password;
    assert.equal(passwordAfter.salt, passwordBefore.salt);
    assert.equal(passwordAfter.hash, passwordBefore.hash);

    {
      const res = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: rotatedCookie } });
      assert.equal(res.status, 200);
    }

    {
      const res = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: otherCookie } });
      assert.equal(res.status, 401, 'every other session must be dropped by a username change');
    }

    {
      const res = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'kn', password: SETUP_PASSWORD }),
      });
      assert.equal(res.status, 401, 'the old username must stop working');
    }

    {
      const res = await fetch(`${baseUrl}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'owner', password: SETUP_PASSWORD }),
      });
      assert.equal(res.status, 200);
    }

    {
      // Same name after trim: idempotent, and must not rotate the caller's cookie away.
      const res = await fetch(`${baseUrl}/api/account/username`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: rotatedCookie },
        body: JSON.stringify({
          newUsername: 'owner',
          currentPassword: SETUP_PASSWORD,
        }),
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await readJson(res), { success: true });
      const resMe = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: rotatedCookie } });
      assert.equal(resMe.status, 200);
    }

    {
      // The no-op path must still run the KDF. Answering 200 before verifying turned the
      // route into an unlimited username oracle: `skipSuccessfulRequests` on the limiter
      // means a 200 costs no quota either, so names could be probed for free.
      const res = await fetch(`${baseUrl}/api/account/username`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: rotatedCookie },
        body: JSON.stringify({
          newUsername: 'owner',
          currentPassword: 'not-the-current-one',
        }),
      });
      assert.equal(res.status, 400);
      assert.equal((await readJson(res)).code, ERROR_CODES.AUTH_CURRENT_PASSWORD_INVALID);
    }
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

test('HTTP integration: the setup and account routes are covered by the same-origin guard', async (t) => {
  const dataDir = tempDataDir(t);
  const { app } = createTestApp(t, {
    env: { ...DIAGNOSTICS_ENV },
    cloudflareClient: createMockCloudflareClient(),
    sessionSecret: 'test-session-secret-32chars!!',
    dataDir,
  });

  const { server, baseUrl } = await listen(app);

  try {
    resetSessionEpochForTests();

    {
      const res = await fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
          'Sec-Fetch-Site': 'cross-site',
        },
        body: JSON.stringify({
          username: 'kn',
          password: SETUP_PASSWORD,
          passwordConfirm: SETUP_PASSWORD,
        }),
      });
      assert.equal(res.status, 403);
      assert.equal((await readJson(res)).code, ERROR_CODES.CSRF_BLOCKED);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    }

    const setupRes = await fetch(`${baseUrl}/api/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'kn',
        password: SETUP_PASSWORD,
        passwordConfirm: SETUP_PASSWORD,
      }),
    });
    assert.equal(setupRes.status, 200);
    const cookie = sessionCookieHeaderFromResponse(setupRes);

    for (const routePath of ['/api/account/password', '/api/account/username']) {
      const res = await fetch(`${baseUrl}${routePath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
          Origin: 'https://evil.example',
          'Sec-Fetch-Site': 'cross-site',
        },
        body: JSON.stringify(
          routePath.endsWith('password')
            ? {
              currentPassword: SETUP_PASSWORD,
              newPassword: 'another-long-password',
              newPasswordConfirm: 'another-long-password',
            }
            : {
              newUsername: 'owner',
              currentPassword: SETUP_PASSWORD,
            },
        ),
      });
      assert.equal(res.status, 403, routePath);
      assert.equal((await readJson(res)).code, ERROR_CODES.CSRF_BLOCKED);
    }
  } finally {
    resetSessionEpochForTests();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});
