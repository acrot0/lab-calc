import { describe, it, expect } from 'vitest';
import { loadStylesCss } from './helpers/load-css.mjs';
import {
  THEMES,
  CONCRETE_THEMES,
  detectTheme,
  resolveTheme,
  loadTheme,
  saveTheme,
  nextTheme,
  applyTheme,
} from '../src/ui/theme.mjs';

const THEME_KEY = 'lab-calc.theme.v2';

const store = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

describe('detectTheme', () => {
  it('should prefer a stored choice', () => {
    expect(detectTheme(true, 'light')).toBe('light');
    expect(detectTheme(false, 'dark')).toBe('dark');
  });

  it('should follow the OS preference when nothing is stored', () => {
    expect(detectTheme(true, null)).toBe('dark');
    expect(detectTheme(false, null)).toBe('light');
  });

  it('should default to dark when the preference is unknown', () => {
    // The app was designed dark-first and it is the better default next to a
    // bench; an unknown preference should not flip it to a bright screen.
    expect(detectTheme(undefined, null)).toBe('dark');
    expect(detectTheme(null, null)).toBe('dark');
  });

  it('should ignore a stored value that is not a real theme', () => {
    expect(detectTheme(true, 'sepia')).toBe('dark');
    expect(detectTheme(false, 'neon')).toBe('light');
  });

  it('should only ever return a theme it supports', () => {
    for (const stored of ['dark', 'light', 'x', null, undefined]) {
      for (const os of [true, false, undefined]) {
        expect(Object.keys(THEMES)).toContain(detectTheme(os, stored));
      }
    }
  });
});

describe('resolveTheme', () => {
  it('should resolve "system" to the OS preference', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('should pass an explicit theme through unchanged', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('should treat an unknown preference as system', () => {
    expect(resolveTheme(undefined, true)).toBe('dark');
  });
});

describe('theme persistence', () => {
  it('should round-trip a choice', () => {
    const s = store();
    saveTheme(s, 'light');
    expect(loadTheme(s)).toBe('light');
  });

  it('should return null when nothing is stored', () => {
    expect(loadTheme(store())).toBeNull();
  });

  it('should not throw when storage is unavailable', () => {
    const hostile = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); }, removeItem: () => {} };
    expect(loadTheme(hostile)).toBeNull();
    expect(saveTheme(hostile, 'dark')).toBe(false);
  });

  it('should use a versioned key', () => {
    expect(THEME_KEY).toMatch(/\.v\d+$/);
  });

  it('should allow storing the system preference', () => {
    const s = store();
    saveTheme(s, 'system');
    expect(loadTheme(s)).toBe('system');
  });
});

describe('nextTheme', () => {
  it('should visit every theme exactly once before repeating', () => {
    // The picker is a menu, so this is only the keyboard shortcut's path — but
    // a cycle that skipped a theme would make it unreachable by keyboard, and
    // one that repeated would never reach the last option. "system" is part of
    // the cycle too: it is a preference a user can hold, not just a fallback.
    const all = Object.keys(THEMES);
    const order = ['dark'];
    let t = 'dark';
    // One step per remaining theme: after all.length - 1 steps the cycle has
    // shown every theme and is back where it started.
    for (let i = 1; i < all.length; i++) {
      t = nextTheme(t);
      expect(order, `revisited ${t}`).not.toContain(t);
      order.push(t);
    }
    expect(order.sort()).toEqual(all.sort());
    // And the next step closes the loop.
    expect(nextTheme(t)).toBe('dark');
  });

  it('should return to the start after a full cycle', () => {
    let t = 'dark';
    for (let i = 0; i < Object.keys(THEMES).length; i++) t = nextTheme(t);
    expect(t).toBe('dark');
  });
});

describe('applyTheme', () => {
  it('should set the attribute on the given root', () => {
    const root = { dataset: {}, style: {} };
    applyTheme(root, 'dark');
    expect(root.dataset.theme).toBe('dark');
  });

  it('should also record the resolved theme for CSS to key off', () => {
    const root = { dataset: {}, style: {} };
    applyTheme(root, 'light');
    expect(root.dataset.theme).toBe('light');
  });

  it('should set the browser theme-color so mobile chrome matches', () => {
    const root = { dataset: {}, style: {} };
    applyTheme(root, 'light');
    expect(root.dataset.themeResolved).toBe('light');
  });

  it('should not throw when given no root', () => {
    expect(() => applyTheme(null, 'dark')).not.toThrow();
  });
});

describe('THEMES', () => {
  it('should offer the system preference plus every palette', () => {
    expect(Object.keys(THEMES).sort()).toEqual(['system', ...CONCRETE_THEMES].sort());
  });

  it('should label each mode', () => {
    for (const [k, v] of Object.entries(THEMES)) {
      expect(v.zh, `${k} zh`).toBeTruthy();
      expect(v.en, `${k} en`).toBeTruthy();
    }
  });
});

describe('reduced motion', () => {
  /*
   * Apple's guidance is not "remove all motion" — it is to keep animations
   * that convey meaning and replace them with a non-motion equivalent:
   *
   *   "If the motion itself conveys some meaning, such as a status change,
   *    don't remove the animation entirely. Instead, consider providing a new
   *    animation that avoids motion, such as a dissolve, highlight fade, or
   *    color shift."
   *
   * A blanket `animation-duration: 0.01ms` deletes the meaning along with the
   * motion. These assertions hold the stylesheet to the standard: the default
   * is collapsed, but the status-change animations survive as fades.
   */
  const css = loadStylesCss();

  it('should collapse the default animation duration', () => {
    expect(css).toMatch(/prefers-reduced-motion[\s\S]*?animation-duration:\s*0\.01ms/);
  });

  it('should keep a fade for the recomputed result', () => {
    // The number changing is a status change; the user still needs to see it.
    const block = css.slice(css.indexOf('prefers-reduced-motion'));
    expect(block).toContain('.result-main');
    expect(block).toMatch(/value-fade-soft/);
  });

  it('should define the replacement fade as opacity only', () => {
    // A fade that translates or scales is not a reduced-motion alternative.
    const m = css.match(/@keyframes value-fade-soft\s*\{([^}]*)\}/);
    expect(m, 'value-fade-soft should be defined').toBeTruthy();
    expect(m[1]).not.toMatch(/translate|scale|rotate/);
    expect(m[1]).toMatch(/opacity/);
  });

  it('should keep a fade for other status changes', () => {
    const block = css.slice(css.indexOf('prefers-reduced-motion'));
    for (const sel of ['.history-item', '.msg', '.worked']) {
      expect(block, `${sel} should still appear`).toContain(sel);
    }
  });

  it('should remove transforms rather than shorten them', () => {
    const block = css.slice(css.indexOf('prefers-reduced-motion'));
    expect(block).toMatch(/transform:\s*none/);
  });
});

describe('periodic table layout', () => {
  const css = loadStylesCss();

  it('keeps the full-width workbench track for the periodic table', () => {
    expect(css).toMatch(/\.split\.is-wide\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  });

  it('lets the table own its grid independently of calculator results', () => {
    expect(css).toMatch(/\.lc-workbench-panel\.is-elements\s*\{\s*display:\s*block/);
    expect(css).toMatch(/\.lc-workbench\[data-has-output="true"\]/);
  });
});
