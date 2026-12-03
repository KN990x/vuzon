import { useI18n } from '../i18n/context';
import { GitHubIcon } from './primitives';

/**
 * Ko-fi cup (heart steam + mug). Inlined because CSP is `img-src 'self' data:` —
 * the official CDN badge from storage.ko-fi.com would render broken.
 */
function KofiCupIcon() {
  return (
    <svg
      viewBox="0 0 24 16"
      width={20}
      height={13}
      fill="none"
      aria-hidden
    >
      <path
        fill="currentColor"
        d="M8.15 3.35c0-.95.74-1.7 1.68-1.7.54 0 1.03.25 1.35.66.32-.41.81-.66 1.35-.66.94 0 1.68.75 1.68 1.7 0 1.85-3.03 3.35-3.03 3.35S8.15 5.2 8.15 3.35Z"
      />
      <path
        fill="currentColor"
        d="M3.2 8.15h12.4c.44 0 .8.36.8.8v2.55c0 2.26-1.83 4.1-4.1 4.1H7.3c-2.27 0-4.1-1.84-4.1-4.1V8.95c0-.44.36-.8.8-.8Z"
      />
      <path
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.7"
        d="M16.4 9.15h1.35a2.45 2.45 0 0 1 0 4.9H16.5"
      />
    </svg>
  );
}

interface FooterProps {
  /**
   * Opens the Ko-fi dialog. The state lives in Dashboard rather than here because
   * `useDialog` marks the overlay's SIBLINGS inert — the overlay has to sit next to
   * <header>/<main>/<footer>, not inside one of them.
   */
  onOpenSupport: () => void;
}

/**
 * Discreet footer: authorship, the link to the source code and a Ko-fi support control.
 *
 * GitHub used to be an icon button in the header. It moved here, next to Ko-fi, because
 * both are about the project rather than about the user's mail, and the header has to fit
 * a 390 px phone (KN-255).
 *
 * The control used to be a local recreation of Ko-fi's Widget_2 badge (cup + CTA +
 * #29abe0) linking out to their page. It now opens the widget in a modal (KofiDialog),
 * and its styling comes from the panel's tokens instead of Ko-fi's brand — the badge was
 * the loudest element in a footer that is otherwise deliberately quiet.
 *
 * The cup stays an inline SVG: `img-src 'self' data:` still rules out their CDN badge,
 * and only `frame-src` was opened for the embed.
 *
 * The year is computed on every render so nobody has to touch it each January.
 *
 * Layout (2026-12-03, same as the vuzon.cc footer): three pills, © always last. One line from
 * 480 px, where the three fit even in Spanish with touch padding (Ko-fi and GitHub on the left, © on the right); below that a 2-column grid with Ko-fi
 * across the top and GitHub | © under it, so a phone never leaves one pill alone on a row.
 */
export function Footer({ onOpenSupport }: FooterProps) {
  const { t } = useI18n();
  const year = new Date().getFullYear();

  return (
    <footer className="safe-footer mx-auto grid max-w-[1180px] grid-cols-2 gap-2 font-mono text-[11px] min-[480px]:flex min-[480px]:items-center">
      <button
        type="button"
        onClick={onOpenSupport}
        aria-haspopup="dialog"
        aria-label={t('footer.kofi.aria')}
        className="footer-pill kofi-trigger col-span-2"
      >
        <KofiCupIcon />
        {t('footer.kofi')}
      </button>
      <a
        href="https://github.com/KN990x/vuzon"
        target="_blank"
        rel="noreferrer"
        aria-label={t('footer.github.aria')}
        className="footer-pill"
      >
        <GitHubIcon size={13} />
        {t('footer.github')}
      </a>
      <a href="https://kn990x.dev" target="_blank" rel="noreferrer" className="footer-pill min-[480px]:ml-auto">
        © {year}&nbsp;KN990x
      </a>
    </footer>
  );
}
