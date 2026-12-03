import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConfirmRequest } from '../components/ConfirmDialog';

/**
 * The panel's own confirm: `ask` puts a `ConfirmDialog` on screen and resolves with the answer.
 *
 * `window.confirm` was doing this synchronously, but it renders its OK/Cancel in the BROWSER's
 * language rather than the panel's, blocks the main thread, and is a silent no-op in a sandboxed
 * iframe (where the action was then cancelled with no explanation).
 */
export function useConfirm() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  /** Resolver of the confirm currently on screen. */
  const resolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  // An unanswered confirm would leave its caller awaiting forever after unmount, holding a busy
  // key on a screen that no longer exists.
  useEffect(() => () => {
    resolverRef.current?.(false);
    resolverRef.current = null;
  }, []);

  const ask = useCallback(
    (next: ConfirmRequest) => new Promise<boolean>((resolve) => {
      // Only one confirm can be on screen; a pending one is answered "no" first so its caller
      // unwinds instead of hanging.
      resolverRef.current?.(false);
      resolverRef.current = resolve;
      setRequest(next);
    }),
    [],
  );

  const settle = useCallback((confirmed: boolean) => {
    setRequest(null);
    const resolve = resolverRef.current;
    resolverRef.current = null;
    resolve?.(confirmed);
  }, []);

  return { request, ask, settle };
}
