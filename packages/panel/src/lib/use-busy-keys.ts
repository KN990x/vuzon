import { useCallback, useRef, useState } from 'react';

/**
 * Per-operation busy state. A single boolean locked the whole UI (adding a destination also
 * disabled creating aliases and refreshing), so each operation occupies its own key.
 */
export function useBusyKeys() {
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  // The lock reads a ref, not `busy`: a state snapshot in a closure is only as fresh as the last
  // render, so two events fired before React re-rendered both saw an empty set and both ran.
  // `busy` drives the UI; the ref is the actual lock.
  const inFlightRef = useRef<Set<string>>(new Set());

  const add = useCallback((key: string) => {
    setBusy((prev) => new Set(prev).add(key));
  }, []);

  const remove = useCallback((key: string) => {
    setBusy((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, []);

  /** Whether `key` is running right now (the lock, not the last render). */
  const isRunning = useCallback((key: string) => inFlightRef.current.has(key), []);

  /**
   * Runs `run` under `key`, ignoring the call if that operation is already in flight. It replaces
   * the repeated manual guards (double submit with Enter, two quick clicks on delete that fired
   * two DELETEs and a spurious error toast).
   */
  const runExclusive = useCallback(async (key: string, run: () => Promise<void>) => {
    if (inFlightRef.current.has(key)) {
      return;
    }
    inFlightRef.current.add(key);
    add(key);
    try {
      await run();
    } finally {
      inFlightRef.current.delete(key);
      remove(key);
    }
  }, [add, remove]);

  return { busy, add, remove, isRunning, runExclusive };
}
