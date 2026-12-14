import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
      // Enforced gate: `vitest run --coverage` exits non-zero below these.
      thresholds: { lines: 80, functions: 80, branches: 70, statements: 80 },
    },
  },
});
