import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

import { getTokenCrypto, TokenCryptoError } from '../src/worker/crypto/token-crypto'

const aad = { table: 'cf_connections', rowId: 'conn_1', userId: 'user_1', field: 'access_token' }
const KEY_1 = btoa('1'.repeat(32))
const KEY_2 = btoa('2'.repeat(32))

describe('token-crypto', () => {
  it('encrypts and decrypts (round trip) with the highest key', async () => {
    const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
    const ciphertext = await tokenCrypto.encrypt('test-secret-value', aad)
    expect(ciphertext).toMatch(/^v1\.2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    expect(ciphertext).not.toContain('secret')
    expect(await tokenCrypto.decrypt(ciphertext, aad)).toBe('test-secret-value')
    expect(tokenCrypto.keyIdOf(ciphertext)).toBe('2')
  })

  it('uses a different IV every time', async () => {
    const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
    expect(await tokenCrypto.encrypt('x', aad)).not.toBe(await tokenCrypto.encrypt('x', aad))
  })

  it('fails if any part of the AAD changes', async () => {
    const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
    const ciphertext = await tokenCrypto.encrypt('t', aad)
    for (const change of [{ rowId: 'conn_2' }, { userId: 'user_2' }, { field: 'refresh_token' }, { table: 'other' }]) {
      const error = await tokenCrypto.decrypt(ciphertext, { ...aad, ...change }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(TokenCryptoError)
      expect((error as TokenCryptoError).code).toBe('crypto.decrypt_failed')
    }
  })

  it('rotates: data encrypted with key 1 is readable once key 2 encrypts, and fails if key 1 is retired', async () => {
    const old = await getTokenCrypto(JSON.stringify({ '1': KEY_1 }))
    const ciphertext = await old.encrypt('old-value', aad)
    const both = await getTokenCrypto(JSON.stringify({ '1': KEY_1, '2': KEY_2 }))
    expect(both.currentKeyId).toBe('2')
    expect(await both.decrypt(ciphertext, aad)).toBe('old-value')
    const onlyNew = await getTokenCrypto(JSON.stringify({ '2': KEY_2 }))
    const error = await onlyNew.decrypt(ciphertext, aad).catch((e: unknown) => e)
    expect((error as TokenCryptoError).code).toBe('crypto.unknown_key')
  })

  it('compares key ids as numbers (10 > 9)', async () => {
    const tokenCrypto = await getTokenCrypto(JSON.stringify({ '9': KEY_1, '10': KEY_2 }))
    expect(tokenCrypto.currentKeyId).toBe('10')
  })

  it('rejects malformed keys', async () => {
    for (const raw of [undefined, '', 'no-json', '[]', '{}', JSON.stringify({ a: KEY_1 }), JSON.stringify({ '1': btoa('short') })]) {
      const error = await getTokenCrypto(raw).catch((e: unknown) => e)
      expect((error as TokenCryptoError).code, String(raw)).toBe('crypto.bad_keys')
    }
  })

  it('rejects malformed ciphertexts', async () => {
    const tokenCrypto = await getTokenCrypto(env.TOKEN_ENC_KEYS)
    for (const bad of ['', 'v1.2.a', 'v2.2.aaaa.bbbb', 'v1.x.aaaa.bbbb', 'v1.2.a+b.cccc']) {
      const error = await tokenCrypto.decrypt(bad, aad).catch((e: unknown) => e)
      expect((error as TokenCryptoError).code, bad).toBe('crypto.malformed')
    }
  })
})
