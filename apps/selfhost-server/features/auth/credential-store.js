import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { timingSafeStringEqual } from './safe-string-equal.js';
import { writeFileAtomically } from '../../platform/storage/atomic-file.js';

/**
 * The panel's own credentials, on disk.
 *
 * Until v2 they lived in `.env` as `AUTH_USER` / `AUTH_PASS`: readable by anyone with
 * access to the host or to `docker inspect`, impossible to change without editing a file
 * and restarting. Now the first visit runs a setup wizard and this module keeps the result
 * as a scrypt hash inside the data directory.
 *
 * scrypt comes from `node:crypto`: argon2/bcrypt would add a native dependency and
 * complicate the multi-arch image built by GitHub Actions, for a single-user homelab panel
 * whose login is already rate limited.
 */

const scrypt = promisify(crypto.scrypt);

const AUTH_FILE_NAME = 'auth.json';
const RECORD_VERSION = 1;


/**
 * Current KDF parameters. They are written into the record, so raising them later only
 * affects passwords saved from then on — an existing `auth.json` keeps verifying with the
 * parameters it was created with instead of locking the user out.
 *
 * N=2^15, r=8, p=3 is one of OWASP's configurations equivalent to its N=2^17, p=1 minimum.
 * The cost goes into `p` rather than `N` on purpose: Node runs the lanes one after another,
 * so memory stays at 32 MiB per attempt. The KDF has no global concurrency cap (the login
 * limiter is per IP), and 128 MiB per attempt would let a burst of parallel sign-ins from a
 * few addresses exhaust a Raspberry Pi. About 0.3 s per attempt on a small x86 box.
 */
const SCRYPT_PARAMS = Object.freeze({
  algo: 'scrypt',
  N: 2 ** 15,
  r: 8,
  p: 3,
  keylen: 64,
});

const SALT_BYTES = 16;

/**
 * Node throws when `128 * N * r` exceeds `maxmem`, and the default (32 MiB) sits exactly on
 * the boundary for the parameters above. Derive it instead of hard-coding a number that a
 * future parameter bump would silently break.
 * @param {{ N: number, r: number }} params
 */
function maxmemFor({ N, r }) {
  return 128 * N * r * 2;
}

/**
 * Bounds on the KDF parameters read back from `auth.json`. They travel in the file so they can
 * be raised without a migration, which also means a tampered or corrupted file could ask for
 * an N that allocates gigabytes on every sign-in attempt. Generous on purpose (16× today's
 * cost): a file outside them is refused like any other unreadable record.
 */
const MAX_SCRYPT_MEMORY_BYTES = 512 * 1024 * 1024;

const passwordRecordSchema = z.object({
  algo: z.literal('scrypt'),
  N: z.number().int().min(2 ** 10).max(2 ** 20).refine((n) => (n & (n - 1)) === 0, 'N must be a power of two'),
  r: z.number().int().min(1).max(32),
  p: z.number().int().min(1).max(16),
  keylen: z.number().int().min(16).max(128),
  salt: z.string().min(1),
  hash: z.string().min(1),
}).refine((params) => maxmemFor(params) <= MAX_SCRYPT_MEMORY_BYTES, 'scrypt parameters need too much memory');

const authRecordSchema = z.object({
  version: z.literal(RECORD_VERSION),
  username: z.string().trim().min(1),
  password: passwordRecordSchema,
  updatedAt: z.string().optional(),
});

/**
 * Record used when there is nothing to compare against (no credentials yet, or an unknown
 * username). Verifying against it costs the same as a real check, so response time does not
 * reveal whether the username exists.
 */
const DECOY_RECORD = Object.freeze({
  ...SCRYPT_PARAMS,
  salt: Buffer.alloc(SALT_BYTES).toString('base64'),
  hash: Buffer.alloc(SCRYPT_PARAMS.keylen).toString('base64'),
});

/**
 * @param {string} password
 * @param {{ N: number, r: number, p: number, keylen: number, salt: string }} params
 * @returns {Promise<Buffer>}
 */
async function deriveKey(password, params) {
  return scrypt(password, Buffer.from(params.salt, 'base64'), params.keylen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: maxmemFor(params),
  });
}

/**
 * @param {string} password
 * @returns {Promise<z.infer<typeof passwordRecordSchema>>}
 */
async function hashPassword(password) {
  const salt = crypto.randomBytes(SALT_BYTES).toString('base64');
  const params = { ...SCRYPT_PARAMS, salt };
  const derived = await deriveKey(password, params);
  return { ...params, hash: derived.toString('base64') };
}

/**
 * @param {string} password
 * @param {z.infer<typeof passwordRecordSchema>} record
 * @returns {Promise<boolean>}
 */
