/**
 * Registrar prices: decimal strings with an ISO 4217 currency, compared exactly.
 *
 * Money never goes through a float here. Cloudflare sends `"10.11"`; the panel shows it,
 * compares it with what the user confirmed and passes it on as text. `minor` (integer
 * minor units, 1011 cents) exists for sorting and equality, computed from the string.
 */

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/**
 * Minor-unit exponent of a currency (USD 2, JPY 0, BHD 3). `Intl` knows it in Node and in
 * Workers alike; 2 is the fallback for a currency it does not recognise.
 * @param {string} currency
 * @returns {number}
 */
export function currencyExponent(currency) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency })
      .resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/**
 * `"10.1"` + `USD` → `{ currency: 'USD', amount: '10.10', minor: 1010 }`, or `null` when the
 * amount is not a plain non-negative decimal or has more precision than the currency
 * (a price the panel cannot state exactly is not a price it will charge).
 *
 * @param {unknown} amount
 * @param {unknown} currency
 * @returns {{ currency: string, amount: string, minor: number } | null}
 */
export function normalizePrice(amount, currency) {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
    return null;
  }
  const match = DECIMAL.exec(typeof amount === 'string' ? amount.trim() : '');
  if (!match) {
    return null;
  }
  const exponent = currencyExponent(currency);
  const whole = match[1].replace(/^0+(?=\d)/, '');
  // Trailing zeros off, without a regex (a `0+$` pattern backtracks on long runs of zeros).
  let fraction = match[2] ?? '';
  while (fraction.endsWith('0')) {
    fraction = fraction.slice(0, -1);
  }
  if (fraction.length > exponent) {
    return null;
  }
  const paddedFraction = fraction.padEnd(exponent, '0');
  const minor = Number(`${whole}${paddedFraction}`);
  if (!Number.isSafeInteger(minor)) {
    return null;
  }
  return {
    currency,
    amount: exponent > 0 ? `${whole}.${paddedFraction}` : whole,
    minor,
  };
}

/**
 * Cloudflare's `pricing` object → registration and renewal prices, or `null` when either
 * cannot be read exactly.
 *
 * @param {unknown} pricing `{ currency, registration_cost, renewal_cost }`
 * @returns {{
 *   registration: { currency: string, amount: string, minor: number },
 *   renewal: { currency: string, amount: string, minor: number },
 * } | null}
 */
export function normalizePricing(pricing) {
  if (!pricing || typeof pricing !== 'object') {
    return null;
  }
  const raw = /** @type {{ currency?: unknown, registration_cost?: unknown, renewal_cost?: unknown }} */ (pricing);
  const registration = normalizePrice(raw.registration_cost, raw.currency);
  const renewal = normalizePrice(raw.renewal_cost, raw.currency);
  return registration && renewal ? { registration, renewal } : null;
}

/**
 * Same currency and same amount, compared in minor units (`"10.1"` equals `"10.10"`).
 * @param {{ currency: string, amount: string } | null | undefined} a
 * @param {{ currency: string, amount: string } | null | undefined} b
 * @returns {boolean}
 */
export function samePrice(a, b) {
  const left = a ? normalizePrice(a.amount, a.currency) : null;
  const right = b ? normalizePrice(b.amount, b.currency) : null;
  return Boolean(left && right && left.currency === right.currency && left.minor === right.minor);
}
