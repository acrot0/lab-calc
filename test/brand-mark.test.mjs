import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { drawIcon, encodePng } from '../scripts/make-icons.mjs';
import { BRAND_GRID, BRAND_LAYERS, FLASK_PATH, flaskSides } from '../src/ui/assets/brand-geometry.mjs';
import BrandMark from '../src/ui/components/BrandMark.jsx';

describe('shared brand mark', () => {
  it('renders the shared flask and only the active strata', () => {
    const svg = renderToStaticMarkup(createElement(BrandMark, { count: 3, pulseKey: 9 }));
    expect(svg).toContain(`viewBox="0 0 ${BRAND_GRID} ${BRAND_GRID}"`);
    expect(svg).toContain(`d="${FLASK_PATH}"`);
    expect(svg).toContain('data-strata="3"');
    expect(svg).toContain('data-pulse-key="9"');
    expect(svg).toMatch(/clip-path="url\(#[^"]+-flask\)"/);
    expect(svg).toContain('var(--accent)');
    const y = BRAND_LAYERS.at(-3).y;
    const [left, right] = flaskSides(y);
    expect(svg).toContain(`d="M${left} ${y}H${right}"`);
    const opacity = [...svg.matchAll(/<rect[^>]+opacity="([.\d]+)"/g)].map((match) => Number(match[1]));
    expect(opacity).toEqual(BRAND_LAYERS.slice(-3).map((layer) => layer.opacity));
    expect(svg).not.toMatch(/#[0-9a-fA-F]{6}|<circle/);
  });

  it('keeps launcher details inside real circular safe areas', () => {
    const size = 108;
    const foreground = drawIcon(size, { variant: 'foreground' });
    const background = drawIcon(size, { variant: 'background' });
    const maskable = drawIcon(size, { maskable: true });
    let minimumY = size;
    let maximumY = -1;
    for (let i = 0; i < size * size; i++) {
      const x = i % size;
      const y = Math.floor(i / size);
      const radius = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2);
      const a = i * 4 + 3;
      if (foreground[a]) {
        minimumY = Math.min(minimumY, y);
        maximumY = Math.max(maximumY, y);
        expect(radius).toBeLessThanOrEqual(33);
      }
      if (radius >= 0.4 * size) {
        expect(maskable.subarray(a - 3, a + 1)).toEqual(background.subarray(a - 3, a + 1));
      }
      if (x === 0 || y === 0 || x === size - 1 || y === size - 1) expect(background[a]).toBe(255);
    }
    expect(maximumY - minimumY + 1).toBeGreaterThanOrEqual(48);
    expect(readFileSync('android/app/src/main/res/mipmap-mdpi/ic_launcher_foreground.png'))
      .toEqual(encodePng(size, size, foreground));
  });
});
