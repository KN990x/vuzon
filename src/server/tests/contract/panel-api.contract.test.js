import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runPanelApiContract } from '@vuzon/core/contract/panel-api';
import { createApp } from '../../bootstrap/create-app.js';

const USERNAME = 'contract-user';
const PASSWORD = 'contract-password-long-enough';
const passThrough = (_req, _res, next) => next();

function inMemoryCredentialStore() {
  let record = { username: USERNAME, password: PASSWORD };
  return {
    isConfigured: () => true,
    getGeneration: () => 0,
    getUsername: () => record.username,
    async save(next) {
      record = { ...next };
    },
    async updatePassword(password) {
      record = { ...record, password };
    },
    async updateUsername(username) {
      record = { ...record, username };
    },
    async verify({ username, password }) {
      return username === record.username && password === record.password;
    },
  };
}

/**
 * The self-hosted host of the panel API: the real Express app over HTTP, logged in, with
 * the fake Cloudflare behind the real client. Limiters are disabled — they are not part of
 * the contract and have their own tests.
 */
async function createExpressHarness({ cloudflare }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vuzon-contract-'));
  const { app } = createApp({
    env: {
      CF_ACCOUNT_ID: cloudflare.accountId,
      CF_ZONE_ID: cloudflare.zoneId,
      DOMAIN: cloudflare.domain,
      NODE_ENV: 'development',
    },
    cloudflareClient: cloudflare.client,
    dataDir,
    sessionSecret: 'contract-session-secret-32-chars!!',
    credentialStore: inMemoryCredentialStore(),
    loginLimiter: passThrough,
    logoutLimiter: passThrough,
    setupLimiter: passThrough,
    credentialVerifyLimiter: passThrough,
    apiLimiter: passThrough,
    pagesLimiter: passThrough,
  });

  const server = http.createServer(app);
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const login = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  });
  assert.equal(login.status, 200, 'contract harness could not log in');
  const cookie = login.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ');

  return {
    async request(method, requestPath, body) {
      const res = await fetch(`${baseUrl}/api${requestPath}`, {
        method,
        headers: {
          Cookie: cookie,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        // Non-JSON stays null; the contract asserts on the JSON envelope.
      }
      return { status: res.status, body: parsed };
    },
    async close() {
      await new Promise((resolve) => {
        server.close(resolve);
      });
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

runPanelApiContract({
  test,
  assert,
  createHarness: createExpressHarness,
  prefix: 'panel API contract (Express)',
});
