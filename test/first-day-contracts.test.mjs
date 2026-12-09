import { describe, expect, it } from 'vitest';
import { createMemoryStorage, createPreferencesStore } from '../src/ui/state/preferences-store';
import { plotSeriesToCsv, toPublicationSvg } from '../src/ui/primitives/SciPlot';
import { instantEval } from '../src/ui/quick-jump.mjs';

describe('first-day shared interfaces', () => {
  it('publishes one coherent preferences snapshot across domain updates and reload', () => {
    const storage = createMemoryStorage();
    const store = createPreferencesStore(storage);
    const seen = [];
    const unsubscribe = store.subscribe(() => seen.push(store.getSnapshot()));
    expect(store.getSnapshot()).toBe(store.getSnapshot());
    store.update({ locale: 'en', density: 'compact', iconStyle: 'filled' });
    expect(seen).toHaveLength(1);
    const reloaded = createPreferencesStore(storage);
    expect(reloaded.getSnapshot()).toEqual(store.getSnapshot());
    unsubscribe();
    store.setLocale('zh');
    expect(seen).toHaveLength(1);
  });

  it('represents curves, measured points and equilibrium markers in one plot spec', () => {
    const spec = {
      xLabel: 'Volume', xUnit: 'mL', yLabel: 'pH',
      series: [
        { id: 'model', label: 'Model', data: [{ x: 1, y: 3 }, { x: 2, y: 8 }] },
        { id: 'measured', label: 'Measured', kind: 'scatter', data: [{ x: 2, y: 7.9 }] },
      ],
      referenceLines: [{ axis: 'x', value: 2, label: 'Equivalence' }],
    };
    const svg = toPublicationSvg(spec);
    expect(svg).toContain('stroke-dasharray="3 3"');
    expect(svg).toContain('Equivalence');
    expect(svg).toContain('Volume (mL)');
    expect(svg).toContain('<circle');
    expect(plotSeriesToCsv(spec)).toContain('7.9');
  });

  it('routes a hydrate, a measured stock, and the documented PBS preset through the core', () => {
    expect(instantEval('CuSO4·5H2O')).toMatchObject({ kind: 'weigh', mode: 'molarMass' });
    expect(instantEval('NaCl 0.1 M 500 mL').massG).toBeCloseTo(2.922, 3);
    expect(instantEval('PBS pH 7.4 1 L')).toMatchObject({
      kind: 'buffer',
      prefillInputs: { recipeId: 'pbs_1x', targetVolumeMl: 1000 },
    });
    expect(instantEval('PBS pH 8.0 1 L')).toBeNull();
  });
});
