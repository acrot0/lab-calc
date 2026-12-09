import { useMemo, useState } from 'react';
import { FieldControl, ResultCard, WorkedSteps, SciPlot, PlotToolbar } from '../../primitives';
import { fmt, fmtSci, n } from '../../format.mjs';
import { useI18n } from '../../preferences-bindings.jsx';

export const DEFAULT_PROTEIN_SEQ = 'KVFERCELARTLKRLGMDGYRGISLANWMCLAKWESGYNT';

export function BioProteinFields({ protSeq, setProtSeq, protReduced, setProtReduced, protA280, setProtA280, protPath, setProtPath, protDil, setProtDil }) {
  const { t } = useI18n();
  return (
    <>
      <FieldControl kind="textarea" id="bio-prot-seq" label={t('bio.protSequence')} value={protSeq} onChange={setProtSeq} rows={4} placeholder={DEFAULT_PROTEIN_SEQ} hint={t('bio.protSequenceHint')} fullWidth />
      <FieldControl kind="segmented" label={t('bio.protCysteineState')} value={protReduced ? 'reduced' : 'oxidized'} onChange={(v) => setProtReduced(v === 'reduced')} fullWidth options={[{ value: 'oxidized', label: t('bio.protOxidized') }, { value: 'reduced', label: t('bio.protReduced') }]} />
      <FieldControl kind="number" label={t('bio.protA280')} value={protA280} onChange={setProtA280} min="0" hint={t('bio.protA280Hint')} fullWidth />
      <FieldControl kind="number" label={t('bio.protPathCm')} value={protPath} onChange={setProtPath} min="0" />
      <FieldControl kind="number" label={t('bio.protDilution')} value={protDil} onChange={setProtDil} min="0" />
    </>
  );
}

export function BioProteinResults({ shown, protPath, protDil, onSave }) {
  const { t, locale } = useI18n();
  const [zoomed, setZoomed] = useState(false);
  const [resetZoomSignal, setResetZoomSignal] = useState(0);

  const worked = useMemo(() => {
    if (!shown) return [];
    const activeExt = shown.reduced ? shown.extReduced : shown.extOxidized;
    return [
      { term: 'MW', value: t('common.worked_bioProtMw', { len: fmt(shown.length, 0), mwDa: fmt(shown.mwDa, 2), mwKda: fmt(shown.mwKda, 3) }) },
      { term: 'ε280', value: t('common.worked_bioProtExt', { w: fmt(shown.counts.W, 0), y: fmt(shown.counts.Y, 0), ss: fmt(Math.floor(shown.counts.C / 2), 0), ext: fmtSci(activeExt, 4) }) },
      ...(shown.concMgMl != null ? [{ term: 'c', value: t('common.worked_bioProtConc', { a: fmt(shown.a280, 4), dil: fmt(n(protDil), 2), ext: fmtSci(activeExt, 4), path: fmt(n(protPath), 2), um: fmtSci(shown.concUm, 4), mg: fmtSci(shown.concMgMl, 4) }) }] : []),
      { term: 'pI / GRAVY', value: t('common.worked_bioProtPiGravy', { pI: fmt(shown.pI, 2), q: `${shown.netCharge74 >= 0 ? '+' : ''}${fmt(shown.netCharge74, 2)}`, gravy: fmt(shown.gravy, 3) }) },
    ];
  }, [shown, protPath, protDil, t]);

  const profile = shown.hydropathyProfile ?? [];
  const hasConc = shown.concMgMl != null;

  const plotSpec = useMemo(() => (profile.length > 0 ? {
    title: t('bio.protHydroTitle'),
    xLabel: t('bio.protHydroAxisX'),
    yLabel: t('bio.protHydroAxisY'),
    yDomain: [-4.5, 4.5],
    series: [{ id: 'hydropathy', label: t('bio.protHydroAxisY'), kind: profile.length > 1 ? 'line' : 'scatter', data: profile.map((pt) => ({ x: pt.pos, y: pt.score })) }],
    referenceLines: [{ axis: 'y', value: 0, label: '0' }],
  } : null), [profile, t]);

  return (
    <ResultCard
      title={t('bio.mode_protein')}
      value={hasConc ? fmtSci(shown.concMgMl, 4) : fmtSci(shown.mwKda, 2)}
      raw={hasConc ? shown.concMgMl : shown.mwKda}
      unit={hasConc ? 'mg/mL' : 'kDa'}
      warning={shown.zeroExtinction ? t('bio.protZeroExtWarn') : null}
      note={hasConc
        ? t('bio.protConcNote', { um: fmtSci(shown.concUm, 4), mwKda: fmt(shown.mwKda, 2), pI: fmt(shown.pI, 2) })
        : t('bio.protResultNote', { len: shown.length, mwDa: fmt(shown.mwDa, 1), pI: fmt(shown.pI, 2) })}
      rows={[
        ...(hasConc ? [{ label: t('bio.protConcUm'), value: fmtSci(shown.concUm, 4), unit: 'µM', raw: shown.concUm }] : []),
        { label: t('bio.protMw'), value: `${fmt(shown.mwKda, 2)} kDa (${fmt(shown.mwDa, 1)} Da)`, raw: shown.mwKda },
        { label: t('bio.protLength'), value: `${shown.length} aa`, raw: shown.length },
        { label: t('bio.protPi'), value: fmt(shown.pI, 2), raw: shown.pI },
        { label: t('bio.protCharge74'), value: `${shown.netCharge74 >= 0 ? '+' : ''}${fmt(shown.netCharge74, 2)}`, raw: shown.netCharge74 },
        { label: t('bio.protExtOx'), value: `${fmtSci(shown.extOxidized, 4)} M⁻¹ cm⁻¹ (${fmt(shown.abs01Oxidized, 3)})`, raw: shown.extOxidized },
        { label: t('bio.protExtRed'), value: `${fmtSci(shown.extReduced, 4)} M⁻¹ cm⁻¹ (${fmt(shown.abs01Reduced, 3)})`, raw: shown.extReduced },
        { label: t('bio.protGravy'), value: fmt(shown.gravy, 3), raw: shown.gravy },
        { label: t('bio.protResidues'), value: `W ${shown.counts.W} · Y ${shown.counts.Y} · C ${shown.counts.C} · +R/K ${shown.counts.positive} · −D/E ${shown.counts.negative}` },
      ]}
      onSave={onSave} locale={locale}
    >
      {plotSpec && (
        <div className="lc-plot-block">
          <PlotToolbar title={t('bio.protHydroTitle')} spec={plotSpec} zoomed={zoomed} onResetZoom={() => setResetZoomSignal((v) => v + 1)} locale={locale} />
          <SciPlot {...plotSpec} height={220} onZoomChange={setZoomed} resetZoomSignal={resetZoomSignal} />
          <p className="lc-result-note">{t('bio.protHydroCaption')}</p>
        </div>
      )}
      <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
    </ResultCard>
  );
}
