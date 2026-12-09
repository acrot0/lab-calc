import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CalculatorWorkbench, ResultCard, WorkbenchPanel } from '../src/ui/primitives';

function render(value) {
  return renderToStaticMarkup(React.createElement(CalculatorWorkbench, {
    schema: {
      id: 'workbench-probe', title: 'Weigh', fields: [],
      compute: () => value, present: (result) => ({ title: 'Mass', value: result, unit: 'g' }),
    },
  }));
}

describe('the shared workbench', () => {
  it('keeps an empty calculation on the single-column layout', () => {
    expect(render(null)).toContain('data-has-output="false"');
  });
  it.each([0, '14.6099'])('retains the readout and opens the results layout for %s', (value) => {
    const html = render(value);
    expect(html).toContain('data-has-output="true"');
    expect(html).toContain('lc-workbench-output');
    expect(html).toContain(`<span class="sr-only">${value}</span>`);
  });
  it('preserves the full-width table surface class', () => {
    expect(renderToStaticMarkup(React.createElement(WorkbenchPanel, { className: 'is-elements' }, 'Table')))
      .toContain('lc-workbench-panel is-elements');
  });
  it('shows an exact paired uncertainty value before any animation', () => {
    const result = renderToStaticMarkup(React.createElement(ResultCard, {
      title: 'Mass', value: '14.6099', unit: 'g', uncertainty: '± 0.00017',
    }));
    expect(result).toContain('<span class="lc-result-value" aria-hidden="true">14.6099</span>');
    expect(result).toContain('± 0.00017');
  });
});
