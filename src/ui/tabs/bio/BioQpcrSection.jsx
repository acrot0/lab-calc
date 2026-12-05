import React, { useState, useEffect, useMemo, useRef } from 'react';
import { qpcrEfficiency } from '../../../calc/bio.mjs';
import { NumField, Result, Warn } from '../../components/Fields.jsx';
import { fmt, n } from '../../format.mjs';
import { useI18n } from '../../LocaleContext.jsx';
import { Icons } from '../../icons.jsx';
import DiagramToolbar from '../../components/DiagramToolbar.jsx';

export const DEFAULT_QPCR_SAMPLES = [
  { name: 'Treated 1', targetCt: '21.8, 21.9, 21.7', refCt: '18.6, 18.5, 18.7' },
  { name: 'Treated 2', targetCt: '26.1, 26.3, 26.0', refCt: '18.4, 18.5, 18.3' },
];

export function BioQpcrFields({
  targetEff,
  setTargetEff,
  refEff,
  setRefEff,
  ctrlTarget,
  setCtrlTarget,
  ctrlRef,
  setCtrlRef,
  samples,
  setSamples,
}) {
  const { t } = useI18n();
  const [qpcrTargetSlope, setQpcrTargetSlope] = useState('');
  const [qpcrRefSlope, setQpcrRefSlope] = useState('');

  const targetSlopeInfo = useMemo(() => {
    if (String(qpcrTargetSlope).trim() === '') return null;
    try {
      return qpcrEfficiency(n(qpcrTargetSlope));
    } catch {
      return null;
    }
  }, [qpcrTargetSlope]);

  const refSlopeInfo = useMemo(() => {
    if (String(qpcrRefSlope).trim() === '') return null;
    try {
      return qpcrEfficiency(n(qpcrRefSlope));
    } catch {
      return null;
    }
  }, [qpcrRefSlope]);

  useEffect(() => {
    if (targetSlopeInfo) {
      setTargetEff(targetSlopeInfo.efficiency.toFixed(4));
    }
  }, [targetSlopeInfo, setTargetEff]);

  useEffect(() => {
    if (refSlopeInfo) {
      setRefEff(refSlopeInfo.efficiency.toFixed(4));
    }
  }, [refSlopeInfo, setRefEff]);

  function updateQpcrSample(index, field, val) {
    setSamples((prev) => prev.map((row, idx) => (idx === index ? { ...row, [field]: val } : row)));
  }

  function addQpcrSample() {
    setSamples((prev) => [
      ...prev,
      { name: `Sample ${prev.length + 1}`, targetCt: '22.0, 22.1, 21.9', refCt: '18.5, 18.6, 18.4' },
    ]);
  }

  function removeQpcrSample(index) {
    setSamples((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== index)));
  }

  return (
    <>
      <div className="row">
        <NumField
          label={t('bio.qpcrTargetEff')}
          value={targetEff}
          onChange={setTargetEff}
          min="1"
          hint={t('bio.qpcrTargetEffHint')}
        />
        <NumField
          label={t('bio.qpcrRefEff')}
          value={refEff}
          onChange={setRefEff}
          min="1"
          hint={t('bio.qpcrRefEffHint')}
        />
      </div>

      <div className="row">
        <div style={{ minWidth: 0 }}>
          <NumField
            label={t('bio.qpcrTargetSlope')}
            value={qpcrTargetSlope}
            onChange={setQpcrTargetSlope}
            hint={t('bio.qpcrSlopeHint')}
          />
          {targetSlopeInfo && (
            <div className="chip-row" style={{ marginTop: 'calc(-1 * var(--s2))', marginBottom: 'var(--s3)', alignItems: 'center' }}>
              <span className="primer-stat-badge">
                {`E = ${fmt(targetSlopeInfo.efficiency, 3)} (${fmt(targetSlopeInfo.efficiencyPct, 1)}%)`}
              </span>
              <button
                type="button"
                className="chip"
                onClick={() => setTargetEff(targetSlopeInfo.efficiency.toFixed(4))}
              >
                {t('bio.qpcrApplySlope')}
              </button>
            </div>
          )}
        </div>
        <div style={{ minWidth: 0 }}>
          <NumField
            label={t('bio.qpcrRefSlope')}
            value={qpcrRefSlope}
            onChange={setQpcrRefSlope}
            hint={t('bio.qpcrSlopeHint')}
          />
          {refSlopeInfo && (
            <div className="chip-row" style={{ marginTop: 'calc(-1 * var(--s2))', marginBottom: 'var(--s3)', alignItems: 'center' }}>
              <span className="primer-stat-badge">
                {`E = ${fmt(refSlopeInfo.efficiency, 3)} (${fmt(refSlopeInfo.efficiencyPct, 1)}%)`}
              </span>
              <button
                type="button"
                className="chip"
                onClick={() => setRefEff(refSlopeInfo.efficiency.toFixed(4))}
              >
                {t('bio.qpcrApplySlope')}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="row">
        <div className="field">
          <label htmlFor="bio-qpcr-ctrl-target">{t('bio.qpcrCtrlTarget')}</label>
          <input
            id="bio-qpcr-ctrl-target"
            type="text"
            value={ctrlTarget}
            spellCheck="false"
            onChange={(e) => setCtrlTarget(e.target.value)}
            style={{ fontFamily: 'var(--font-num)' }}
          />
          <div className="hint">{t('bio.qpcrCtHint')}</div>
        </div>
        <div className="field">
          <label htmlFor="bio-qpcr-ctrl-ref">{t('bio.qpcrCtrlRef')}</label>
          <input
            id="bio-qpcr-ctrl-ref"
            type="text"
            value={ctrlRef}
            spellCheck="false"
            onChange={(e) => setCtrlRef(e.target.value)}
            style={{ fontFamily: 'var(--font-num)' }}
          />
          <div className="hint">{t('bio.qpcrCtHint')}</div>
        </div>
      </div>

      <div style={{ marginTop: 'var(--s2)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--s2)', marginBottom: 'var(--s2)' }}>
          <span className="field-label">{t('bio.qpcrSamplesLabel')}</span>
          <button type="button" className="ghost" onClick={addQpcrSample}>
            <Icons.add />
            <span>{t('bio.qpcrAddSample')}</span>
          </button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="series-table">
            <thead>
              <tr>
                <th scope="col">{t('bio.qpcrColSample')}</th>
                <th scope="col">{t('bio.qpcrColTargetCt')}</th>
                <th scope="col">{t('bio.qpcrColRefCt')}</th>
                <th scope="col" className="sr-only">{t('bio.qpcrRemoveSample')}</th>
              </tr>
            </thead>
            <tbody>
              {samples.map((row, idx) => (
                <tr key={idx}>
                  <td>
                    <input
                      type="text"
                      value={row.name}
                      aria-label={`${t('bio.qpcrColSample')} ${idx + 1}`}
                      onChange={(e) => updateQpcrSample(idx, 'name', e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      value={row.targetCt}
                      spellCheck="false"
                      aria-label={`${t('bio.qpcrColTargetCt')} ${idx + 1}`}
                      onChange={(e) => updateQpcrSample(idx, 'targetCt', e.target.value)}
                      style={{ fontFamily: 'var(--font-num)' }}
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      value={row.refCt}
                      spellCheck="false"
                      aria-label={`${t('bio.qpcrColRefCt')} ${idx + 1}`}
                      onChange={(e) => updateQpcrSample(idx, 'refCt', e.target.value)}
                      style={{ fontFamily: 'var(--font-num)' }}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => removeQpcrSample(idx)}
                      disabled={samples.length <= 1}
                      aria-label={t('bio.qpcrRemoveSample')}
                      title={t('bio.qpcrRemoveSample')}
                    >
                      <Icons.remove />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export function BioQpcrResults({ shown, theme = 'dark' }) {
  const { t } = useI18n();
  const qpcrSvgRef = useRef(null);

  const worked = useMemo(() => {
    if (!shown) return null;
    const firstRow = shown.results?.[0];
    return [
      {
        term: 'ΔCt (Ctrl)',
        value: t('common.worked_bioQpcrCtrl', {
          target: fmt(shown.controlTarget.mean, 2),
          ref: fmt(shown.controlRef.mean, 2),
          dct: fmt(shown.controlDeltaCt, 2),
        }),
      },
      ...(firstRow ? [
        {
          term: 'Livak',
          value: t('common.worked_bioQpcrLivak', {
            name: firstRow.name,
            ddct: fmt(firstRow.ddCt, 2),
            fc: fmt(firstRow.livakFoldChange, 3),
          }),
        },
        {
          term: 'Pfaffl',
          value: t('common.worked_bioQpcrPfaffl', {
            name: firstRow.name,
            et: fmt(shown.targetEff, 3),
            dt: fmt(firstRow.dCtTarget, 2),
            er: fmt(shown.refEff, 3),
            dr: fmt(firstRow.dCtRef, 2),
            fc: fmt(firstRow.pfafflFoldChange, 3),
          }),
        },
      ] : []),
    ];
  }, [shown, t]);

  const miqeOk = shown.targetMiqeOk && shown.refMiqeOk;
  const firstRow = shown.results?.[0];
  const chartRows = [
    { name: t('bio.qpcrChartBaseline'), fc: 1.0, isControl: true },
    ...(shown.results ?? []).map((row) => ({
      name: row.name,
      fc: row.pfafflFoldChange,
      isControl: false,
    })),
  ];
  const maxFc = Math.max(1.5, ...chartRows.map((r) => (Number.isFinite(r.fc) ? r.fc : 1)));
  const xMax = maxFc * 1.15;
  const svgW = 520;
  const barH = 22;
  const rowGap = 10;
  const pad = { l: 112, r: 62, t: 28, b: 36 };
  const plotW = svgW - pad.l - pad.r;
  const plotH = Math.max(70, chartRows.length * (barH + rowGap) - rowGap);
  const svgH = pad.t + pad.b + plotH;
  const xOf = (v) => pad.l + (Math.max(0, v) / xMax) * plotW;
  const xTickVals = Array.from({ length: 5 }, (_, i) => (i / 4) * xMax);
  const baseLineX = xOf(1.0);

  return (
    <div>
      <div className="row" style={{ marginTop: 'var(--s3)', alignItems: 'center' }}>
        <span className={`inv-badge ${miqeOk ? 'is-ok' : 'is-expiring'}`}>
          {miqeOk ? <Icons.check /> : <Icons.warning />}
          <span>
            {t(miqeOk ? 'bio.qpcrMiqeOk' : 'bio.qpcrMiqeWarnBadge', {
              target: fmt(shown.targetEffPct, 1),
              ref: fmt(shown.refEffPct, 1),
            })}
          </span>
        </span>
      </div>

      {!miqeOk && (
        <Warn>
          {t('bio.qpcrMiqeWarn', {
            target: fmt(shown.targetEffPct, 1),
            ref: fmt(shown.refEffPct, 1),
          })}
        </Warn>
      )}

      <Result
        value={firstRow ? fmt(firstRow.pfafflFoldChange, 3) : '—'}
        unit="×"
        worked={worked}
        workedLabel={t('common.worked')}
        note={t('bio.qpcrNote', {
          targetEff: fmt(shown.targetEffPct, 1),
          refEff: fmt(shown.refEffPct, 1),
          ctrlDeltaCt: fmt(shown.controlDeltaCt, 2),
        })}
        rows={[
          [t('bio.qpcrCtrlDeltaCt'), fmt(shown.controlDeltaCt, 2)],
          [t('bio.qpcrTargetEffPct'), `${fmt(shown.targetEffPct, 1)}% (${fmt(shown.targetEff, 3)})`],
          [t('bio.qpcrRefEffPct'), `${fmt(shown.refEffPct, 1)}% (${fmt(shown.refEff, 3)})`],
          ...(firstRow ? [[
            firstRow.name,
            `${fmt(firstRow.pfafflFoldChange, 3)}× (${t('bio.qpcrColLivak')} ${fmt(firstRow.livakFoldChange, 3)}×)`,
          ]] : []),
        ]}
      />

      <div className="result" style={{ overflowX: 'auto' }}>
        <div className="result-note">{t('bio.qpcrTableTitle')}</div>
        <table className="series-table">
          <thead>
            <tr>
              <th scope="col">{t('bio.qpcrColSample')}</th>
              <th scope="col">{`${t('bio.qpcrColTargetCt')} (${t('bio.qpcrColCtMeanSd')})`}</th>
              <th scope="col">{`${t('bio.qpcrColRefCt')} (${t('bio.qpcrColCtMeanSd')})`}</th>
              <th scope="col">{t('bio.qpcrColDdCt')}</th>
              <th scope="col">{t('bio.qpcrColLivak')}</th>
              <th scope="col">{t('bio.qpcrColPfaffl')}</th>
              <th scope="col">{t('bio.qpcrColLog2Fc')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.results.map((row, idx) => (
              <tr key={`${row.name}-${idx}`}>
                <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>{row.name}</th>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                  {`${fmt(row.targetMean, 2)} ± ${fmt(row.targetSd, 2)}`}
                </td>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                  {`${fmt(row.refMean, 2)} ± ${fmt(row.refSd, 2)}`}
                </td>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                  {`${row.ddCt >= 0 ? '+' : ''}${fmt(row.ddCt, 2)}`}
                </td>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                  {`${fmt(row.livakFoldChange, 3)}×`}
                </td>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                  {`${fmt(row.pfafflFoldChange, 3)}×`}
                </td>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                  {`${row.log2FoldChange >= 0 ? '+' : ''}${fmt(row.log2FoldChange, 2)}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <figure className="diagram">
        <svg
          ref={qpcrSvgRef}
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="diagram-svg"
          role="img"
          aria-label={t('bio.qpcrChartTitle')}
          preserveAspectRatio="xMidYMid meet"
        >
          {xTickVals.slice(1).map((val, idx) => (
            <line
              key={`gx-${idx}`}
              data-role="grid"
              x1={xOf(val)}
              y1={pad.t}
              x2={xOf(val)}
              y2={pad.t + plotH}
              stroke="var(--border)"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
          ))}

          <line
            x1={baseLineX}
            y1={pad.t - 4}
            x2={baseLineX}
            y2={pad.t + plotH}
            className="diagram-guide"
          />
          <text
            x={baseLineX}
            y={pad.t - 9}
            textAnchor="middle"
            fill="var(--text-dim)"
            fontSize="9"
          >
            {t('bio.qpcrChartBaseline')}
          </text>

          {chartRows.map((row, idx) => {
            const y = pad.t + idx * (barH + rowGap);
            const w = Math.max(2, xOf(row.fc) - pad.l);
            const shortName = row.name.length > 14 ? `${row.name.slice(0, 13)}…` : row.name;
            return (
              <g key={`bar-${idx}`}>
                <text
                  x={pad.l - 8}
                  y={y + barH / 2 + 3}
                  textAnchor="end"
                  fill={row.isControl ? 'var(--text-dim)' : 'var(--text)'}
                  fontSize="10"
                  fontWeight={row.isControl ? '400' : '600'}
                >
                  {shortName}
                </text>
                <rect
                  x={pad.l}
                  y={y + 2}
                  width={w}
                  height={barH - 4}
                  rx={3}
                  fill={row.isControl ? 'var(--text-dim)' : 'var(--accent)'}
                  fillOpacity={row.isControl ? 0.35 : (row.fc >= 1 ? 0.9 : 0.55)}
                  stroke={row.isControl ? 'var(--border-strong)' : 'none'}
                  strokeWidth={row.isControl ? '1' : '0'}
                />
                <text
                  x={pad.l + w + 6}
                  y={y + barH / 2 + 3}
                  textAnchor="start"
                  fill="var(--text-mid)"
                  fontSize="10"
                  fontFamily="var(--font-num)"
                >
                  {`${fmt(row.fc, 2)}×`}
                </text>
              </g>
            );
          })}

          <g className="diagram-axis">
            <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + plotH} />
            <line x1={pad.l} y1={pad.t + plotH} x2={pad.l + plotW} y2={pad.t + plotH} />
            {xTickVals.map((val, idx) => (
              <g key={`xt-${idx}`}>
                <line x1={xOf(val)} y1={pad.t + plotH} x2={xOf(val)} y2={pad.t + plotH + 4} />
                <text x={xOf(val)} y={pad.t + plotH + 15} textAnchor="middle">
                  {fmt(val, 2)}
                </text>
              </g>
            ))}
            <text x={pad.l + plotW / 2} y={svgH - 6} textAnchor="middle" className="diagram-axis-label">
              {t('bio.qpcrChartAxisX')}
            </text>
          </g>
        </svg>
        <div className="diagram-foot">
          <figcaption className="diagram-caption">
            {t('bio.qpcrChartCaption')}
          </figcaption>
        </div>
        <DiagramToolbar
          svgRef={qpcrSvgRef}
          filenameBase="qpcr-fold-change"
          title={t('bio.qpcrChartTitle')}
          theme={theme}
        />
      </figure>
    </div>
  );
}
