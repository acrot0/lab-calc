import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const DEFAULT_ENTRY = path.resolve(import.meta.dirname, '../../src/ui/styles.css');

function expandCss(entryPath, seen) {
  const resolved = path.resolve(entryPath);
  if (seen.has(resolved)) return '';
  seen.add(resolved);

  const dir = path.dirname(resolved);
  const raw = readFileSync(resolved, 'utf8');

  return raw.replace(
    /\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*(?:'([^']+)'|"([^"]+)"|([^)'"\s]+))\s*\)|'([^']+)'|"([^"]+)")\s*;/g,
    (match, g1, g2, g3, g4, g5) => {
      if (match.startsWith('/*')) return match;
      const spec = g1 ?? g2 ?? g3 ?? g4 ?? g5;
      if (!spec || /^(?:[a-z]+:|\/\/)/i.test(spec)) return match;
      const target = path.resolve(dir, spec);
      if (!spec.startsWith('.') && !existsSync(target)) return match;
      return expandCss(target, seen);
    },
  );
}

/**
 * Recursively expand local `@import` directives starting from a CSS entry file.
 * Preserves raw CSS comments and guards against import cycles.
 */
export function loadStylesCss(entryPath = DEFAULT_ENTRY) {
  return expandCss(entryPath, new Set());
}
