/// <reference types="vitest/config" />
import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    preserveSymlinks: true,
    alias: {
      events: 'events',
    },
  },
  test: {
    exclude: [...configDefaults.exclude, 'archive/**', '.wrangler/**'],
    globals: false,
    environment: 'node',
  },
});
