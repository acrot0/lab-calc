import { useState } from 'react';
import { CULTURE_PLATES, plateSeeding } from '../../core/molbio';
import { FieldControl } from '../primitives';
import { errorMessage } from '../errors.mjs';
import { fmtSci, n } from '../format.mjs';
import { useI18n } from '../preferences-bindings.jsx';

export default function CellPlatePlanner({ livePerMl, initial, onSave }) {
  const { t } = useI18n();
  const [plate, setPlate] = useState(String(initial?.plate ?? 96));
  const [wells, setWells] = useState(String(initial?.wells ?? 96));
  const [cells, setCells] = useState(String(initial?.cellsPerWell ?? ''));
  const [volume, setVolume] = useState(String(initial?.volumePerWellMl ?? ''));
  const [excess, setExcess] = useState(String(initial?.excessPercent ?? 10));
  const inputs = { livePerMl, plate: n(plate), wells: n(wells), cellsPerWell: n(cells), volumePerWellMl: n(volume), excessPercent: n(excess) };
  let result;
  let error;
  if (cells.trim() && volume.trim()) {
    try { result = plateSeeding(inputs); } catch (cause) { error = errorMessage(cause, t); }
  }
  return (
    <section className="lc-workbench-panel">
      <h3>{t('bench.cellPlate')}</h3>
      <div className="lc-form-grid">
        <FieldControl kind="select" label={t('bench.plateSize')} value={plate}
          onChange={(size) => { setPlate(size); setWells(size); }}
          options={CULTURE_PLATES.map((size) => ({ value: String(size), label: t('bench.nWells', { n: size }) }))} />
        <FieldControl kind="number" label={t('bench.usedWells')} value={wells} onChange={setWells} min="1" max={plate} step="1" />
        <FieldControl kind="number" label={t('bench.cellsPerWell')} value={cells} onChange={setCells} min="0" />
        <FieldControl kind="number" label={t('bench.volumePerWell')} value={volume} onChange={setVolume} min="0" unit="mL" />
        <FieldControl kind="number" label={t('lab.excess')} value={excess} onChange={setExcess} min="0" unit="%" />
      </div>
      {error && <p role="alert" className="lc-banner lc-banner--warn">{error}</p>}
      {result && <>
        <p>{t('bench.plateVolumes', { suspension: fmtSci(result.suspensionMl, 5), medium: fmtSci(result.mediumMl, 5), total: fmtSci(result.totalMl, 5) })}</p>
        <button type="button" className="lc-btn lc-btn--primary" onClick={() => onSave(inputs, result)}>{t('common.save')}</button>
      </>}
    </section>
  );
}
