import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'adapter',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Some suites run what they bundle in workerd, which starts before the first answer: seconds on a
    // slow machine, and past the default 5 s there.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
