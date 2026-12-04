import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guards for the installed app (home screen on iOS, `black-translucent` + `viewport-fit=cover`):
 * the page paints under the status bar, so what sits behind the clock is the header's to get
 * right. It reads the stylesheet as text because the panel has no CSS test environment.
 */
const css = readFileSync(fileURLToPath(new URL('./theme.css', import.meta.url)), 'utf8');

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!match?.[1]) throw new Error(`theme.css has no \`${selector}\` rule`);
  return match[1];
}

describe('theme.css under the status bar', () => {
  it('reads the safe-area insets once, into variables', () => {
    const root = rule(':root');
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(root).toContain(`--safe-${side}: env(safe-area-inset-${side}, 0px)`);
    }
    // Everything else goes through the variables, so there is one place to adjust.
    const direct = css.replace(rule(':root'), '').match(/env\(safe-area-inset/g) ?? [];
    expect(direct).toEqual([]);
  });

  it('paints a solid strip behind the status bar', () => {
    const strip = rule('.safe-header::after');
    expect(strip).toMatch(/height:\s*var\(--safe-top\)/);
    expect(strip).toMatch(/background:\s*var\(--color-ink\)/);
    expect(strip).toMatch(/position:\s*absolute/);
  });

  it('keeps the fixed header near-opaque, so scrolled content does not smear behind it', () => {
    const header = rule('.glass-header');
    const fill = /background:\s*rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)/.exec(header);
    expect(fill, 'the header sets its own rgba() background').not.toBeNull();
    expect(Number(fill?.[1])).toBeGreaterThanOrEqual(0.8);
  });

  it('grows fields to 16px on touch screens, so iOS does not zoom into them', () => {
    expect(css).toMatch(/@media \(pointer: coarse\)\s*\{[^@]*textarea\s*\{\s*font-size:\s*16px;/);
  });
});
