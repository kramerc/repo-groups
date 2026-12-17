// Tests run in Node, without the Cloudflare plugin: the Worker's code is plain
// Hono and Web APIs, and test/helpers/d1.ts stands in for D1 with real SQLite.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // Only mounts the app; the tests render <App /> themselves.
      exclude: ['src/client/main.tsx'],
      reporter: ['text', 'html', 'lcov'],
    },
  },
});
