import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

export default defineConfig({
  // Vitest's bundled Vite uses esbuild, while the production React plugin
  // configures Oxc. Both must compile JSX with the automatic runtime.
  esbuild: { jsx: 'automatic' },
  plugins: [react() as any],
  test: {
    // Standalone config so this project does not inherit the workspace-level
    // vitest settings from the parent directory.
    include: ['test/**/*.test.{mjs,ts,tsx}'],
    pool: 'forks',
  },
  define: {
    __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version),
    __NO_SW__: false,
    __TAURI_UPDATER__: false,
  },
});
