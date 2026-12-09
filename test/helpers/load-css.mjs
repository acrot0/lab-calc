import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';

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

export function mediaRules(css, query) {
  const blocks = [];
  postcss.parse(css).walkAtRules('media', (rule) => {
    if (rule.params === query) blocks.push(rule.toString());
  });
  return blocks.join('\n');
}

export function unconditionalDeclarations(css, selector) {
  const declarations = [];
  postcss.parse(css).walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    for (let parent = rule.parent; parent.type !== 'root'; parent = parent.parent) {
      if (parent.type !== 'atrule' || parent.name !== 'layer') return;
    }
    rule.walkDecls((decl) => { declarations.push(decl.toString()); });
  });
  return declarations.length ? declarations.join(';\n') : null;
}
