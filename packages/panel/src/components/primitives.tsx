import { ChevronDown } from 'lucide-react';
import type { ReactNode, SelectHTMLAttributes } from 'react';

/** Pill button from the design (soft amber fill + inner glow + hover scale). */
export const pillButtonClass =
  'relative cursor-pointer rounded-full bg-accent/[0.08] px-4 py-[7px] text-[12.5px] ' +
  'font-medium text-accent shadow-[inset_0_1px_1px_rgba(255,255,255,0.06)] ' +
  'transition-transform duration-200 hover:scale-105 pointer-coarse:hover:scale-100 ' +
  'disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:scale-100';

/** Text field: translucent fill + visible border so the control reads as an input. */
export const textFieldClass =
  'rounded-[8px] border border-cream/20 bg-white/[0.04] px-2.5 py-[7px] font-mono text-cream ' +
  'placeholder:text-cream/60 transition-colors duration-200 ' +
  'focus:border-cream/40 focus:bg-white/[0.07]';

/** Label above an auth / dialog field (login, setup, account). */
export const fieldLabelClass = 'font-mono text-[10px] uppercase tracking-[0.18em] text-cream/65';

/** Auth / dialog fields: same border language, slightly larger padding and radius. */
export const authFieldClass =
  'rounded-[10px] border border-cream/20 bg-white/[0.04] px-3 py-2.5 font-mono text-[13px] ' +
  'text-cream placeholder:text-cream/60 transition-colors duration-200 ' +
  'focus:border-cream/40 focus:bg-white/[0.07]';

/** Native select sharing the text-field border so destinations look editable too. */
export const selectFieldClass =
  'cursor-pointer appearance-none rounded-[8px] border border-cream/20 bg-white/[0.04] ' +
  'font-mono text-cream/75 transition-colors duration-200 ' +
  'focus:border-cream/40 focus:bg-white/[0.07] ' +
  'disabled:cursor-not-allowed disabled:text-cream/65';

/**
 * Header icon button: 36×36 with a hover scale for a mouse; 44×44 and no scale on a touch
 * screen (pointer: coarse), where the scale would stick after a tap and 36 px is below the
 * size a thumb can hit reliably.
 */
export const iconButtonClass =
  'flex size-9 cursor-pointer items-center justify-center text-cream/80 ' +
  'transition-[transform,color] duration-200 hover:scale-105 hover:text-cream ' +
  'pointer-coarse:size-11 pointer-coarse:hover:scale-100 ' +
  'disabled:cursor-not-allowed disabled:opacity-40';

/** Monospaced chip on a translucent white background (catch-all destination). */
export const chipClass =
  'flex items-center gap-2 rounded-[10px] bg-white/[0.04] px-3 py-[9px] font-mono text-xs';

/**
 * Hairline that separates the rows of a card. Declared once because it was declared twice,
 * identically, in AliasesCard and DestinationsCard.
 */
export const rowDividerClass = 'shadow-[inset_0_-1px_0_rgba(255,255,255,0.04)]';

/** Card title. The two cards in the right column had drifted to 15px vs 15.5px. */
export const cardTitleClass = 'text-[15px] font-bold tracking-[-0.01em]';

/** Row padding, shared by the alias and destination lists (py-[13px] vs py-3 before). */
export const rowPaddingClass = 'px-[18px] py-[13px]';

/** Trailing destructive icon button of a row (delete an alias, delete a destination). */
export const rowDeleteButtonClass =
  'flex-none text-cream/65 transition-colors duration-200 hover:text-accent-dark '
  + 'disabled:cursor-wait disabled:opacity-60 disabled:hover:text-cream/65 enabled:cursor-pointer';

