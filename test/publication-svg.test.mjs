import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { publicationPixelDimensions } from '../src/runtime/svg-raster';
import { toPublicationSvg } from '../src/ui/primitives/SciPlot';

const parser = new (new JSDOM('').window.DOMParser)();
const parse = (markup) => parser.parseFromString(markup, 'image/svg+xml');
const spec = {
  title: '实测 <计划> & 校准',
  xLabel: 'Time', xUnit: 's', yLabel: 'Response',
  xDomain: [-10, 10], yDomain: [-10, 10],
  annotations: ['拟合 y = 2x, R² = 0.99'],
  series: [
    { id: 'measured', label: '实验数据', kind: 'scatter', data: [
      { x: -9, y: 9 }, { x: -8, y: 8 }, { x: 9, y: 9 }, { x: 8, y: 8 },
      { x: -9, y: -9 }, { x: -8, y: -8 }, { x: -200, y: -200 },
      { x: 200, y: -200 }, { x: NaN, y: 0 },
    ] },
    { id: 'fit', label: '拟合曲线', dashed: true, data: [{ x: -20, y: 9 }, { x: 0, y: 8 }, { x: 20, y: 9 }] },
  ],
  referenceLines: [{ axis: 'x', value: -2, label: '等当点' }],
};

describe('publication graphics', () => {
  it.each([
    ['nature-single', 89, 62, 7, 8, 9],
    ['acs-single', 84, 58, 7, 8, 9],
    ['nature-double', 183, 96, 8, 9, 10],
    ['gbt-zh', 75, 56, 7.5, 8.5, 9.5],
  ])('writes %s as an editable seven-layer SVG with its physical point sizes', (preset, w, h, tick, axis, title) => {
    const doc = parse(toPublicationSvg(spec, { preset }));
    const root = doc.documentElement;
    expect(root.localName).toBe('svg');
    expect(root.getAttribute('width')).toBe(w + 'mm');
    expect(root.getAttribute('height')).toBe(h + 'mm');
    const [, , viewW, viewH] = root.getAttribute('viewBox').split(' ').map(Number);
    expect(viewW).toBeCloseTo(w * 96 / 25.4, 2);
    expect(viewH).toBeCloseTo(h * 96 / 25.4, 2);
    expect(Array.from(root.children, ({ localName, id }) => id || localName)).toEqual([
      'defs', 'background', 'grid', 'axes', 'reference-lines', 'data-series', 'annotations', 'legend',
    ]);
    expect(doc.querySelector('defs clipPath[id="lc-plot-clip"] rect')).not.toBeNull();
    for (const id of ['reference-lines', 'data-series']) {
      expect(doc.getElementById(id).getAttribute('clip-path')).toBe('url(#lc-plot-clip)');
    }
    expect(doc.querySelector('[data-series-id="fit"] path').getAttribute('stroke-dasharray')).toBe('4 3');
    expect(doc.querySelectorAll('[data-series-id="measured"] circle')).toHaveLength(8);
    expect(doc.querySelectorAll('style, tspan')).toHaveLength(0);
    const texts = [...doc.querySelectorAll('text')];
    for (const node of texts) {
      for (const attr of ['font-family', 'font-size', 'fill', 'text-anchor']) expect(node.getAttribute(attr)).toBeTruthy();
      if (preset === 'gbt-zh') expect(node.getAttribute('font-family')).toContain('SimSun');
      expect(node.childElementCount).toBe(0);
    }
    const px = (label) => Number(texts.find((node) => node.textContent === label)?.getAttribute('font-size'));
    expect(px('−10')).toBeCloseTo(tick * 96 / 72, 2);
    expect(px('Time (s)')).toBeCloseTo(axis * 96 / 72, 2);
    expect(px(spec.title)).toBeCloseTo(title * 96 / 72, 2);
    expect(doc.getElementById('annotations').textContent).toContain('R² = 0.99');
    expect(doc.getElementById('annotations').textContent).toContain('等当点');
  });

  it('chooses the sparse corner after excluding points clipped from the visible plot', () => {
    const doc = parse(toPublicationSvg(spec));
    expect(doc.querySelector('#legend [data-corner]').getAttribute('data-corner')).toBe('bottom-right');
    expect([...doc.querySelectorAll('#legend text')].map((node) => node.textContent)).toEqual(['实验数据', '拟合曲线']);
    expect(parse(toPublicationSvg({ ...spec, series: spec.series.slice(0, 1) })).getElementById('legend').children).toHaveLength(0);
  });

  it('rounds 300/600 DPI physical pixels and bounds the canvas without changing presets', () => {
    expect(publicationPixelDimensions({ widthMm: 89, heightMm: 62, dpi: 300 })).toEqual({ width: 1051, height: 732 });
    expect(publicationPixelDimensions({ widthMm: 89, heightMm: 62 })).toEqual({ width: 2102, height: 1465 });
    expect(publicationPixelDimensions({ widthMm: 183, heightMm: 96 })).toEqual({ width: 4323, height: 2268 });
    expect(publicationPixelDimensions({ widthMm: 5000, heightMm: 60 })).toEqual({ width: 4500, height: 1417 });
    for (const widthMm of [-1, 0, NaN, Infinity]) {
      expect(() => publicationPixelDimensions({ widthMm, heightMm: 62 })).toThrow(RangeError);
    }
  });
});
