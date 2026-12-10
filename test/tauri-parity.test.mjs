import { describe, expect, it } from 'vitest';
import { checkTauriParity } from '../scripts/tauri-parity.mjs';

const api = 'node_modules/@tauri-apps/api';
const fs = 'node_modules/@tauri-apps/plugin-fs';
const lock = {
  packages: {
    [api]: { version: '2.13.0' },
    [fs]: { version: '2.8.1' },
  },
};
const cargo = [
  ['tauri', '2.13.3'], ['tauri-plugin-fs', '2.8.0'],
].map(([name, version]) => `[[package]]\nname = "${name}"\nversion = "${version}"`).join('\n');

describe('Tauri lockfile parity', () => {
  it('allows patch differences across runtimes', () => {
    expect(checkTauriParity(lock, cargo)).toEqual([]);
  });

  it('reports mismatched, missing and nested API versions', () => {
    const errors = checkTauriParity({ packages: {
      ...lock.packages,
      [`${fs}/${api}`]: { version: '2.14.0' },
      'node_modules/@tauri-apps/plugin-dialog': { version: '2.9.0' },
    } }, cargo.replace('2.8.0', '2.5.2'));
    expect(errors).toHaveLength(3);
    expect(errors.join('\n')).toMatch(/2\.8\.1.*2\.5\.2/);
    expect(errors.join('\n')).toMatch(/2\.14\.0.*2\.13\.0/);
    expect(errors.join('\n')).toMatch(/tauri-plugin-dialog \(missing\)/);
  });
});
