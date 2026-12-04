import net from 'node:net';

/**
 * Which `Host` values may claim an unconfigured panel through `POST /api/setup`.
 *
 * Why this exists: the setup route is public by design (trust on first use), and the
 * same-origin guard cannot protect it from DNS rebinding. A page on `rebind.attacker.example`
 * that a LAN user happens to visit can re-point its own name at the panel's private IP; the
 * browser then treats requests to the panel as same-origin (Origin and Host both read
 * `rebind.attacker.example`), and the attacker's script claims the panel before its owner
 * does. Once the panel is configured the attack buys nothing: the session cookie is bound to
 * the attacker's host name and the owner's browser never sends it there.
 *
 * So only the setup step checks the host, against names an outsider cannot point at an
 * address of their choice:
 * - IP literals and `localhost` (a rebinding page always uses a host name it controls);
 * - single-label names (`nas`, `homeserver`), which only a local resolver answers;
 * - suffixes reserved for private use or not delegated in public DNS: `.localhost`, `.local`
 *   (mDNS), `.lan`, `.home.arpa`, `.internal`, and `.ts.net` (Tailscale MagicDNS);
 * - the panel's own `DOMAIN` and its subdomains: the owner controls that zone's DNS;
 * - whatever `VUZON_ALLOWED_HOSTS` lists (comma-separated; a leading dot allows subdomains,
 *   the same syntax as Vite's `server.allowedHosts`).
 *
 * The raw `Host` header is used, never `X-Forwarded-Host`: with TRUST_PROXY on, that header
 * would only move the decision to whoever can reach the port.
 */

const PRIVATE_SUFFIXES = Object.freeze([
  '.localhost',
  '.local',
  '.lan',
  '.home.arpa',
  '.internal',
  '.ts.net',
]);

/**
 * Host name from a `Host` header: port and IPv6 brackets stripped, lowercased, trailing dot
 * removed. Returns '' when the header is missing or malformed.
 * @param {string | undefined} hostHeader
 * @returns {string}
 */
export function hostnameFromHostHeader(hostHeader) {
  if (typeof hostHeader !== 'string') {
    return '';
  }
  const raw = hostHeader.trim().toLowerCase();
  if (raw === '') {
    return '';
  }

  let name;
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    if (end === -1) {
      return '';
    }
    name = raw.slice(1, end);
    const rest = raw.slice(end + 1);
    if (rest !== '' && !/^:\d+$/.test(rest)) {
      return '';
    }
    return net.isIPv6(name) ? name : '';
  }

  const colon = raw.lastIndexOf(':');
  if (colon !== -1) {
    // An unbracketed IPv6 literal is not a valid Host header.
    if (raw.indexOf(':') !== colon || !/^\d+$/.test(raw.slice(colon + 1))) {
      return '';
    }
    name = raw.slice(0, colon);
  } else {
    name = raw;
  }

  if (name.endsWith('.')) {
    name = name.slice(0, -1);
  }
  // Letters, digits, hyphens and dots only: anything else is not a host name a browser sends.
  if (name === '' || !/^[a-z0-9.-]+$/.test(name) || name.startsWith('.') || name.includes('..')) {
    return '';
  }
  return name;
}

/**
 * Parses `VUZON_ALLOWED_HOSTS`: comma-separated host names, a leading dot meaning "this
 * domain and its subdomains". Empty entries are ignored; entries that are not host names are
 * reported through `warn` and ignored, so a typo cannot silently widen the list.
 * @param {string | undefined} raw
 * @param {{ warn?: (message: string) => void }} [opts]
 * @returns {{ exact: Set<string>, suffixes: string[] }}
 */
export function parseAllowedHosts(raw, { warn = console.warn } = {}) {
  const exact = new Set();
  const suffixes = [];
  if (typeof raw !== 'string') {
    return { exact, suffixes };
  }
  for (const part of raw.split(',')) {
    const entry = part.trim().toLowerCase();
    if (entry === '') {
      continue;
    }
    const wildcard = entry.startsWith('.');
    const name = hostnameFromHostHeader(wildcard ? entry.slice(1) : entry);
    if (name === '' || (name !== entry.replace(/^\./, '').replace(/\.$/, ''))) {
      warn(`VUZON_ALLOWED_HOSTS: "${part.trim()}" is not a host name and is ignored.`);
      continue;
    }
    if (wildcard) {
      suffixes.push(`.${name}`);
    }
    exact.add(name);
  }
  return { exact, suffixes };
}

/**
 * @param {{ env?: NodeJS.ProcessEnv, warn?: (message: string) => void }} [opts]
 * @returns {(hostHeader: string | undefined) => boolean}
 */
export function createSetupHostPolicy({ env = process.env, warn = console.warn } = {}) {
  const { exact, suffixes } = parseAllowedHosts(env.VUZON_ALLOWED_HOSTS, { warn });
  const domain = hostnameFromHostHeader(typeof env.DOMAIN === 'string' ? env.DOMAIN : '');
  if (domain !== '') {
    exact.add(domain);
    suffixes.push(`.${domain}`);
  }
  const allSuffixes = [...PRIVATE_SUFFIXES, ...suffixes];

  return function isSetupHostAllowed(hostHeader) {
    const name = hostnameFromHostHeader(hostHeader);
    if (name === '') {
      return false;
    }
    if (net.isIP(name) !== 0 || name === 'localhost' || !name.includes('.')) {
      return true;
    }
    if (exact.has(name)) {
      return true;
    }
    return allSuffixes.some((suffix) => name.endsWith(suffix));
  };
}
