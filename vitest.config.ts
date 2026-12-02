import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    pool: 'threads',
    environment: 'node',
    include: ['tests/**/*.spec.ts'],
    exclude: [
      'tests/mobile-landscape.spec.ts',
      'tests/vram-35-swaps.spec.ts',
      'node_modules/**',
      'dist/**',
    ],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
