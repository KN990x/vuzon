import { base64ToBytes, base64UrlToBytes, bytesToBase64Url } from '../lib/encoding'

// Encryption of OAuth tokens at rest (D1): AES-256-GCM with WebCrypto.
//
// - Versioned keys in the `TOKEN_ENC_KEYS` secret, JSON `{"1":"<32 bytes in base64>"}`. Always
//   encrypts with the highest id; older ones only decrypt, so keys can rotate without cutting anyone off.
// - Format: `v1.<kid>.<iv base64url>.<ciphertext+tag base64url>`.
// - AAD = `${table}:${rowId}:${userId}:${field}`: a ciphertext copied to another row, user or
//   field does not decrypt.

export type TokenCryptoErrorCode = 'crypto.bad_keys' | 'crypto.unknown_key' | 'crypto.malformed' | 'crypto.decrypt_failed'

export class TokenCryptoError extends Error {
  readonly code: TokenCryptoErrorCode

  constructor(code: TokenCryptoErrorCode, message: string) {
    super(message)
    this.name = 'TokenCryptoError'
    this.code = code
  }
}

export type TokenAad = {
  table: string
  rowId: string
  userId: string
  field: string
}

export type TokenCrypto = {
  /** Id of the key that encrypts now (the highest). */
  readonly currentKeyId: string
  encrypt(plaintext: string, aad: TokenAad): Promise<string>
  decrypt(ciphertext: string, aad: TokenAad): Promise<string>
  /** Id of the key a value was encrypted with (to know whether it needs re-encrypting). */
  keyIdOf(ciphertext: string): string
}

const VERSION = 'v1'
const IV_BYTES = 12

function aadBytes(aad: TokenAad): Uint8Array {
  for (const part of [aad.table, aad.rowId, aad.userId, aad.field]) {
    if (!part || part.includes(':')) throw new TokenCryptoError('crypto.malformed', 'AAD incomplete or containing ":"')
  }
  return new TextEncoder().encode(`${aad.table}:${aad.rowId}:${aad.userId}:${aad.field}`)
}

function parseCiphertext(ciphertext: string) {
  const parts = ciphertext.split('.')
  const [version, kid, iv, body] = parts
  if (parts.length !== 4 || version !== VERSION || !kid || !/^\d+$/.test(kid) || !iv || !body) {
    throw new TokenCryptoError('crypto.malformed', 'Unknown ciphertext format')
  }
  try {
    return { kid, iv: base64UrlToBytes(iv), body: base64UrlToBytes(body) }
  } catch {
    throw new TokenCryptoError('crypto.malformed', 'Invalid base64url in ciphertext')
  }
}

const cache = new Map<string, Promise<TokenCrypto>>()

/** Builds (and caches by secret value) the cipher from `TOKEN_ENC_KEYS`. */
export function getTokenCrypto(rawKeys: string | undefined): Promise<TokenCrypto> {
  const raw = rawKeys ?? ''
  let pending = cache.get(raw)
  if (!pending) {
    pending = buildTokenCrypto(raw)
    cache.set(raw, pending)
    pending.catch(() => cache.delete(raw))
  }
  return pending
}

async function buildTokenCrypto(raw: string): Promise<TokenCrypto> {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new TokenCryptoError('crypto.bad_keys', 'TOKEN_ENC_KEYS is not JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TokenCryptoError('crypto.bad_keys', 'TOKEN_ENC_KEYS must be an object {"<id>":"<key>"}')
  }

  const keys = new Map<string, CryptoKey>()
  for (const [kid, value] of Object.entries(parsed)) {
    if (!/^\d+$/.test(kid) || typeof value !== 'string') {
      throw new TokenCryptoError('crypto.bad_keys', 'Each key needs a numeric id and a base64 value')
    }
    let bytes: Uint8Array<ArrayBuffer>
    try {
      bytes = base64ToBytes(value)
    } catch {
      throw new TokenCryptoError('crypto.bad_keys', `Key ${kid} is not base64`)
    }
    if (bytes.length !== 32) throw new TokenCryptoError('crypto.bad_keys', `Key ${kid} is not 32 bytes`)
    keys.set(kid, await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']))
  }
  if (keys.size === 0) throw new TokenCryptoError('crypto.bad_keys', 'TOKEN_ENC_KEYS is empty')

  const currentKeyId = [...keys.keys()].toSorted((a, b) => Number(b) - Number(a))[0] as string
  const currentKey = keys.get(currentKeyId) as CryptoKey

  return {
    currentKeyId,
    async encrypt(plaintext, aad) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
      const body = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: aadBytes(aad) },
        currentKey,
        new TextEncoder().encode(plaintext),
      )
      return `${VERSION}.${currentKeyId}.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(body))}`
    },
    async decrypt(ciphertext, aad) {
      const { kid, iv, body } = parseCiphertext(ciphertext)
      const key = keys.get(kid)
      if (!key) throw new TokenCryptoError('crypto.unknown_key', `Unknown key ${kid}`)
      try {
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aadBytes(aad) }, key, body)
        return new TextDecoder().decode(plain)
      } catch {
        throw new TokenCryptoError('crypto.decrypt_failed', 'Could not decrypt (key or AAD mismatch)')
      }
    },
    keyIdOf(ciphertext) {
      return parseCiphertext(ciphertext).kid
    },
  }
}
