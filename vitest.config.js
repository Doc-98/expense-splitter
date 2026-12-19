import { defineConfig } from 'vitest/config'

// Deliberately separate from vite.config.js rather than merged into it —
// that config's VitePWA plugin generates a service worker and manifest on
// every build, neither of which a test run needs or should pay the cost
// of. jsdom (not the default 'node') because a few tests exercise browser
// APIs this app's own lib/ modules use directly — localStorage
// (bankCategoryMappings.js, receiptSettings.js) chief among them.
const shared = {
  environment: 'jsdom',
  setupFiles: ['./src/testSetup.js'],
  // Keep discovery strictly inside src/ so running tests from the main
  // checkout never picks up Claude's parallel checkouts under
  // .claude/worktrees/* (which would double test time and cross-contaminate).
  include: ['src/**/*.{test,spec}.{js,jsx}'],
}

// The SQL-vs-JS stats parity test has to run the same maths under several
// time zones. Assigning process.env.TZ at runtime only takes effect in a real
// child process: inside vmThreads' worker threads it silently does nothing.
// So that one file gets its own project on the 'forks' pool.
const TZ_SWITCHING_TESTS = ['src/lib/statsParity.test.js']

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          ...shared,
          name: 'default',
          // Reuses one jsdom instance per worker instead of spinning up a
          // fresh one per test file — vitest's own perf warning suggested
          // this once the suite passed 10 files, and it's a one-line change
          // with no downside for how these tests are written (each already
          // cleans up after itself, e.g. bankCategoryMappings.test.js's
          // beforeEach).
          pool: 'vmThreads',
          exclude: [...TZ_SWITCHING_TESTS, '**/node_modules/**'],
        },
      },
      {
        test: {
          ...shared,
          name: 'tz-switching',
          pool: 'forks',
          include: TZ_SWITCHING_TESTS,
        },
      },
    ],
  },
})
