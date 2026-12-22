import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      // A small or busy machine needs more than the usual 5 seconds for tests that start Node or try thousands of values.
      { test: { name: 'unit', include: ['test/unit/**/*.test.ts', 'web/test/**/*.test.ts'], testTimeout: 20_000 } },
      {
        test: {
          name: 'integration',
          include: ['test/integration/**/*.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
          fileParallelism: false
        }
      },
      {
        test: {
          name: 'browser',
          include: ['test/browser/**/*.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 90_000,
          // Each file has its own server and browser.
          maxWorkers: 4
        }
      }
    ]
  }
})
