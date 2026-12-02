import fs from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from 'vitest';
import { isVerifiedStatus } from './verification';

// The table ships with @vuzon/core, which implements the same predicate on the server.
const casesPath = createRequire(import.meta.url).resolve('@vuzon/core/verified-status-cases.json');

test('verified status: client matches the shared case table', () => {
  const cases = JSON.parse(fs.readFileSync(casesPath, 'utf8')) as Array<{
    value: unknown;
    verified: boolean;
    why: string;
  }>;

  expect(cases.length).toBeGreaterThan(0);

  for (const { value, verified, why } of cases) {
    expect(isVerifiedStatus(value), why).toBe(verified);
  }
});
