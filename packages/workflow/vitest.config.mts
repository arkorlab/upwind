import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'workflow',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // The suites only workerd runs are the workers project's (`vitest.workers.config.mts`).
    exclude: [...configDefaults.exclude, 'test/workers/**'],
  },
});
