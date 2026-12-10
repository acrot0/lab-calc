const api = 'node_modules/@tauri-apps/api';
const topPlugin = /^node_modules\/@tauri-apps\/plugin-([\w-]+)$/;
const majorMinor = (version) => /^(\d+\.\d+)\.\d+(?:[-+].*)?$/.exec(version ?? '')?.[1];

export function checkTauriParity(npmLock, cargoLock) {
  const cargo = new Map();
  for (const block of cargoLock.split(/^\[\[package\]\]/m).slice(1)) {
    const name = /^name\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    const version = /^version\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    if (!name || !version) continue;
    cargo.set(name, [...(cargo.get(name) ?? []), version]);
  }

  const npm = Object.entries(npmLock.packages ?? {});
  const topApi = npmLock.packages?.[api]?.version;
  const errors = [];
  const compare = (name, version, counterpart, versions) => {
    if (majorMinor(version) && versions.length && versions.every((v) => majorMinor(v) === majorMinor(version))) return;
    errors.push(`tauri-parity: ${name} (${version ?? 'missing'}) ↔ ${counterpart} (${versions.join(', ') || 'missing'}). Align major.minor and regenerate package-lock.json and src-tauri/Cargo.lock.`);
  };

  compare(api, topApi, 'tauri', cargo.get('tauri') ?? []);
  for (const [key, { version }] of npm) {
    const plugin = topPlugin.exec(key)?.[1];
    if (plugin) {
      const counterpart = `tauri-plugin-${plugin}`;
      compare(key, version, counterpart, cargo.get(counterpart) ?? []);
    } else if (key.endsWith(`/${api}`)) {
      compare(key, version, api, topApi ? [topApi] : []);
    }
  }
  return errors;
}
