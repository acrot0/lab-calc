import { useState } from 'react';
import { centrifuge } from '../../core/molbio';
import { molarityFromNormality, normality } from '../../core/aqueous';
import { FieldControl, ResultCard } from '../primitives';
import { fmtSci } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';

const read = (value) => value.trim() ? Number(value) : NaN;

export function CentrifugeConversion() {
  const { t, locale } = useI18n();
  const [from, setFrom] = useState('rpm');
  const [value, setValue] = useState('10000');
  const [radius, setRadius] = useState('8.4');
  const [unit, setUnit] = useState('cm');
  const cm = read(radius) / (unit === 'mm' ? 10 : 1);
  let result = null;
  try { result = centrifuge(read(value), cm, from); } catch { /* Pending or invalid input. */ }
  return <section className="moat-library" aria-label={t('moat.centrifuge')}>
    <div className="lc-form-grid">
      <FieldControl kind="segmented" fullWidth label={t('moat.from')} value={from} onChange={(next) => {
        if (result) setValue(String(result[next]));
        setFrom(next);
      }} options={[{ value: 'rpm', label: 'RPM' }, { value: 'rcf', label: 'RCF (×g)' }]} />
      <FieldControl kind="number" label={from === 'rpm' ? 'RPM' : 'RCF (×g)'} value={value} onChange={setValue} min="0" />
      <FieldControl kind="number" label={t('bio.radius')} value={radius} onChange={setRadius} min="0" />
      <FieldControl kind="segmented" label={t('moat.radiusUnit')} value={unit} onChange={(next) => {
        if (Number.isFinite(cm)) setRadius(String(cm * (next === 'mm' ? 10 : 1)));
        setUnit(next);
      }} options={[{ value: 'cm', label: 'cm' }, { value: 'mm', label: 'mm' }]} />
      <FieldControl kind="chips" label={t('moat.template')} value={String(cm)} onChange={(next) => setRadius(String(Number(next) * (unit === 'mm' ? 10 : 1)))}
        options={[8.4, 16, 18].map((r) => ({ value: String(r), label: `${r} cm` }))} />
    </div>
    {result && <ResultCard title={t('moat.centrifuge')} value={fmtSci(from === 'rpm' ? result.rcf : result.rpm, 6)}
      unit={from === 'rpm' ? '×g' : 'RPM'} locale={locale} note={t('moat.rotorNote')} provenance="centrifuge" />}
    {!result && <p role="status">{t('moat.rotorNote')}</p>}
  </section>;
}

export function NormalityConversion({ onApply }) {
  const { t, locale } = useI18n();
  const [from, setFrom] = useState(onApply ? 'normal' : 'molar');
  const [value, setValue] = useState('0.1');
  const [factor, setFactor] = useState('1');
  let result = null;
  try {
    result = from === 'molar' ? normality({ molarity: read(value), n: read(factor) })
      : molarityFromNormality({ normality: read(value), n: read(factor) });
  } catch { /* Pending or invalid input. */ }
  return <section className="moat-library" aria-label={t('moat.normality')}>
    <div className="lc-form-grid">
      <FieldControl kind="segmented" label={t('moat.from')} value={from} onChange={(next) => {
        if (next === from) return;
        if (result !== null) setValue(String(result));
        setFrom(next);
      }} options={[{ value: 'molar', label: 'M (mol/L)' }, { value: 'normal', label: 'N (eq/L)' }]} />
      <FieldControl kind="number" label={t('moat.strength')} value={value} onChange={setValue} min="0" />
      <FieldControl kind="number" label={t('moat.factor')} value={factor} onChange={setFactor} min="1" step="1" />
      <div className="lc-workbench-actions" role="group" aria-label={t('moat.template')}>
        {[['H₂SO₄', 2], ['H₃PO₄', 3], ['Ca(OH)₂', 2]].map(([formula, z]) => <button type="button" key={formula}
          className="lc-btn lc-btn--ghost" onClick={() => setFactor(String(z))}>{formula} · z={z}</button>)}
      </div>
    </div>
    <p>{t('moat.factorNote')}</p>
    {result !== null && <ResultCard title={t('moat.normality')} value={fmtSci(result, 6)} unit={from === 'molar' ? 'eq/L' : 'mol/L'} locale={locale} provenance="normality">
      {onApply && from === 'normal' && <button type="button" className="lc-btn lc-btn--ghost" onClick={() => onApply(String(result))}>{t('moat.useMolarity')}</button>}
    </ResultCard>}
  </section>;
}

export function NormalityDisclosure({ onApply }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <details className="moat-provenance" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{t('moat.normality')}</summary>
    {open && <NormalityConversion onApply={onApply} />}
  </details>;
}
