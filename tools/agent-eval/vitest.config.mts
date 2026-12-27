import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'agent-eval',
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
