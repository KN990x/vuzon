/**
 * In-process lock keyed by string: `lock(key, run)` runs `run` after every earlier call for
 * the same key has settled, and returns its result. Different keys never wait for each
 * other.
 *
 * This is what serialises alias creation in a single process (the self-hosted panel). A
 * host that runs the panel API on many isolates passes its own `lock` with the same
 * signature, backed by whatever coordination it has.
 *
 * Keyed BY ALIAS, not global. A single queue meant one slow create blocked every other
 * one: the Cloudflare client can spend 3 x 10s plus backoff on a stalled GET, and Express
 * sets no request timeout, so a single hung upstream call held up creates for unrelated
 * aliases for roughly half a minute each. Two different aliases have no reason to wait for
 * each other — the check they race on is per-matcher.
 *
 * The map entry is dropped once its tail settles, so it cannot grow with every key ever
 * used.
 *
 * @returns {<T>(key: string, run: () => Promise<T>) => Promise<T>}
 */
export function createKeyedLock() {
  const tails = new Map();
  return (key, run) => {
    const previous = tails.get(key) ?? Promise.resolve();
    const next = previous.then(run, run);
    const tail = next.then(() => undefined, () => undefined);
    tails.set(key, tail);
    void tail.then(() => {
      // Only if nothing queued behind us in the meantime.
      if (tails.get(key) === tail) {
        tails.delete(key);
      }
    });
    return next;
  };
}
