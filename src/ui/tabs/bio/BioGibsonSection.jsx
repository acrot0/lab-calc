import React, { useMemo, useRef } from 'react';
import { chartColors } from '../../chart-colors.mjs';
import { paletteOf } from '../../palettes.mjs';
import { NumField, Result, Warn } from '../../components/Fields.jsx';
import { fmt, fmtSci, n } from '../../format.mjs';
import { useI18n } from '../../LocaleContext.jsx';
import { Icons } from '../../icons.jsx';
import DiagramToolbar from '../../components/DiagramToolbar.jsx';

export const DEFAULT_GIBSON_INSERTS = [
  { name: 'Insert 1', lengthBp: '1200', concNgUl: '40', ratio: '' },
  { name: 'Insert 2', lengthBp: '800', concNgUl: '35', ratio: '' },
];

const OKABE_ITO_DARK = ['#56B4E9', '#E69F00', '#009E73', '#CC79A7', '#F0E442', '#D55E00'];
const OKABE_ITO_LIGHT = ['#0072B2', '#B45309', '#006B4F', '#9D3B74', '#7A6B00', '#B84300'];

function describeArc(cx, cy, r, startAngle, endAngle) {
  const x0 = cx + r * Math.cos(startAngle);
  const y0 = cy + r * Math.sin(startAngle);
  const x1 = cx + r * Math.cos(endAngle);
  const y1 = cy + r * Math.sin(endAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function renderPipetteBadge(pip, t) {
  if (!pip) return '—';
  const decimals = pip.stepUl < 0.01 ? 3 : (pip.stepUl < 0.1 ? 2 : 1);
  return (
    <span
      className={`pipette-badge is-${pip.status}`}
      title={t(`pipette.status_${pip.status}`)}
    >
      {(pip.status === 'below_min' || pip.status === 'low_range') && (
        <Icons.warning aria-hidden="true" />
      )}
      {pip.status === 'multi_dispense'
        ? `${pip.pipette.label} ×${pip.splits} · ${pip.perSplitUl.toFixed(decimals)} µL`
        : `${pip.pipette.label} · ${pip.dialedUl.toFixed(decimals)} µL`}
    </span>
  );
}

export function BioGibsonFields({
  kit,
  setKit,
  totalVol,
  setTotalVol,
  vecPmol,
  setVecPmol,
  vecLen,
  setVecLen,
  vecConc,
  setVecConc,
  inserts,
  setInserts,
}) {
  const { t } = useI18n();

  function updateGibsonInsert(index, field, val) {
    setInserts((prev) => prev.map((row, idx) => (idx === index ? { ...row, [field]: val } : row)));
  }

  function addGibsonInsert() {
    setInserts((prev) => {
      if (prev.length >= 5) return prev;
      return [
        ...prev,
        { name: `Insert ${prev.length + 1}`, lengthBp: '600', concNgUl: '30', ratio: '' },
      ];
    });
  }

  function removeGibsonInsert(index) {
    setInserts((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== index)));
  }

  function resetGibsonRatios() {
    setInserts((prev) => prev.map((row) => ({ ...row, ratio: '' })));
  }

  return (
    <>
      <div className="field">
        <span className="field-label">{t('bio.gibsonKit')}</span>
        <div className="seg" role="radiogroup" aria-label={t('bio.gibsonKit')}>
          <button
            type="button"
            role="radio"
            aria-checked={kit === 'nebuilder'}
            className={`seg-btn${kit === 'nebuilder' ? ' is-on' : ''}`}
            onClick={() => setKit('nebuilder')}
          >
            {t('bio.gibsonKitNebuilder')}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={kit === 'gibson'}
            className={`seg-btn${kit === 'gibson' ? ' is-on' : ''}`}
            onClick={() => setKit('gibson')}
          >
            {t('bio.gibsonKitGibson')}
          </button>
        </div>
      </div>

      <div className="row">
        <NumField
          id="bio-gibson-total-vol"
          label={t('bio.gibsonTotalVolumeUl')}
          value={totalVol}
          onChange={setTotalVol}
          min="1"
          hint={t('bio.gibsonTotalVolumeHint')}
        />
        <NumField
          id="bio-gibson-vec-pmol"
          label={t('bio.gibsonVectorPmol')}
          value={vecPmol}
          onChange={setVecPmol}
          min="0"
          hint={t('bio.gibsonVectorPmolHint')}
        />
      </div>

      <div className="row">
        <NumField
          id="bio-gibson-vec-len"
          label={t('bio.gibsonVectorLengthBp')}
          value={vecLen}
          onChange={setVecLen}
          min="1"
          step="1"
        />
        <NumField
          id="bio-gibson-vec-conc"
          label={t('bio.gibsonVectorConcNgUl')}
          value={vecConc}
          onChange={setVecConc}
          min="0"
        />
      </div>

      <div style={{ marginTop: 'var(--s2)' }}>
        <div
          className="gibson-inserts-head"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--s2)',
            marginBottom: 'var(--s2)',
          }}
        >
          <span className="field-label">{t('bio.gibsonInsertsLabel')}</span>
          <div
            className="gibson-inserts-actions"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s2)' }}
          >
            <button
              type="button"
              className="ghost"
              onClick={resetGibsonRatios}
              disabled={inserts.every((ins) => String(ins.ratio ?? '').trim() === '')}
            >
              <Icons.replay />
              <span>{t('bio.gibsonResetRatios')}</span>
            </button>
            <button
              type="button"
              className="ghost"
              onClick={addGibsonInsert}
              disabled={inserts.length >= 5}
            >
              <Icons.add />
              <span>{t('bio.gibsonAddInsert')}</span>
            </button>
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="series-table">
            <thead>
              <tr>
                <th scope="col">{t('bio.gibsonColFragment')}</th>
                <th scope="col">{t('bio.gibsonColLengthBp')}</th>
                <th scope="col">{t('bio.gibsonColConcNgUl')}</th>
                <th scope="col">{t('bio.gibsonColRatioInput')}</th>
                <th scope="col" className="sr-only">{t('bio.gibsonRemoveInsert')}</th>
              </tr>
            </thead>
            <tbody>
              {inserts.map((ins, idx) => {
                const totalFragments = 1 + inserts.length;
                const parsedLen = n(ins.lengthBp);
                const autoRatio = totalFragments <= 3
                  ? (Number.isFinite(parsedLen) && parsedLen > 0 && parsedLen < 200 ? 5 : 2)
                  : 1;
                return (
                  <tr key={idx}>
                    <td>
                      <input
                        type="text"
                        value={ins.name}
                        aria-label={`${t('bio.gibsonColFragment')} ${idx + 1}`}
                        onChange={(e) => updateGibsonInsert(idx, 'name', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={ins.lengthBp}
                        spellCheck="false"
                        aria-label={`${t('bio.gibsonColLengthBp')} ${idx + 1}`}
                        onChange={(e) => updateGibsonInsert(idx, 'lengthBp', e.target.value)}
                        style={{ fontFamily: 'var(--font-num)' }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={ins.concNgUl}
                        spellCheck="false"
                        aria-label={`${t('bio.gibsonColConcNgUl')} ${idx + 1}`}
                        onChange={(e) => updateGibsonInsert(idx, 'concNgUl', e.target.value)}
                        style={{ fontFamily: 'var(--font-num)' }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={ins.ratio}
                        spellCheck="false"
                        placeholder={t('bio.gibsonAutoRatioPlaceholder', { ratio: autoRatio })}
                        aria-label={`${t('bio.gibsonColRatioInput')} ${idx + 1}`}
                        onChange={(e) => updateGibsonInsert(idx, 'ratio', e.target.value)}
                        style={{ fontFamily: 'var(--font-num)' }}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => removeGibsonInsert(idx)}
                        disabled={inserts.length <= 1}
                        aria-label={t('bio.gibsonRemoveInsert')}
                        title={t('bio.gibsonRemoveInsert')}
                      >
                        <Icons.remove />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export function BioGibsonResults({ shown, theme = 'dark' }) {
  const { t } = useI18n();
  const gibsonSvgRef = useRef(null);

  const worked = useMemo(() => {
    if (!shown) return null;
    const firstIns = shown.inserts?.[0];
    return [
      {
        term: 'Vector',
        value: t('common.worked_bioGibsonVec', {
          pmol: fmtSci(shown.vector.pmol, 3),
          bp: fmt(shown.vector.lengthBp, 0),
          ng: fmtSci(shown.vector.massNg, 2),
          conc: fmtSci(shown.vector.concNgUl, 2),
          vol: fmtSci(shown.vector.volumeUl, 2),
        }),
      },
      ...(firstIns ? [{
        term: firstIns.name,
        value: t('common.worked_bioGibsonIns', {
          ratio: fmt(firstIns.usedRatio, 2),
          pmol: fmtSci(firstIns.pmol, 3),
          bp: fmt(firstIns.lengthBp, 0),
          ng: fmtSci(firstIns.massNg, 2),
          vol: fmtSci(firstIns.volumeUl, 2),
        }),
      }] : []),
      {
        term: 'Mix',
        value: t('common.worked_bioGibsonMix', {
          total: fmtSci(shown.totalVolumeUl, 2),
          mm: fmtSci(shown.masterMixUl, 2),
          dna: fmtSci(shown.dnaVolumeUl, 2),
          water: fmtSci(shown.waterUl, 2),
        }),
      },
    ];
  }, [shown, t]);

  const c = chartColors(theme);
  const isLight = (paletteOf(theme)?.scheme ?? (theme === 'light' ? 'light' : 'dark')) === 'light';
  const catPalette = isLight ? OKABE_ITO_LIGHT : OKABE_ITO_DARK;

  const pmolBadgeClass = shown.pmolStatus === 'optimal'
    ? 'inv-badge is-ok'
    : (shown.pmolStatus === 'low' ? 'inv-badge is-expiring' : 'inv-badge is-expired');

  const fragments = [
    {
      key: 'vector',
      name: t('bio.gibsonVectorRow'),
      lengthBp: shown.vector.lengthBp,
      ratioLabel: '1×',
      pmol: shown.vector.pmol,
      massNg: shown.vector.massNg,
      volumeUl: shown.vector.volumeUl,
      pipette: shown.vector.pipette,
      color: catPalette[0],
    },
    ...shown.inserts.map((ins, idx) => ({
      key: `insert-${idx}`,
      name: ins.name,
      lengthBp: ins.lengthBp,
      ratioLabel: `${fmt(ins.usedRatio, 2)}×`,
      pmol: ins.pmol,
      massNg: ins.massNg,
      volumeUl: ins.volumeUl,
      pipette: ins.pipette,
      color: catPalette[(idx + 1) % catPalette.length],
    })),
  ];

  // Circular plasmid map geometry (viewBox="0 0 540 240")
  const svgW = 540;
  const svgH = 240;
  const cx = 114;
  const cy = 120;
  const ringR = 76;
  const gapAngle = 0.032;
  const minArc = 0.14;
  const totalGap = gapAngle * fragments.length;
  const availAngle = Math.PI * 2 - totalGap;
  const rawAngles = fragments.map((f) => (f.lengthBp / shown.assembledLengthBp) * availAngle);
  const clampedAngles = rawAngles.map((a) => Math.max(minArc, a));
  const clampedSum = clampedAngles.reduce((s, a) => s + a, 0);
  const scale = clampedSum > 0 ? availAngle / clampedSum : 1;
  const arcAngles = clampedAngles.map((a) => a * scale);

  let cursor = -Math.PI / 2;
  const arcs = fragments.map((frag, idx) => {
    const start = cursor + gapAngle / 2;
    const end = start + arcAngles[idx];
    const junction = cursor;
    cursor = end + gapAngle / 2;
    return { ...frag, start, end, junction };
  });

  const mixedTotalUl = shown.masterMixUl + shown.dnaVolumeUl + shown.waterUl;

  return (
    <div>
      <div
        className="gibson-status-row"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 'var(--s2)',
          marginTop: 'var(--s3)',
        }}
      >
        <span className={pmolBadgeClass}>
          {shown.pmolStatus === 'optimal' ? <Icons.check /> : <Icons.warning />}
          <span>
            {t(`bio.gibsonPmolBadge_${shown.pmolStatus}`, {
              total: fmtSci(shown.totalPmol, 3),
              min: fmtSci(shown.pmolRange[0], 2),
              max: fmtSci(shown.pmolRange[1], 2),
            })}
          </span>
        </span>
        <span className="primer-stat-badge">
          {`${shown.incubationTempC} °C · ${shown.incubationMin} min`}
        </span>
      </div>

      <Result
        value={fmt(shown.assembledLengthBp, 0)}
        unit="bp"
        worked={worked}
        workedLabel={t('common.worked')}
        note={t('bio.gibsonResultNote', {
          kit: t(shown.kit === 'nebuilder' ? 'bio.gibsonKitNebuilder' : 'bio.gibsonKitGibson'),
          fragments: shown.totalFragments,
          temp: shown.incubationTempC,
          min: shown.incubationMin,
        })}
        rows={[
          [
            t('bio.gibsonKpiSize'),
            `${fmt(shown.assembledLengthBp / 1000, 2)} kb (${shown.totalFragments} ${t('bio.gibsonFragmentsUnit')})`,
          ],
          [t('bio.gibsonKpiTotalDna'), `${fmtSci(shown.totalPmol, 3)} pmol`],
          [t('bio.gibsonKpiIncubation'), `${shown.incubationTempC} °C · ${shown.incubationMin} min`],
          [
            t('bio.gibsonKpiRecommendedRange'),
            `${fmtSci(shown.pmolRange[0], 2)}–${fmtSci(shown.pmolRange[1], 2)} pmol`,
          ],
        ]}
      />

      {shown.volumeOverflow && (
        <Warn>
          {t('bio.gibsonOverflowWarn', {
            dna: fmtSci(shown.dnaVolumeUl, 2),
            limit: fmtSci(shown.totalVolumeUl / 2, 2),
          })}
        </Warn>
      )}

      {shown.lowVolumeWarning && (
        <Warn>{t('bio.gibsonLowVolumeWarn')}</Warn>
      )}

      {shown.pmolStatus !== 'optimal' && (
        <Warn>
          {t(shown.pmolStatus === 'low' ? 'bio.gibsonPmolLowWarn' : 'bio.gibsonPmolHighWarn', {
            total: fmtSci(shown.totalPmol, 3),
            min: fmtSci(shown.pmolRange[0], 2),
            max: fmtSci(shown.pmolRange[1], 2),
            fragments: shown.totalFragments,
          })}
        </Warn>
      )}

      <div className="result gibson-recipe-card" style={{ overflowX: 'auto' }}>
        <div className="result-note">{t('bio.gibsonRecipeTitle')}</div>
        <table className="series-table">
          <thead>
            <tr>
              <th scope="col">{t('bio.gibsonColComponent')}</th>
              <th scope="col">{t('bio.gibsonColLengthBp')}</th>
              <th scope="col">{t('bio.gibsonColRatio')}</th>
              <th scope="col">{t('bio.gibsonColPmol')}</th>
              <th scope="col">{t('bio.gibsonColMassNg')}</th>
              <th scope="col">{t('bio.gibsonColVolumeUl')}</th>
              <th scope="col">{t('bio.gibsonColPipette')}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>
                {t(shown.kit === 'nebuilder' ? 'bio.gibsonMasterMixNebuilder' : 'bio.gibsonMasterMixGibson')}
              </th>
              <td>—</td>
              <td>—</td>
              <td>—</td>
              <td>—</td>
              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                {`${fmtSci(shown.masterMixUl, 2)} µL`}
              </td>
              <td>{renderPipetteBadge(shown.masterMixPipette, t)}</td>
            </tr>

            {fragments.map((frag) => (
              <tr key={frag.key}>
                <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <span
                      aria-hidden="true"
                      style={{
                        width: '8px',
                        height: '8px',
                        borderRadius: '2px',
                        background: frag.color,
                        flex: '0 0 auto',
                      }}
                    />
                    <span>{frag.name}</span>
                  </span>
                </th>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                  {`${fmt(frag.lengthBp, 0)} bp`}
                </td>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                  {frag.ratioLabel}
                </td>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                  {`${fmtSci(frag.pmol, 3)} pmol`}
                </td>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                  {`${fmtSci(frag.massNg, 2)} ng`}
                </td>
                <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                  {`${fmtSci(frag.volumeUl, 2)} µL`}
                </td>
                <td>{renderPipetteBadge(frag.pipette, t)}</td>
              </tr>
            ))}

            <tr>
              <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>
                {t('bio.gibsonWaterRow')}
              </th>
              <td>—</td>
              <td>—</td>
              <td>—</td>
              <td>—</td>
              <td
                style={{
                  fontFamily: 'var(--font-num)',
                  fontVariantNumeric: 'tabular-nums',
                  color: shown.volumeOverflow ? 'var(--err-ink)' : undefined,
                }}
              >
                {`${fmtSci(shown.waterUl, 2)} µL`}
              </td>
              <td>{shown.waterPipette ? renderPipetteBadge(shown.waterPipette, t) : '—'}</td>
            </tr>

            <tr className="gibson-total-row" style={{ borderTop: '1px solid var(--border-strong)', fontWeight: 600 }}>
              <th scope="row" style={{ width: 'auto', color: 'var(--text)' }}>
                {t('bio.gibsonTotalRow')}
              </th>
              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                {`${fmt(shown.assembledLengthBp, 0)} bp`}
              </td>
              <td>—</td>
              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                {`${fmtSci(shown.totalPmol, 3)} pmol`}
              </td>
              <td>—</td>
              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                {`${fmtSci(mixedTotalUl, 2)} µL`}
              </td>
              <td>—</td>
            </tr>
          </tbody>
        </table>
      </div>

      <figure className="diagram">
        <svg
          ref={gibsonSvgRef}
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="diagram-svg"
          role="img"
          aria-label={t('bio.gibsonMapTitle')}
          preserveAspectRatio="xMidYMid meet"
        >
          {/* Subtle circular backbone track */}
          <circle
            cx={cx}
            cy={cy}
            r={ringR}
            fill="none"
            data-role="grid"
            stroke={c.grid}
            strokeWidth="14"
          />

          {/* Proportional fragment arcs */}
          {arcs.map((arc) => (
            <path
              key={`arc-${arc.key}`}
              d={describeArc(cx, cy, ringR, arc.start, arc.end)}
              fill="none"
              stroke={arc.color}
              strokeWidth="12"
              strokeLinecap="butt"
            />
          ))}

          {/* Overlap junction notches */}
          {arcs.map((arc) => {
            const cos = Math.cos(arc.junction);
            const sin = Math.sin(arc.junction);
            const rIn = ringR - 9;
            const rOut = ringR + 9;
            return (
              <g key={`junc-${arc.key}`}>
                <line
                  x1={(cx + rIn * cos).toFixed(2)}
                  y1={(cy + rIn * sin).toFixed(2)}
                  x2={(cx + rOut * cos).toFixed(2)}
                  y2={(cy + rOut * sin).toFixed(2)}
                  stroke={c.axis}
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
                <circle
                  cx={(cx + ringR * cos).toFixed(2)}
                  cy={(cy + ringR * sin).toFixed(2)}
                  r="2.2"
                  fill={c.axis}
                />
              </g>
            );
          })}

          {/* Center plasmid summary */}
          <text
            x={cx}
            y={cy - 6}
            textAnchor="middle"
            fill="var(--text)"
            fontSize="16"
            fontWeight="700"
            fontFamily="var(--font-num)"
          >
            {`${fmt(shown.assembledLengthBp / 1000, 2)} kb`}
          </text>
          <text
            x={cx}
            y={cy + 11}
            textAnchor="middle"
            fill={c.label}
            fontSize="10"
            fontFamily="var(--font-num)"
          >
            {`${fmt(shown.assembledLengthBp, 0)} bp`}
          </text>
          <text
            x={cx}
            y={cy + 25}
            textAnchor="middle"
            fill={c.label}
            fontSize="9.5"
            fontFamily="var(--font-num)"
          >
            {`${shown.totalFragments} ${t('bio.gibsonFragmentsUnit')}`}
          </text>

          {/* Divider between circular map and fragment legend */}
          <line
            data-role="grid"
            x1="220"
            y1="22"
            x2="220"
            y2="218"
            stroke={c.grid}
            strokeWidth="1"
          />

          {/* Legend header */}
          <text
            x="234"
            y="34"
            fill="var(--text)"
            fontSize="11"
            fontWeight="600"
          >
            {t('bio.gibsonMapLegendTitle')}
          </text>
          <text
            x="398"
            y="34"
            textAnchor="end"
            fill={c.label}
            fontSize="9.5"
          >
            {t('bio.gibsonMapColSize')}
          </text>
          <text
            x="462"
            y="34"
            textAnchor="end"
            fill={c.label}
            fontSize="9.5"
          >
            pmol
          </text>
          <text
            x="524"
            y="34"
            textAnchor="end"
            fill={c.label}
            fontSize="9.5"
          >
            µL
          </text>

          {/* Fragment legend rows */}
          {arcs.map((frag, idx) => {
            const rowY = 58 + idx * 28;
            const shortName = frag.name.length > 14 ? `${frag.name.slice(0, 13)}…` : frag.name;
            return (
              <g key={`leg-${frag.key}`}>
                {idx > 0 && (
                  <line
                    data-role="grid"
                    x1="234"
                    y1={rowY - 15}
                    x2="524"
                    y2={rowY - 15}
                    stroke={c.grid}
                    strokeWidth="0.75"
                  />
                )}
                <rect
                  x="234"
                  y={rowY - 8}
                  width="10"
                  height="10"
                  rx="2.5"
                  fill={frag.color}
                />
                <text
                  x="250"
                  y={rowY}
                  fill="var(--text)"
                  fontSize="10.5"
                  fontWeight="600"
                >
                  {shortName}
                </text>
                <text
                  x="398"
                  y={rowY}
                  textAnchor="end"
                  fill={c.label}
                  fontSize="10"
                  fontFamily="var(--font-num)"
                >
                  {`${fmt(frag.lengthBp, 0)} bp`}
                </text>
                <text
                  x="462"
                  y={rowY}
                  textAnchor="end"
                  fill={c.label}
                  fontSize="10"
                  fontFamily="var(--font-num)"
                >
                  {fmtSci(frag.pmol, 3)}
                </text>
                <text
                  x="524"
                  y={rowY}
                  textAnchor="end"
                  fill="var(--text)"
                  fontSize="10"
                  fontWeight="600"
                  fontFamily="var(--font-num)"
                >
                  {fmtSci(frag.volumeUl, 2)}
                </text>
              </g>
            );
          })}
        </svg>
        <div className="diagram-foot">
          <figcaption className="diagram-caption">
            {t('bio.gibsonMapCaption')}
          </figcaption>
        </div>
        <DiagramToolbar
          svgRef={gibsonSvgRef}
          filenameBase="gibson-assembly"
          title={t('bio.gibsonMapTitle')}
          theme={theme}
        />
      </figure>
    </div>
  );
}