async function verifyPassword(password, record) {
  const derived = await deriveKey(password, record);
  const expected = Buffer.from(record.hash, 'base64');
  if (expected.length !== derived.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * @param {string} filePath
 * @param {unknown} record
 */
function writeRecordAtomically(filePath, record) {
  writeFileAtomically(filePath, `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * Loads `auth.json`, or null when the panel has not been set up yet.
 *
 * A missing file is the normal "not configured yet" state. A file that exists but does not
 * parse is NOT: overwriting it would silently reopen the setup wizard to whoever asks
 * first, so it throws and the startup aborts. Deleting it must stay a human decision.
 *
 * @param {string} filePath
 * @returns {z.infer<typeof authRecordSchema> | null}
 */
function readRecord(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return null;
    }
    throw new Error(`The credentials file ${filePath} could not be read: ${err.message}`, { cause: err });
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      `The credentials file ${filePath} is not valid JSON. Fix it, or delete it to run the `
        + 'setup wizard again (that resets the panel password).',
    );
  }

  const result = authRecordSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `The credentials file ${filePath} does not have the expected shape. Fix it, or delete `
        + 'it to run the setup wizard again (that resets the panel password).',
    );
  }

  return result.data;
}

/**
 * @param {{ dataDir: string }} opts
 */
export function createCredentialStore({ dataDir }) {
  const filePath = path.join(dataDir, AUTH_FILE_NAME);
  // Read eagerly: a corrupt file must abort the boot, not surface on the first login.
  // Single user, so the record is cached in memory and refreshed on save().
  let record = readRecord(filePath);

  /**
   * Serialises writes. `save` / `updatePassword` await scrypt, which yields the event loop,
   * and the password and username routes have no lock between them: without a queue, one
   * writer hashed against a username captured before the yield and overwrote the other's
   * field. Failures must not stall the queue (`then(task, task)`).
   * @type {Promise<void>}
   */
  let writeQueue = Promise.resolve();

  /**
   * Bumped every time the in-memory record changes. The login route reads it before and
   * after `verify`: the KDF yields for ~100 ms, and a password or username change that
   * lands in between must not let a login checked against the old record through.
   */
  let generation = 0;

  /** @param {object} next */
  function commit(next) {
    record = next;
    generation += 1;
  }

  /**
   * @template T
   * @param {() => T | Promise<T>} task
   * @returns {Promise<T>}
   */
  function enqueueWrite(task) {
    const run = writeQueue.then(task, task);
    writeQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  return {
    /** @returns {boolean} */
    isConfigured() {
      return record !== null;
    },

    /** @returns {number} Changes whenever the stored credentials do (see `commit`). */
    getGeneration() {
      return generation;
    },

    /** @returns {string} Empty string while the panel has no credentials. */
    getUsername() {
      return record?.username ?? '';
    },

    /**
     * Writes (or replaces) the panel credentials. Used by the setup wizard, which names
     * both fields. Password changes go through `updatePassword` so they cannot restore a
     * username captured before another tab renamed the account.
     * @param {{ username: string, password: string }} credentials
     */
    async save({ username, password }) {
      return enqueueWrite(async () => {
        const next = {
          version: RECORD_VERSION,
          username: username.trim(),
          password: await hashPassword(password),
          updatedAt: new Date().toISOString(),
        };
        writeRecordAtomically(filePath, next);
        commit(next);
      });
    },

    /**
     * Re-hashes the password and keeps whatever username is on the record *inside* the
     * write lock. The password route used to pass `getUsername()` captured before `verify`
     * (another scrypt yield); a concurrent rename then got overwritten by that stale name.
     * @param {string} password
     */
    async updatePassword(password) {
      return enqueueWrite(async () => {
        if (record === null) {
          throw new Error('Cannot update the password before the panel has credentials');
        }
        const next = {
          ...record,
          password: await hashPassword(password),
          updatedAt: new Date().toISOString(),
        };
        writeRecordAtomically(filePath, next);
        commit(next);
      });
    },

    /**
     * Renames the panel user without re-hashing the password. The password record is
     * independent of the username; rewriting it would only churn the salt for no gain.
     * @param {string} username
     */
    async updateUsername(username) {
      return enqueueWrite(() => {
        if (record === null) {
          throw new Error('Cannot update the username before the panel has credentials');
        }
        const next = {
          ...record,
          username: username.trim(),
          updatedAt: new Date().toISOString(),
        };
        writeRecordAtomically(filePath, next);
        commit(next);
      });
    },

    /**
     * Constant-ish time credential check: the KDF runs even with no credentials stored or a
     * username that does not match, so timing does not leak which of the two failed.
     * @param {{ username: string, password: string }} credentials
     * @returns {Promise<boolean>}
     */
    async verify({ username, password }) {
      const current = record;
      const usernameOk = current !== null && timingSafeStringEqual(username, current.username);
      const passwordOk = await verifyPassword(password, current?.password ?? DECOY_RECORD);
      return usernameOk && passwordOk;
    },
  };
}
