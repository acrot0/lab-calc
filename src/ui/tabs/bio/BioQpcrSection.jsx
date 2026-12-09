import { useEffect, useMemo, useRef, useState } from 'react';
import { qpcrEfficiency } from '../../../core/molbio';
import { arrayMax } from '../../../core/branded';
import { FieldControl, ResultCard, WorkedSteps } from '../../primitives';
import DiagramToolbar from '../../components/DiagramToolbar.jsx';
import { fmt, n } from '../../format.mjs';
import { useI18n } from '../../preferences-bindings.jsx';
import { Icons } from '../../icons.jsx';

export const DEFAULT_QPCR_SAMPLES = [
  { name: 'Treated 1', targetCt: '21.8, 21.9, 21.7', refCt: '18.6, 18.5, 18.7' },
  { name: 'Treated 2', targetCt: '26.1, 26.3, 26.0', refCt: '18.4, 18.5, 18.3' },
];

export function BioQpcrFields({ targetEff, setTargetEff, refEff, setRefEff, ctrlTarget, setCtrlTarget, ctrlRef, setCtrlRef, samples, setSamples }) {
  const { t } = useI18n();
  const [targetSlope, setTargetSlope] = useState('');
  const [refSlope, setRefSlope] = useState('');

  const targetSlopeInfo = useMemo(() => {
    if (!String(targetSlope).trim()) return null;
    try { return qpcrEfficiency(n(targetSlope)); } catch { return null; }
  }, [targetSlope]);

  const refSlopeInfo = useMemo(() => {
    if (!String(refSlope).trim()) return null;
    try { return qpcrEfficiency(n(refSlope)); } catch { return null; }
  }, [refSlope]);

  useEffect(() => { if (targetSlopeInfo) setTargetEff(targetSlopeInfo.efficiency.toFixed(4)); }, [targetSlopeInfo, setTargetEff]);
  useEffect(() => { if (refSlopeInfo) setRefEff(refSlopeInfo.efficiency.toFixed(4)); }, [refSlopeInfo, setRefEff]);

  return (
    <>
      <FieldControl kind="number" label={t('bio.qpcrTargetEff')} value={targetEff} onChange={setTargetEff} min="1" hint={t('bio.qpcrTargetEffHint')} />
      <FieldControl kind="number" label={t('bio.qpcrRefEff')} value={refEff} onChange={setRefEff} min="1" hint={t('bio.qpcrRefEffHint')} />
      <FieldControl kind="number" label={t('bio.qpcrTargetSlope')} value={targetSlope} onChange={setTargetSlope} hint={targetSlopeInfo ? `E = ${fmt(targetSlopeInfo.efficiency, 3)} (${fmt(targetSlopeInfo.efficiencyPct, 1)}%)` : t('bio.qpcrSlopeHint')} />
      <FieldControl kind="number" label={t('bio.qpcrRefSlope')} value={refSlope} onChange={setRefSlope} hint={refSlopeInfo ? `E = ${fmt(refSlopeInfo.efficiency, 3)} (${fmt(refSlopeInfo.efficiencyPct, 1)}%)` : t('bio.qpcrSlopeHint')} />
      <FieldControl kind="text" id="bio-qpcr-ctrl-target" label={t('bio.qpcrCtrlTarget')} value={ctrlTarget} onChange={setCtrlTarget} hint={t('bio.qpcrCtHint')} />
      <FieldControl kind="text" id="bio-qpcr-ctrl-ref" label={t('bio.qpcrCtrlRef')} value={ctrlRef} onChange={setCtrlRef} hint={t('bio.qpcrCtHint')} />
      <FieldControl
        kind="table" label={t('bio.qpcrSamplesLabel')} value={samples} onChange={setSamples} fullWidth
        columns={[
          { key: 'name', label: t('bio.qpcrColSample'), placeholder: 'Sample 1' },
          { key: 'targetCt', label: t('bio.qpcrColTargetCt'), placeholder: '22.0, 22.1, 21.9' },
          { key: 'refCt', label: t('bio.qpcrColRefCt'), placeholder: '18.5, 18.6, 18.4' },
        ]}
      />
    </>
  );
}

