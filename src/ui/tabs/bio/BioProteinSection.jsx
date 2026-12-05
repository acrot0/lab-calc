import React, { useState, useEffect, useMemo, useRef } from 'react';
import { NumField, Result, Warn } from '../../components/Fields.jsx';
import { fmt, fmtSci, n } from '../../format.mjs';
import { useI18n } from '../../LocaleContext.jsx';
import DiagramToolbar from '../../components/DiagramToolbar.jsx';

export const DEFAULT_PROTEIN_SEQ = 'KVFERCELARTLKRLGMDGYRGISLANWMCLAKWESGYNT';

export function BioProteinFields({
  protSeq,
  setProtSeq,
  protReduced,
  setProtReduced,
  protA280,
  setProtA280,
  protPath,
  setProtPath,
  protDil,
  setProtDil,
}) {
  const { t } = useI18n();

  return (
    <>
      <div className="field">
        <label htmlFor="bio-prot-seq">{t('bio.protSequence')}</label>
        <textarea
          id="bio-prot-seq"
          rows={4}
          value={protSeq}
          spellCheck="false"
          placeholder={DEFAULT_PROTEIN_SEQ}
          onChange={(e) => setProtSeq(e.target.value)}
          style={{ fontFamily: 'var(--font-code)', letterSpacing: '0.04em' }}
        />
        <div className="hint">{t('bio.protSequenceHint')}</div>
      </div>

      <div className="field">
        <span className="field-label">{t('bio.protCysteineState')}</span>
        <div className="chip-row" role="group" aria-label={t('bio.protCysteineState')}>
          <button
            type="button"
            className={`chip${!protReduced ? ' is-active' : ''}`}
            aria-pressed={!protReduced}
            onClick={() => setProtReduced(false)}
          >
            {t('bio.protOxidized')}
          </button>
          <button
            type="button"
            className={`chip${protReduced ? ' is-active' : ''}`}
            aria-pressed={protReduced}
            onClick={() => setProtReduced(true)}
          >
            {t('bio.protReduced')}
          </button>
        </div>
      </div>

      <NumField
        label={t('bio.protA280')}
        value={protA280}
        onChange={setProtA280}
        min="0"
        hint={t('bio.protA280Hint')}
      />
      <div className="row">
        <NumField label={t('bio.protPathCm')} value={protPath} onChange={setProtPath} min="0" />
        <NumField label={t('bio.protDilution')} value={protDil} onChange={setProtDil} min="0" />
      </div>
    </>
  );
}

