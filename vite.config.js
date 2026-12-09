import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

/**
 * Recursively collect emitted asset paths under `outDir/assets` formatted as
 * relative `./assets/...` URLs for the PWA precache manifest.
 */
function collectAssetManifest(outDir) {
  const manifest = ['./', './index.html'];
  const assetsDir = join(outDir, 'assets');

  function walk(dir, relPrefix) {
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    entries.sort();
    for (const name of entries) {
      const full = join(dir, name);
      const rel = posix.join(relPrefix, name);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full, rel);
      } else if (st.isFile()) {
        manifest.push(`./${rel}`);
      }
    }
  }

  walk(assetsDir, 'assets');
  return manifest;
}

/**
 * Stamp the build id and full precache manifest into the emitted `dist/sw.js`.
 *
 * Runs on `closeBundle` against the output directory rather than in
 * `generateBundle`: files under `public/` are copied after rollup finishes, and
 * all emitted `dist/assets/*` chunks exist on disk by `closeBundle`.
 */
function stampServiceWorker(buildId) {
  return {
    name: 'stamp-service-worker',
    apply: 'build',
    closeBundle() {
      const outDir = this.environment?.config?.build?.outDir ?? 'dist';
      const swPath = join(outDir, 'sw.js');
      let src;
      try {
        src = readFileSync(swPath, 'utf8');
      } catch {
        return;
      }

      const manifest = collectAssetManifest(outDir);
      let next = src;
      if (next.includes('__BUILD_ID__')) {
        next = next.replaceAll('__BUILD_ID__', buildId);
      }
      if (next.includes("'__PRECACHE_MANIFEST__'")) {
        next = next.replaceAll("'__PRECACHE_MANIFEST__'", JSON.stringify(manifest));
      } else if (next.includes('__PRECACHE_MANIFEST__')) {
        next = next.replaceAll('__PRECACHE_MANIFEST__', JSON.stringify(manifest));
      }

      if (next !== src) {
        writeFileSync(swPath, next, 'utf8');
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const isAndroid = mode === 'android';
  const isTauri = mode === 'tauri' || Boolean(process.env.TAURI_ENV_PLATFORM);

  return {
    plugins: [react(), stampServiceWorker(String(Date.now()))],
    // Relative base so the build works at domain roots, /lab-calc/ subpaths,
    // Capacitor Android (https://localhost), and Tauri (http://tauri.localhost).
    base: './',
    build: {
      outDir: 'dist',
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'bench-pdf', test: /node_modules[\\/](?:pdf-lib|@pdf-lib)[\\/]/, priority: 35 },
              { name: 'bench-qr', test: /node_modules[\\/]qrcode[\\/]/, priority: 35 },
              { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 30 },
              { name: 'ui-vendor', test: /node_modules[\\/](@base-ui|@tanstack|@floating-ui)[\\/]/, priority: 25 },
              { name: 'icons', test: /node_modules[\\/]@phosphor-icons[\\/]/, priority: 20 },
              { name: 'core-sci', test: /src[\\/]core[\\/]/, priority: 15 },
            ],
          },
        },
      },
    },
    define: {
      __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version),
      /*
       * Packaged native builds (`--mode android` and `--mode tauri`) ship every
       * asset on disk over a local origin (`https://localhost` / `http://tauri.localhost`),
       * so they must NOT register a Service Worker. Only the Web PWA registers it.
       */
      __NO_SW__: isAndroid || isTauri,
      /*
       * True only for Tauri desktop builds, where `@tauri-apps/plugin-updater`
       * is compiled into the binary.
       */
      __TAURI_UPDATER__: isTauri,
    },
  };
});
