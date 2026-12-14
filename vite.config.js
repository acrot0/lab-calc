import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Include the static dependency graph for the shell and its offline essentials.
const SHELL_MODULES = /(?:DashboardTab|WeighTab|HistoryPanel|NoticeModal)\.jsx$|locales\/en\.mjs$/;
const SHELL_ASSETS = /\/(?:calc\.worker-[\w-]+\.js|(?:geist-latin|jetbrains-mono-latin)-[\w-]+\.woff2)$/;

function collectShell(bundle) {
  const manifest = new Set(['./', './index.html', './manifest.webmanifest', './favicon-32.png', './icon-192.png', './icon-512.png']);
  const visit = (file) => {
    const output = bundle[file];
    if (!output || manifest.has('./' + file)) return;
    manifest.add('./' + file);
    if (output.type !== 'chunk') return;
    for (const imported of output.imports) visit(imported);
    for (const css of output.viteMetadata?.importedCss ?? []) manifest.add('./' + css);
  };
  for (const output of Object.values(bundle)) {
    if (output.type === 'chunk' && (output.isEntry || SHELL_MODULES.test(output.facadeModuleId ?? ''))) visit(output.fileName);
    if (output.type === 'asset' && SHELL_ASSETS.test(output.fileName)) visit(output.fileName);
  }
  return [...manifest];
}

function stampServiceWorker(buildId) {
  let manifest;
  return {
    name: 'stamp-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) { manifest = collectShell(bundle); },
    closeBundle() {
      const outDir = this.environment?.config?.build?.outDir ?? 'dist';
      const swPath = join(outDir, 'sw.js');
      let src;
      try {
        src = readFileSync(swPath, 'utf8');
      } catch {
        return;
      }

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
              { name: 'bench-smiles', test: /node_modules[\\/](?:smiles-drawer|chroma-js)[\\/]/, priority: 35 },
              { name: 'bench-search', test: /node_modules[\\/]minisearch[\\/]/, priority: 35 },
              { name: 'bench-pdf', test: /node_modules[\\/](?:pdf-lib|@pdf-lib)[\\/]/, priority: 35 },
              { name: 'bench-qr', test: /node_modules[\\/]qrcode[\\/]/, priority: 35 },
              { name: 'bench-publication', test: /src[\\/]ui[\\/]primitives[\\/]publication-svg\.ts$/, priority: 35, includeDependenciesRecursively: false },
              { name: 'bench-plate-studio', test: /src[\\/](?:core[\\/]plate-studio\.ts|ui[\\/]components[\\/]PlateMap\.jsx)$/, priority: 35, includeDependenciesRecursively: false },
              { name: 'bench-serial', test: /src[\\/](?:core[\\/]serial-protocol\.ts|runtime[\\/]serial-bridge\.ts|ui[\\/]components[\\/]SerialPanel\.jsx)$/, priority: 35, includeDependenciesRecursively: false },
              { name: 'bench-barcode', test: /src[\\/](?:runtime[\\/]barcode-bridge\.ts|ui[\\/]components[\\/]BottleScanner\.jsx)$/, priority: 35, includeDependenciesRecursively: false },
              { name: 'bench-labpack', test: /src[\\/](?:core[\\/]labpack\.ts|ui[\\/]components[\\/]LabPackModal\.jsx)$/, priority: 35, includeDependenciesRecursively: false },
              { name: 'bench-official-packs', test: /src[\\/]core[\\/]official-packs\.ts$/, priority: 35, includeDependenciesRecursively: false },
              { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 30 },
              { name: 'ui-vendor', test: /node_modules[\\/](@base-ui|@tanstack|@floating-ui)[\\/]/, priority: 25 },
              { name: 'icons', test: /node_modules[\\/]@phosphor-icons[\\/]/, priority: 20 },
              { name: 'core-sci', test: /src[\\/]core[\\/](?!(?:plate-document|chempad|intent-compiler|isotope-sim|plot-backsolve|safety-reactivity)\.ts$)/, priority: 15, includeDependenciesRecursively: false },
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