/** Disclosure (pencil) button of a row or card, amber while its editor is open. */
// oxlint-disable-next-line react/only-export-components -- a class-name helper, no state: fast refresh is unaffected
export function rowEditButtonClass(open: boolean): string {
  return 'flex-none transition-colors duration-200 disabled:cursor-wait disabled:opacity-60 '
    + `enabled:cursor-pointer ${open ? 'text-accent' : 'text-cream/65 hover:text-accent'}`;
}

/**
 * Inline form error.
 *
 * One style for one concept: the auth screens boxed it while the two cards rendered a bare
 * red line, for the same kind of message.
 */
export const formErrorClass =
  'm-0 rounded-[10px] bg-accent-dark/10 px-3 py-2 font-mono text-xs text-accent-dark';

/**
 * Native `<select>` with the design's chevron.
 *
 * The same markup existed in three places with three different icon sizes and paddings.
 * `compact` is the in-row variant (the quick destination swap); everything else uses the
 * larger one. Options carry `bg-surface text-cream` so the popup is readable on a dark
 * theme — a class that was being forgotten on the conditionally rendered options.
 */
export function SelectField({
  compact = false,
  className = '',
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { compact?: boolean }) {
  return (
    <div className="relative min-w-0">
      <select
        {...props}
        className={`${selectFieldClass} w-full truncate ${
          compact ? 'py-1 pl-2 pr-6 text-[13px]' : 'py-[7px] pl-3 pr-8 text-[13px]'
        } ${className}`}
      >
        {children}
      </select>
      <ChevronDown
        size={compact ? 12 : 13}
        className={`pointer-events-none absolute ${
          compact ? 'right-2' : 'right-3'
        } top-1/2 -translate-y-1/2 text-cream/60`}
        aria-hidden
      />
    </div>
  );
}

/** Option of a `SelectField`, styled so the native popup is legible in dark mode. */
export function SelectOption({ value, children }: { value: string; children: ReactNode }) {
  return (
    <option value={value} className="bg-surface text-cream">
      {children}
    </option>
  );
}

/** 30px amber circle that accompanies card titles. */
export function CardIcon({ children }: { children: ReactNode }) {
  return (
    <span className="flex size-[30px] flex-none items-center justify-center rounded-full bg-accent/10 text-accent">
      {children}
    </span>
  );
}

/**
 * The vuzon mark: a mailbox on an amber disc.
 *
 * It goes inline (like GitHubIcon) rather than as an <img>: it avoids an extra request,
 * scales without pixelating and keeps `apps/selfhost-web/public/` down to a single asset. The
 * geometry is the SAME as this package's `favicon.svg` (exported as
 * `@vuzon/panel/favicon.svg`), so the tab mark and the interface mark cannot diverge.
 * If you tweak one, tweak the other.
 */
export function VuzonMark({ size = 26 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className="flex-none text-accent"
      role="img"
      aria-label="vuzon"
    >
      <circle cx="16" cy="16" r="16" fill="currentColor" />
      <g fill="var(--color-ink)">
        <path d="M20.9 6.4c0-.55.45-1 1-1h3.3c.55 0 1 .45 1 1v2.4c0 .55-.45 1-1 1h-2.3v3.1a1 1 0 0 1-2 0z" />
        <path d="M6.9 22.1v-5.3a5.9 5.9 0 0 1 5.9-5.9h6.4a5.9 5.9 0 0 1 5.9 5.9v5.3z" />
        <rect x="14.6" y="21.2" width="2.8" height="6.6" rx="1.1" />
      </g>
      <rect x="10.2" y="15.5" width="8.4" height="2" rx="1" fill="currentColor" />
    </svg>
  );
}

/** GitHub SVG exactly as it appears in the design's header. */
export function GitHubIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </svg>
  );
}

/** Menu rows: 44 px tall on touch screens (pointer: coarse), the denser 36 px elsewhere. */
export const menuItemClass =
  'flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-[13px] no-underline '
  + 'transition-colors duration-200 hover:bg-white/[0.06] focus-visible:bg-white/[0.06] '
  + 'pointer-coarse:min-h-11';
