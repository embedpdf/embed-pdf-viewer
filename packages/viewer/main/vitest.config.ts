import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // A poll ends as soon as it holds; a CI machine can take seconds to open a document.
    expect: { poll: { timeout: 15_000 } },
  },
});
