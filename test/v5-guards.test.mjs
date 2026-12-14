import { it,expect } from 'vitest';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { darkroomErrors, moduleErrors, coreErrors } from '../scripts/arch-guard.mjs';
import { cssVariables } from '../src/ui/palettes.mjs';

it('rejects a blue channel leak and dim ink independently',()=>{
  const css=readFileSync('src/ui/styles/layers/02-tokens.css','utf8');
  const palette=cssVariables('darkroom');
  expect(darkroomErrors(css,palette)).toEqual([]);
  expect(darkroomErrors(css.replace('--ink: #ff0000','--ink: #ff00ff'),palette)).toContain('--ink exceeds red gamut');
  expect(darkroomErrors(css,{...palette,'--text':'#210000'}).join()).toContain('contrast');
});
it('rejects the first line beyond the module budget',()=>{
  expect(moduleErrors('src/ui/App.jsx','void 0;\n'.repeat(451))).toHaveLength(1);
});
it('rejects host APIs and Node imports in scientific engines',()=>{
  const name='src/core/chempad.ts';
  const sf=ts.createSourceFile(name,"import fs from 'node:fs'; document.title='';",ts.ScriptTarget.Latest,true);
  expect(coreErrors(name,sf)).toHaveLength(2);
});

import { voiceAction } from '../src/runtime/voice-bench';
import { readNumberField } from '../src/ui/field-input.mjs';

it('matches whole commands and rejects incidental phrases',()=>{
  expect(voiceAction('下一步。')).toEqual(['next']);
  expect(voiceAction('timer 2.5 min')).toEqual(['timer',150000]);
  expect(voiceAction('不要下一步')).toBeNull();
  expect(voiceAction('timer 0 min')).toBeNull();
});
it('converts quantities at the field boundary and rejects incompatible drops',()=>{
  expect(readNumberField('500 uL','mL')).toBe(.5);
  expect(readNumberField('146.1 mg','g')).toBe(.1461);
  expect(readNumberField('5 g','mL')).toBeNull();
  expect(readNumberField('250/4','mL')).toBe(62.5);
});