export function BioProteinResults({
  shown,
  protSeq,
  protPath,
  protDil,
  theme = 'dark',
}) {
  const { t } = useI18n();
  const [hydroHover, setHydroHover] = useState(null);
  const protSvgRef = useRef(null);

  useEffect(() => {
    setHydroHover(null);
  }, [protSeq]);

  const worked = useMemo(() => {
    if (!shown) return null;
    const activeExt = shown.reduced ? shown.extReduced : shown.extOxidized;
    return [
      {
        term: 'MW',
        value: t('common.worked_bioProtMw', {
          len: fmt(shown.length, 0),
          mwDa: fmt(shown.mwDa, 2),
          mwKda: fmt(shown.mwKda, 3),
        }),
      },
      {
        term: 'ε280',
        value: t('common.worked_bioProtExt', {
          w: fmt(shown.counts.W, 0),
          y: fmt(shown.counts.Y, 0),
          ss: fmt(Math.floor(shown.counts.C / 2), 0),
          ext: fmtSci(activeExt, 4),
        }),
      },
      ...(shown.concMgMl != null ? [{
        term: 'c',
        value: t('common.worked_bioProtConc', {
          a: fmt(shown.a280, 4),
          dil: fmt(n(protDil), 2),
          ext: fmtSci(activeExt, 4),
          path: fmt(n(protPath), 2),
          um: fmtSci(shown.concUm, 4),
          mg: fmtSci(shown.concMgMl, 4),
        }),
      }] : []),
      {
        term: 'pI / GRAVY',
        value: t('common.worked_bioProtPiGravy', {
          pI: fmt(shown.pI, 2),
          q: `${shown.netCharge74 >= 0 ? '+' : ''}${fmt(shown.netCharge74, 2)}`,
          gravy: fmt(shown.gravy, 3),
        }),
      },
    ];
  }, [shown, protPath, protDil, t]);

  const profile = shown.hydropathyProfile ?? [];
  const hasConc = shown.concMgMl != null;
  const svgW = 520;
  const svgH = 240;
  const pad = { l: 48, r: 18, t: 24, b: 38 };
  const plotW = svgW - pad.l - pad.r;
  const plotH = svgH - pad.t - pad.b;
  const posMin = profile.length ? profile[0].pos : 1;
  const posMax = profile.length ? profile[profile.length - 1].pos : 1;
  const xOf = (pos) => (posMax === posMin
    ? pad.l + plotW / 2
    : pad.l + ((pos - posMin) / (posMax - posMin)) * plotW);
  const yOf = (score) => pad.t + ((4.5 - Math.max(-4.5, Math.min(4.5, score))) / 9) * plotH;
  const zeroY = yOf(0);
  const yTicks = [-4, -2, 0, 2, 4];
  const xTickCount = Math.min(6, Math.max(2, profile.length));
  const xTicks = profile.length <= 1
    ? (profile.length === 1 ? [posMin] : [])
    : Array.from({ length: xTickCount }, (_, i) => (
      Math.round(posMin + (i / (xTickCount - 1)) * (posMax - posMin))
    )).filter((v, idx, arr) => idx === 0 || v !== arr[idx - 1]);
  const pathD = profile.map((pt, idx) => (
    `${idx === 0 ? 'M' : 'L'} ${xOf(pt.pos).toFixed(2)} ${yOf(pt.score).toFixed(2)}`
  )).join(' ');
  const hoverPt = hydroHover != null ? profile[hydroHover] : null;
  const hoverX = hoverPt ? xOf(hoverPt.pos) : null;
  const hoverY = hoverPt ? yOf(hoverPt.score) : null;

  function handleHydroMove(e) {
    if (!profile.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const vx = ((e.clientX - rect.left) / rect.width) * svgW;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < profile.length; i++) {
      const dist = Math.abs(xOf(profile[i].pos) - vx);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setHydroHover(bestIdx);
  }

  return (
    <div>
      <Result
        value={hasConc ? fmtSci(shown.concMgMl, 4) : fmtSci(shown.mwKda, 2)}
        unit={hasConc ? 'mg/mL' : 'kDa'}
        worked={worked}
        workedLabel={t('common.worked')}
        note={hasConc
          ? t('bio.protConcNote', {
            um: fmtSci(shown.concUm, 4),
            mwKda: fmt(shown.mwKda, 2),
            pI: fmt(shown.pI, 2),
          })
          : t('bio.protResultNote', {
            len: shown.length,
            mwDa: fmt(shown.mwDa, 1),
            pI: fmt(shown.pI, 2),
          })}
        rows={[
          ...(hasConc ? [[t('bio.protConcUm'), `${fmtSci(shown.concUm, 4)} µM`]] : []),
          [t('bio.protMw'), `${fmt(shown.mwKda, 2)} kDa (${fmt(shown.mwDa, 1)} Da)`],
          [t('bio.protLength'), `${shown.length} aa`],
          [t('bio.protPi'), fmt(shown.pI, 2)],
          [t('bio.protCharge74'), `${shown.netCharge74 >= 0 ? '+' : ''}${fmt(shown.netCharge74, 2)}`],
          [t('bio.protExtOx'), `${fmtSci(shown.extOxidized, 4)} M⁻¹ cm⁻¹ (Abs 0.1%: ${fmt(shown.abs01Oxidized, 3)})`],
          [t('bio.protExtRed'), `${fmtSci(shown.extReduced, 4)} M⁻¹ cm⁻¹ (Abs 0.1%: ${fmt(shown.abs01Reduced, 3)})`],
          [t('bio.protGravy'), fmt(shown.gravy, 3)],
          [t('bio.protResidues'), `W ${shown.counts.W} · Y ${shown.counts.Y} · C ${shown.counts.C} · +R/K ${shown.counts.positive} · -D/E ${shown.counts.negative}`],
        ]}
      />

      {shown.zeroExtinction && (
        <Warn>{t('bio.protZeroExtWarn')}</Warn>
      )}

      {profile.length > 0 && (
        <figure className="diagram">
          <svg
            ref={protSvgRef}
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="diagram-svg"
            role="img"
            aria-label={t('bio.protHydroTitle')}
            preserveAspectRatio="xMidYMid meet"
            onMouseMove={handleHydroMove}
            onMouseLeave={() => setHydroHover(null)}
          >
            <rect
              x={pad.l}
              y={pad.t}
              width={plotW}
              height={Math.max(0, zeroY - pad.t)}
              className="diagram-band"
            />

            <g className="diagram-key">
              <text x={pad.l + 6} y={pad.t + 12}>
                {t('bio.protHydroPhobic')}
              </text>
              <text x={pad.l + 6} y={pad.t + plotH - 6}>
                {t('bio.protHydroPhilic')}
              </text>
            </g>

            {yTicks.map((val) => (
              <line
                key={`gy-${val}`}
                data-role={val === 0 ? undefined : 'grid'}
                x1={pad.l}
                y1={yOf(val)}
                x2={pad.l + plotW}
                y2={yOf(val)}
                stroke={val === 0 ? 'var(--border-strong)' : 'var(--border)'}
                strokeWidth={val === 0 ? '1.2' : '1'}
                strokeDasharray={val === 0 ? '4 3' : '2 3'}
              />
            ))}

            <g className="diagram-axis">
              <line x1={pad.l} y1={pad.t + plotH} x2={pad.l + plotW} y2={pad.t + plotH} />
              <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + plotH} />
              {xTicks.map((pos) => (
                <g key={`xt-${pos}`}>
                  <line x1={xOf(pos)} y1={pad.t + plotH} x2={xOf(pos)} y2={pad.t + plotH + 4} />
                  <text x={xOf(pos)} y={pad.t + plotH + 15} textAnchor="middle">
                    {pos}
                  </text>
                </g>
              ))}
              {yTicks.map((val) => (
                <g key={`yt-${val}`}>
                  <line x1={pad.l - 4} y1={yOf(val)} x2={pad.l} y2={yOf(val)} />
                  <text x={pad.l - 7} y={yOf(val) + 3} textAnchor="end">
                    {val > 0 ? `+${val}` : val}
                  </text>
                </g>
              ))}
              <text x={pad.l + plotW / 2} y={svgH - 6} textAnchor="middle" className="diagram-axis-label">
                {t('bio.protHydroAxisX')}
              </text>
              <text
                x={14}
                y={pad.t + plotH / 2}
                textAnchor="middle"
                className="diagram-axis-label"
                transform={`rotate(-90 14 ${pad.t + plotH / 2})`}
              >
                {t('bio.protHydroAxisY')}
              </text>
            </g>

            {profile.length > 1 ? (
              <path d={pathD} className="diagram-line" />
            ) : (
              <circle cx={xOf(profile[0].pos)} cy={yOf(profile[0].score)} r="4" fill="var(--accent)" />
            )}

            {hoverPt && (
              <g data-export-ignore="true">
                <line
                  x1={hoverX}
                  y1={pad.t}
                  x2={hoverX}
                  y2={pad.t + plotH}
                  stroke="var(--text-dim)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <line
                  x1={pad.l}
                  y1={hoverY}
                  x2={pad.l + plotW}
                  y2={hoverY}
                  stroke="var(--text-dim)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={hoverX}
                  cy={hoverY}
                  r="4"
                  fill="var(--accent)"
                  stroke="var(--surface-2)"
                  strokeWidth="2"
                />
                {(() => {
                  const label = `#${hoverPt.pos} ${hoverPt.residue} · ${hoverPt.score >= 0 ? '+' : ''}${fmt(hoverPt.score, 2)}`;
                  const boxW = Math.max(92, label.length * 6.5 + 14);
                  const placeLeft = hoverX > pad.l + plotW * 0.55;
                  const boxX = placeLeft ? pad.l + 8 : pad.l + plotW - boxW - 8;
                  const boxY = pad.t + 6;
                  return (
                    <>
                      <rect
                        x={boxX}
                        y={boxY}
                        width={boxW}
                        height={20}
                        rx={4}
                        fill="var(--surface)"
                        stroke="var(--border-strong)"
                        strokeWidth="1"
                      />
                      <text
                        x={boxX + boxW / 2}
                        y={boxY + 13}
                        textAnchor="middle"
                        fill="var(--text)"
                        fontSize="10"
                        fontFamily="var(--font-num)"
                      >
                        {label}
                      </text>
                    </>
                  );
                })()}
              </g>
            )}
          </svg>
          <div className="diagram-foot">
            <figcaption className="diagram-caption">
              {t('bio.protHydroCaption')}
            </figcaption>
          </div>
          <DiagramToolbar
            svgRef={protSvgRef}
            filenameBase="protein-hydropathy"
            title={t('bio.protHydroTitle')}
            theme={theme}
          />
        </figure>
      )}
    </div>
  );
}