export function BioQpcrResults({ shown, onSave, theme = 'dark' }) {
  const { t, locale } = useI18n();
  const qpcrSvgRef = useRef(null);

  const worked = useMemo(() => {
    if (!shown) return [];
    const first = shown.results?.[0];
    return [
      { term: 'ΔCt (Ctrl)', value: t('common.worked_bioQpcrCtrl', { target: fmt(shown.controlTarget.mean, 2), ref: fmt(shown.controlRef.mean, 2), dct: fmt(shown.controlDeltaCt, 2) }) },
      ...(first ? [
        { term: 'Livak', value: t('common.worked_bioQpcrLivak', { name: first.name, ddct: fmt(first.ddCt, 2), fc: fmt(first.livakFoldChange, 3) }) },
        { term: 'Pfaffl', value: t('common.worked_bioQpcrPfaffl', { name: first.name, et: fmt(shown.targetEff, 3), dt: fmt(first.dCtTarget, 2), er: fmt(shown.refEff, 3), dr: fmt(first.dCtRef, 2), fc: fmt(first.pfafflFoldChange, 3) }) },
      ] : []),
    ];
  }, [shown, t]);

  const miqeOk = shown.targetMiqeOk && shown.refMiqeOk;
  const firstRow = shown.results?.[0];
  const chartRows = [
    { name: t('bio.qpcrChartBaseline'), fc: 1.0, isControl: true },
    ...(shown.results ?? []).map((row) => ({ name: row.name, fc: row.pfafflFoldChange, isControl: false })),
  ];
  const xMax = Math.max(1.5, arrayMax(chartRows.map((r) => (Number.isFinite(r.fc) ? r.fc : 1)))) * 1.15;
  const svgW = 520, barH = 22, rowGap = 10, pad = { l: 112, r: 62, t: 28, b: 36 };
  const plotW = svgW - pad.l - pad.r;
  const plotH = Math.max(70, chartRows.length * (barH + rowGap) - rowGap);
  const svgH = pad.t + pad.b + plotH;
  const xOf = (v) => pad.l + (Math.max(0, v) / xMax) * plotW;
  const xTickVals = Array.from({ length: 5 }, (_, i) => (i / 4) * xMax);
  const baseLineX = xOf(1.0);

  return (
    <ResultCard
      title={t('bio.mode_qpcr')} value={firstRow ? fmt(firstRow.pfafflFoldChange, 3) : '—'} raw={firstRow?.pfafflFoldChange} unit="×"
      warning={!miqeOk ? t('bio.qpcrMiqeWarn', { target: fmt(shown.targetEffPct, 1), ref: fmt(shown.refEffPct, 1) }) : null}
      note={t('bio.qpcrNote', { targetEff: fmt(shown.targetEffPct, 1), refEff: fmt(shown.refEffPct, 1), ctrlDeltaCt: fmt(shown.controlDeltaCt, 2) })}
      rows={[
        { label: t('bio.qpcrCtrlDeltaCt'), value: fmt(shown.controlDeltaCt, 2), raw: shown.controlDeltaCt },
        { label: t('bio.qpcrTargetEffPct'), value: `${fmt(shown.targetEffPct, 1)}% (${fmt(shown.targetEff, 3)})`, raw: shown.targetEffPct },
        { label: t('bio.qpcrRefEffPct'), value: `${fmt(shown.refEffPct, 1)}% (${fmt(shown.refEff, 3)})`, raw: shown.refEffPct },
        ...(firstRow ? [{ label: firstRow.name, value: `${fmt(firstRow.pfafflFoldChange, 3)}× (${t('bio.qpcrColLivak')} ${fmt(firstRow.livakFoldChange, 3)}×)`, raw: firstRow.pfafflFoldChange }] : []),
      ]}
      onSave={onSave} locale={locale}
    >
      <div className="row" style={{ alignItems: 'center' }}>
        <span className={`inv-badge ${miqeOk ? 'is-ok' : 'is-expiring'}`}>
          {miqeOk ? <Icons.check /> : <Icons.warning />}
          <span>{t(miqeOk ? 'bio.qpcrMiqeOk' : 'bio.qpcrMiqeWarnBadge', { target: fmt(shown.targetEffPct, 1), ref: fmt(shown.refEffPct, 1) })}</span>
        </span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="series-table">
          <thead>
            <tr>
              <th scope="col">{t('bio.qpcrColSample')}</th>
              <th scope="col">{`${t('bio.qpcrColTargetCt')} (${t('bio.qpcrColCtMeanSd')})`}</th>
              <th scope="col">{`${t('bio.qpcrColRefCt')} (${t('bio.qpcrColCtMeanSd')})`}</th>
              <th scope="col">{t('bio.qpcrColDdCt')}</th><th scope="col">{t('bio.qpcrColLivak')}</th>
              <th scope="col">{t('bio.qpcrColPfaffl')}</th><th scope="col">{t('bio.qpcrColLog2Fc')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.results.map((row, idx) => (
              <tr key={`${row.name}-${idx}`}>
                <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>{row.name}</th>
                <td className="mono">{`${fmt(row.targetMean, 2)} ± ${fmt(row.targetSd, 2)}`}</td>
                <td className="mono">{`${fmt(row.refMean, 2)} ± ${fmt(row.refSd, 2)}`}</td>
                <td className="mono">{`${row.ddCt >= 0 ? '+' : ''}${fmt(row.ddCt, 2)}`}</td>
                <td className="mono">{`${fmt(row.livakFoldChange, 3)}×`}</td>
                <td className="mono" style={{ fontWeight: 600 }}>{`${fmt(row.pfafflFoldChange, 3)}×`}</td>
                <td className="mono">{`${row.log2FoldChange >= 0 ? '+' : ''}${fmt(row.log2FoldChange, 2)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <figure className="diagram">
        <svg ref={qpcrSvgRef} viewBox={`0 0 ${svgW} ${svgH}`} className="diagram-svg" role="img" aria-label={t('bio.qpcrChartTitle')} preserveAspectRatio="xMidYMid meet">
          {xTickVals.slice(1).map((val, idx) => <line key={`gx-${idx}`} data-role="grid" x1={xOf(val)} y1={pad.t} x2={xOf(val)} y2={pad.t + plotH} stroke="var(--border)" strokeWidth="1" strokeDasharray="2 3" />)}
          <line x1={baseLineX} y1={pad.t - 4} x2={baseLineX} y2={pad.t + plotH} className="diagram-guide" />
          <text x={baseLineX} y={pad.t - 9} textAnchor="middle" fill="var(--text-dim)" fontSize="9">{t('bio.qpcrChartBaseline')}</text>
          {chartRows.map((row, idx) => {
            const y = pad.t + idx * (barH + rowGap), w = Math.max(2, xOf(row.fc) - pad.l);
            return (
              <g key={`bar-${idx}`}>
                <text x={pad.l - 8} y={y + barH / 2 + 3} textAnchor="end" fill={row.isControl ? 'var(--text-dim)' : 'var(--text)'} fontSize="10" fontWeight={row.isControl ? '400' : '600'}>{row.name.length > 14 ? `${row.name.slice(0, 13)}…` : row.name}</text>
                <rect x={pad.l} y={y + 2} width={w} height={barH - 4} rx={3} fill={row.isControl ? 'var(--text-dim)' : 'var(--accent)'} fillOpacity={row.isControl ? 0.35 : (row.fc >= 1 ? 0.9 : 0.55)} stroke={row.isControl ? 'var(--border-strong)' : 'none'} strokeWidth={row.isControl ? '1' : '0'} />
                <text x={pad.l + w + 6} y={y + barH / 2 + 3} textAnchor="start" fill="var(--text-mid)" fontSize="10" fontFamily="var(--font-num)">{`${fmt(row.fc, 2)}×`}</text>
              </g>
            );
          })}
          <g className="diagram-axis">
            <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + plotH} />
            <line x1={pad.l} y1={pad.t + plotH} x2={pad.l + plotW} y2={pad.t + plotH} />
            {xTickVals.map((val, idx) => (
              <g key={`xt-${idx}`}>
                <line x1={xOf(val)} y1={pad.t + plotH} x2={xOf(val)} y2={pad.t + plotH + 4} />
                <text x={xOf(val)} y={pad.t + plotH + 15} textAnchor="middle">{fmt(val, 2)}</text>
              </g>
            ))}
            <text x={pad.l + plotW / 2} y={svgH - 6} textAnchor="middle" className="diagram-axis-label">{t('bio.qpcrChartAxisX')}</text>
          </g>
        </svg>
        <div className="diagram-foot"><figcaption className="diagram-caption">{t('bio.qpcrChartCaption')}</figcaption></div>
        <DiagramToolbar svgRef={qpcrSvgRef} filenameBase="qpcr-fold-change" title={t('bio.qpcrChartTitle')} theme={theme} />
      </figure>
      <WorkedSteps steps={worked} label={t('common.worked')} locale={locale} />
    </ResultCard>
  );
}
