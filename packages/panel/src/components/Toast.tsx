import { useEffect, useState } from 'react';

/**
 * Status toast (auto-cleared after ~5s by whoever sets the message).
 *
 * The node stays mounted at all times and visibility is driven by `data-visible` plus a CSS
 * transition (see `.toast` in theme.css). Keeping the `role="status"` region alive is the right
 * thing for screen readers: a live region must exist before its content changes for the change
 * to be announced.
 */
export function Toast({ message }: { message: string }) {
  // Clearing the message and starting the fade-out at the same moment animated an EMPTY
  // pill: the text vanished on the first frame while the container spent the rest of the
  // transition shrinking. The last non-empty message is held for the duration so the toast
  // fades out with its content still in it.
  const [held, setHeld] = useState(message);
  // A new message is held at once, adjusting state during render (React's pattern for state
  // that follows a prop) rather than in an effect, which painted one frame of the old text.
  if (message && message !== held) {
    setHeld(message);
  }

  useEffect(() => {
    if (message) {
      return;
    }
    // Matches the `.toast` transition; a little longer costs nothing, and a live region
    // holding stale text while invisible is not announced.
    const timer = window.setTimeout(() => setHeld(''), 300);
    return () => window.clearTimeout(timer);
  }, [message]);

  return (
    <div
      role="status"
      data-visible={message ? 'true' : 'false'}
      className="toast glass fixed left-1/2 z-50 max-w-[calc(100vw-48px)] rounded-full px-5 py-2.5 font-mono text-[12.5px] text-cream/90"
    >
      {message || held}
    </div>
  );
}
