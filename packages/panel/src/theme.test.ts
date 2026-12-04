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

  it('gives iOS 26+ a fixed opaque strip at the top, so it fills the status bar band instead of blurring it', () => {
    // WebKit's rules: fixed or sticky, ≥ 90 % of the width, > 10px in both directions, a
    // background, no backdrop-filter, found by a hit test 4px below the top centre.
    const strip = rule('.ios-top-edge');
    expect(strip).toMatch(/position:\s*fixed/);
    expect(strip).toMatch(/top:\s*0;/);
    expect(strip).toMatch(/left:\s*0;/);
    expect(strip).toMatch(/right:\s*0;/);
    expect(Number(/height:\s*(\d+)px/.exec(strip)?.[1])).toBeGreaterThan(10);
    expect(strip).toMatch(/background-color:\s*var\(--color-ink\)/);
    expect(strip).not.toMatch(/^\s*(-webkit-)?(backdrop-filter|opacity)\s*:/m);
    // Under the header (z-50): it must never cover it.
    expect(Number(/z-index:\s*(\d+)/.exec(strip)?.[1])).toBeLessThan(50);
  });

  it('makes the header opaque and unblurred in the installed app, so iOS fills the band with it', () => {
    const standalone = /@media \(display-mode: standalone\)\s*\{\s*\.glass-header\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(standalone).toMatch(/background-color:\s*var\(--color-ink\)/);
    expect(standalone).toMatch(/(^|\s)backdrop-filter:\s*none/);
    expect(standalone).toMatch(/-webkit-backdrop-filter:\s*none/);
  });

  it('grows fields to 16px on touch screens, so iOS does not zoom into them', () => {
    expect(css).toMatch(/@media \(pointer: coarse\)\s*\{[^@]*textarea\s*\{\s*font-size:\s*16px;/);
  });
});
