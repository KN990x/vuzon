import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // `node`, not jsdom: everything under test is pure logic in src/lib and src/i18n. The
    // panel ships no component-test infrastructure, and a DOM environment would cost
    // startup time on every run for nothing: the two suites that touch the DOM stub
    // `document` themselves.
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'html'],
      // Only what the suites actually target. Components are excluded because nothing
      // tests them, and counting them would report a number that says more about the
      // missing infrastructure than about the code that IS covered.
      include: ['src/lib/**/*.ts', 'src/i18n/**/*.ts'],
      exclude: ['**/*.test.ts', 'src/i18n/en.ts', 'src/i18n/es.ts'],
    },
  },
});
