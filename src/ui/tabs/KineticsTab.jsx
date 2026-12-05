import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  fitMichaelisMenten,
  michaelisMentenCurve,
  batchInitialRates,
  fitEnzymeInhibition,
  evalInhibitionRate,
  chengPrusoff,
  INHIBITION_MODELS,
} from '../../calc/kinetics.mjs';
import { NumField, Result, Err } from '../components/Fields.jsx';
import DiagramToolbar from '../components/DiagramToolbar.jsx';
import { fmt, fmtSci, n } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { errorMessage } from '../errors.mjs';
import { serializeJournalDiagram, JOURNAL_PRESETS, diagramFilename } from '../svg-export.mjs';
import { saveFile } from '../save-file.mjs';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { SERIES_COLORS } from '../compare.mjs';
import { paletteOf } from '../palettes.mjs';
import { chartColors } from '../chart-colors.mjs';
import Card from '../components/Card.jsx';

const DEFAULT_MM_DATA = [
  '0.05, 0.025',
  '0.10, 0.042',
  '0.20, 0.064',
  '0.40, 0.088',
  '0.80, 0.108',
  '1.60, 0.121',
  '3.20, 0.129',
].join('\n');

const DEFAULT_BATCH_DATA = [
  'time, blank_1, blank_2, S_0.1mM, S_0.4mM, S_1.6mM',
  '0, 0.012, 0.014, 0.015, 0.016, 0.018',
  '1, 0.013, 0.015, 0.032, 0.058, 0.095',
  '2, 0.014, 0.016, 0.050, 0.101, 0.171',
  '3, 0.015, 0.017, 0.068, 0.143, 0.248',
  '4, 0.016, 0.018, 0.085, 0.184, 0.323',
].join('\n');

const INHIBITION_PRESETS = [
  {
    id: 'competitive',
    labelKey: 'kinetics.inhPresetCompetitive',
    text: [
      '[S]\t0\t1\t3\t10',
      '2\t14.21\t10.35\t6.91\t3.06',
      '5\t29.78\t23.24\t15.68\t7.56',
      '10\t48.35\t38.42\t28.12\t14.01',
      '20\t68.12\t58.95\t44.92\t25.44',
      '40\t87.84\t78.15\t66.22\t41.45',
      '80\t100.40\t95.62\t84.48\t62.35',
    ].join('\n'),
  },
  {
    id: 'mixed',
    labelKey: 'kinetics.inhPresetMixed',
    text: [
      '[S]\t0\t1.5\t5\t15',
      '2\t15.73\t10.81\t6.27\t2.84',
      '5\t32.31\t23.10\t13.81\t6.45',
      '10\t50.05\t37.04\t23.15\t11.14',
      '20\t68.68\t53.28\t34.82\t17.57',
      '40\t84.69\t67.98\t46.74\t24.60',
      '80\t95.55\t79.12\t56.19\t30.87',
    ].join('\n'),
  },
];

const EXTRA_SERIES_COLORS = {
  dark: ['#CC79A7', '#D55E00', '#0072B2'],
  light: ['#8E3A69', '#A83F00', '#005587'],
};

const INHIBITION_EQUATIONS = {
  competitive: 'v = Vmax·[S] / (Km·(1 + [I]/Ki) + [S])',
  noncompetitive: 'v = (Vmax / (1 + [I]/Ki)) · [S] / (Km + [S])',
  uncompetitive: "v = Vmax·[S] / (Km + [S]·(1 + [I]/Ki'))",
  mixed: 'v = Vmax·[S] / (Km·(1 + [I]/Ki) + [S]·(1 + [I]/(α·Ki)))',
};

function seriesColorAt(scheme, idx) {
  const base = SERIES_COLORS[scheme] ?? SERIES_COLORS.dark;
  const extra = EXTRA_SERIES_COLORS[scheme] ?? EXTRA_SERIES_COLORS.dark;
  const palette = [...base, ...extra];
  return palette[idx % palette.length];
}

function splitTableRow(line) {
  if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
  if (line.includes(',') || line.includes(';')) return line.split(/[,;]/).map((c) => c.trim());
  return line.trim().split(/\s+/);
}

function parseMmRows(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/[\s,;]+/).filter(Boolean);
      return { s: Number(parts[0]), v: Number(parts[1]) };
    });
}

function parseBatchTable(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 3) return { times: [], series: [] };
  const headers = lines[0].split(/[\s,;]+/).filter(Boolean);
  const cols = headers.slice(1).map((name) => ({
    name,
    role: /blank|ctrl|control|空白/i.test(name) ? 'blank' : 'sample',
    values: [],
  }));
  const times = [];
  for (let r = 1; r < lines.length; r++) {
    const cells = lines[r].split(/[\s,;]+/).filter(Boolean);
    times.push(Number(cells[0]));
    for (let c = 0; c < cols.length; c++) {
      cols[c].values.push(Number(cells[c + 1]));
    }
  }
  return { times, series: cols };
}

function parseInhibitionTable(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return { errorKey: 'kinetics.inhTableEmpty', points: [], inhibitorLevels: [] };
  }

  const headerCells = splitTableRow(lines[0]);
  while (headerCells.length > 1 && headerCells[headerCells.length - 1] === '') {
    headerCells.pop();
  }
  const inhRaw = headerCells.slice(1);
  if (inhRaw.length < 2) {
    return { errorKey: 'kinetics.inhHeaderError', points: [], inhibitorLevels: [] };
  }
  const inhibitorCols = [];
  for (let c = 0; c < inhRaw.length; c += 1) {
    const val = Number(inhRaw[c]);
    if (inhRaw[c] === '' || !Number.isFinite(val) || val < 0) {
      return { errorKey: 'kinetics.inhHeaderError', points: [], inhibitorLevels: [] };
    }
    inhibitorCols.push(val);
  }

  const points = [];
  for (let r = 1; r < lines.length; r += 1) {
    const cells = splitTableRow(lines[r]);
    if (cells.every((c) => c === '')) continue;
    const sRaw = cells[0] ?? '';
    const sVal = Number(sRaw);
    if (sRaw === '' || !Number.isFinite(sVal) || sVal < 0) {
      return {
        errorKey: 'kinetics.inhRowError',
        errorParams: { row: r + 1 },
        points: [],
        inhibitorLevels: [],
      };
    }
    for (let c = 0; c < inhibitorCols.length; c += 1) {
      const cell = (cells[c + 1] ?? '').trim();
      if (cell === '' || /^(na|null|—|-)$/i.test(cell)) continue;
      const vVal = Number(cell);
      if (!Number.isFinite(vVal) || vVal < 0) {
        return {
          errorKey: 'kinetics.inhCellError',
          errorParams: { row: r + 1, col: c + 2 },
          points: [],
          inhibitorLevels: [],
        };
      }
      points.push({ s: sVal, i: inhibitorCols[c], v: vVal });
    }
  }

  return { errorKey: null, points, inhibitorLevels: inhibitorCols };
}

function KineticsSvgPlot({ points, fit, theme }) {
  const svgRef = useRef(null);
  const { t } = useI18n();
  const [preset, setPreset] = useState('natureSingle');
  const [savedMsg, setSavedMsg] = useState('');

  const W = 480;
  const H = 270;
  const pad = { l: 56, r: 20, t: 22, b: 42 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;

  const maxS = Math.max(...points.map((p) => p.s), fit.km * 2.2) * 1.08;
  const maxV = Math.max(...points.map((p) => p.v), fit.vmax * 1.06);
  const sx = (s) => pad.l + (s / maxS) * pw;
  const sy = (v) => pad.t + ph - (v / maxV) * ph;

  const curvePts = michaelisMentenCurve({ vmax: fit.vmax, km: fit.km, maxS, steps: 90 });
  const pathD = curvePts
    .map((pt, i) => `${i === 0 ? 'M' : 'L'}${sx(pt.s).toFixed(2)},${sy(pt.v).toFixed(2)}`)
    .join(' ');

  const handleExport = async () => {
    if (!svgRef.current) return;
    const svgText = serializeJournalDiagram(svgRef.current, {
      preset,
      background: '#ffffff',
    });
    const ok = await saveFile(diagramFilename(`kinetics-${preset}`, theme), svgText, 'image/svg+xml');
    setSavedMsg(ok ? t('kinetics.exported') : '');
  };

  return (
    <figure className="diagram">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="diagram-svg"
        role="img"
        aria-label={t('kinetics.chartAria')}
      >
        <line x1={pad.l} y1={pad.t + ph} x2={pad.l + pw} y2={pad.t + ph} stroke="#222222" strokeWidth="1.2" />
        <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + ph} stroke="#222222" strokeWidth="1.2" />
        <line
          x1={pad.l} y1={sy(fit.vmax * 0.5)} x2={sx(fit.km)} y2={sy(fit.vmax * 0.5)}
          stroke="#888888" strokeWidth="0.9" strokeDasharray="3,3"
        />
        <line
          x1={sx(fit.km)} y1={sy(fit.vmax * 0.5)} x2={sx(fit.km)} y2={pad.t + ph}
          stroke="#888888" strokeWidth="0.9" strokeDasharray="3,3"
        />
        <path d={pathD} fill="none" stroke="#0072B2" strokeWidth="2" />
        {points.map((pt, i) => (
          <circle
            key={i}
            cx={sx(pt.s)}
            cy={sy(pt.v)}
            r="3.8"
            fill="#D55E00"
            stroke="#ffffff"
            strokeWidth="0.9"
          />
        ))}
        <text x={pad.l + pw / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="#222222" fontFamily="sans-serif">
          [S] (mM)
        </text>
        <text
          x="16" y={pad.t + ph / 2}
          textAnchor="middle" fontSize="11" fill="#222222" fontFamily="sans-serif"
          transform={`rotate(-90 16 ${pad.t + ph / 2})`}
        >
          v₀
        </text>
        <text x={pad.l + pw - 6} y={pad.t + 14} textAnchor="end" fontSize="10" fill="#222222" fontFamily="sans-serif">
          {`Km = ${fmt(fit.km, 4)} | Vmax = ${fmt(fit.vmax, 4)} | R² = ${fmt(fit.r2, 4)}`}
        </text>
      </svg>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '8px' }}>
        <select value={preset} onChange={(e) => setPreset(e.target.value)} aria-label={t('kinetics.journalPreset')}>
          {Object.entries(JOURNAL_PRESETS).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select>
        <button type="button" className="ghost" onClick={handleExport}>
          {t('kinetics.exportSvg')}
        </button>
        {savedMsg && <span className="hint" style={{ marginTop: 0 }}>{savedMsg}</span>}
      </div>
    </figure>
  );
}

function InhibitionSvgPlot({ res, modelName, plotView, onChangePlotView, theme, t }) {
  const svgRef = useRef(null);
  const [hoverX, setHoverX] = useState(null);
  const c = useMemo(() => chartColors(theme), [theme]);
  const { scheme } = useMemo(() => paletteOf(theme), [theme]);

  useEffect(() => {
    setHoverX(null);
  }, [res, modelName, plotView]);

  const modelData = res?.models?.[modelName];
  if (!res || !modelData) return null;

  const svgW = 560;
  const svgH = 300;
  const pad = { l: 58, r: 22, t: 24, b: 42 };
  const plotW = svgW - pad.l - pad.r;
  const plotH = svgH - pad.t - pad.b;

  const levels = res.inhibitorLevels;
  const isLb = plotView === 'lb';

  let xMin = 0;
  let xMax = Math.max(res.maxS * 1.1, 1e-9);
  let yMin = 0;
  let yMax = Math.max(res.maxV * 1.12, 1e-9);

  const posPts = res.points.filter((p) => p.s > 0 && p.v > 0);
  if (isLb) {
    const invSs = posPts.map((p) => 1 / p.s);
    const invVs = posPts.map((p) => 1 / p.v);
    const maxInvS = invSs.length > 0 ? Math.max(...invSs) : 1;
    const km = Math.max(modelData.params.km, 1e-12);
    const alpha = modelData.params.alpha ?? 1;
    const negAnchor = modelName === 'mixed'
      ? Math.min(-1 / km, -1 / (alpha * km))
      : -1 / km;
    xMin = Math.max(-maxInvS * 0.9, Math.min(-maxInvS * 0.25, negAnchor * 1.25));
    xMax = maxInvS * 1.08;

    const lineValues = modelData.lineweaverBurk.flatMap((lb) => [
      lb.intercept + lb.slope * xMin,
      lb.intercept + lb.slope * xMax,
    ]);
    const rawMinY = Math.min(0, ...invVs, ...lineValues);
    const rawMaxY = Math.max(...invVs, ...lineValues, 1e-9);
    const spanY = Math.max(rawMaxY - rawMinY, 1e-9);
    yMin = rawMinY < 0 ? rawMinY - spanY * 0.06 : -spanY * 0.06;
    yMax = rawMaxY + spanY * 0.08;
  } else {
    const curveMaxV = Math.max(
      ...modelData.curves.flatMap((cv) => cv.points.map((pt) => pt.v)),
      res.maxV,
    );
    yMax = Math.max(curveMaxV * 1.1, 1e-9);
  }

  const xSpan = Math.max(xMax - xMin, 1e-12);
  const ySpan = Math.max(yMax - yMin, 1e-12);
  const sx = (val) => pad.l + ((val - xMin) / xSpan) * plotW;
  const sy = (val) => pad.t + plotH - ((val - yMin) / ySpan) * plotH;

  const xTicks = [];
  const yTicks = [];
  for (let i = 0; i <= 4; i += 1) {
    xTicks.push(xMin + (i / 4) * xSpan);
    yTicks.push(yMin + (i / 4) * ySpan);
  }

  let intersectionPt = null;
  if (isLb && modelName !== 'uncompetitive') {
    const km = modelData.params.km;
    const vmax = modelData.params.vmax;
    const alpha = modelData.params.alpha ?? 1;
    let ix = 0;
    let iy = 1 / vmax;
    if (modelName === 'competitive') {
      ix = 0;
      iy = 1 / vmax;
    } else if (modelName === 'noncompetitive') {
      ix = -1 / km;
      iy = 0;
    } else if (modelName === 'mixed') {
      ix = -1 / (alpha * km);
      iy = (1 - 1 / alpha) / vmax;
    }
    if (ix >= xMin && ix <= xMax && iy >= yMin && iy <= yMax) {
      intersectionPt = { x: ix, y: iy };
    }
  }

  let hoverInfo = null;
  if (hoverX != null) {
    const clampedX = Math.max(xMin, Math.min(xMax, hoverX));
    const px = sx(clampedX);
    const items = levels.map((inh, idx) => {
      let yVal;
      if (isLb) {
        const lb = modelData.lineweaverBurk[idx];
        yVal = lb.intercept + lb.slope * clampedX;
      } else {
        yVal = evalInhibitionRate(modelName, Math.max(0, clampedX), inh, modelData.params);
      }
      const inBounds = Number.isFinite(yVal) && yVal >= yMin && yVal <= yMax;
      return {
        inh,
        color: seriesColorAt(scheme, idx),
        yVal,
        py: inBounds ? sy(yVal) : null,
      };
    });
    const xLabel = isLb ? `1/[S]: ${fmtSci(clampedX, 3)}` : `[S]: ${fmtSci(clampedX, 3)}`;
    const lines = [
      xLabel,
      ...items.map((it) => `[I]=${fmtSci(it.inh, 3)}: ${fmtSci(it.yVal, 3)}`),
    ];
    const maxChars = Math.max(...lines.map((l) => l.length));
    const boxW = Math.max(122, maxChars * 5.8 + 18);
    const boxH = 12 + lines.length * 13;
    const placeLeft = px > pad.l + plotW * 0.55;
    const boxX = placeLeft ? pad.l + 8 : pad.l + plotW - boxW - 8;
    const boxY = pad.t + 8;
    hoverInfo = { px, items, lines, boxW, boxH, boxX, boxY };
  }

  function handlePointerMove(e) {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const pointerX = ((e.clientX - rect.left) / rect.width) * svgW;
    const pointerY = ((e.clientY - rect.top) / rect.height) * svgH;
    if (pointerX < pad.l || pointerX > pad.l + plotW || pointerY < pad.t || pointerY > pad.t + plotH) {
      setHoverX(null);
      return;
    }
    setHoverX(xMin + ((pointerX - pad.l) / plotW) * xSpan);
  }

  const legendItems = levels.map((inh, idx) => ({
    inh,
    color: seriesColorAt(scheme, idx),
    label: `[I] = ${fmtSci(inh, 3)}`,
  }));
  const legendBoxW = Math.max(88, ...legendItems.map((it) => it.label.length * 5.8 + 24));
  const legendBoxH = 8 + legendItems.length * 13;
  const legendX = pad.l + plotW - legendBoxW - 8;
  const legendY = isLb ? pad.t + plotH - legendBoxH - 8 : pad.t + 8;

  const clipId = `inh-clip-${modelName}-${plotView}`;

  return (
    <div style={{ marginTop: 'var(--s4)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--s2)', marginBottom: 'var(--s2)' }}>
        <span className="field-label" style={{ margin: 0 }}>
          {t('kinetics.inhPlotTitle', { model: t(`kinetics.model_${modelName}`) })}
        </span>
        <div className="seg" role="radiogroup" aria-label={t('kinetics.inhPlotSwitchLabel')}>
          <button
            type="button"
            role="radio"
            aria-checked={plotView === 'mm'}
            className={`seg-btn${plotView === 'mm' ? ' is-on' : ''}`}
            onClick={() => onChangePlotView('mm')}
          >
            {t('kinetics.inhPlotMm')}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={plotView === 'lb'}
            className={`seg-btn${plotView === 'lb' ? ' is-on' : ''}`}
            onClick={() => onChangePlotView('lb')}
          >
            {t('kinetics.inhPlotLb')}
          </button>
        </div>
      </div>

      <figure className="diagram" style={{ marginTop: 0 }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="diagram-svg"
          role="img"
          aria-label={t('kinetics.inhChartAria', {
            model: t(`kinetics.model_${modelName}`),
            view: isLb ? t('kinetics.inhPlotLb') : t('kinetics.inhPlotMm'),
          })}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoverX(null)}
          style={{ touchAction: 'none' }}
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={pad.l} y={pad.t} width={plotW} height={plotH} />
            </clipPath>
          </defs>

          {/* Gridlines */}
          {yTicks.map((yv, idx) => (
            <line
              key={`gy-${idx}`}
              data-role="grid"
              x1={pad.l}
              y1={sy(yv)}
              x2={pad.l + plotW}
              y2={sy(yv)}
              stroke={c.grid}
              strokeWidth="1"
              strokeDasharray="2 3"
            />
          ))}
          {xTicks.map((xv, idx) => (
            <line
              key={`gx-${idx}`}
              data-role="grid"
              x1={sx(xv)}
              y1={pad.t}
              x2={sx(xv)}
              y2={pad.t + plotH}
              stroke={c.grid}
              strokeWidth="1"
              strokeDasharray="2 3"
            />
          ))}

          {/* Origin reference axes for Lineweaver-Burk */}
          {isLb && (
            <g>
              {xMin < 0 && xMax > 0 && (
                <line
                  x1={sx(0)}
                  y1={pad.t}
                  x2={sx(0)}
                  y2={pad.t + plotH}
                  stroke={c.axis}
                  strokeWidth="1.2"
                  strokeOpacity="0.85"
                />
              )}
              {yMin < 0 && yMax > 0 && (
                <line
                  x1={pad.l}
                  y1={sy(0)}
                  x2={pad.l + plotW}
                  y2={sy(0)}
                  stroke={c.axis}
                  strokeWidth="1.2"
                  strokeOpacity="0.85"
                />
              )}
            </g>
          )}

          {/* Outer frame axes & ticks */}
          <g className="diagram-axis">
            <line x1={pad.l} y1={pad.t + plotH} x2={pad.l + plotW} y2={pad.t + plotH} stroke={c.axis} strokeWidth="1" />
            <line x1={pad.l} y1={pad.t} x2={pad.l} y2={pad.t + plotH} stroke={c.axis} strokeWidth="1" />
            {xTicks.map((xv, idx) => {
              const px = sx(xv);
              return (
                <g key={`xt-${idx}`}>
                  <line x1={px} y1={pad.t + plotH} x2={px} y2={pad.t + plotH + 4} stroke={c.axis} strokeWidth="1" />
                  <text
                    x={px}
                    y={pad.t + plotH + 15}
                    textAnchor="middle"
                    fill={c.label}
                    fontSize="9"
                    fontFamily="var(--font-num)"
                  >
                    {fmtSci(xv, 2)}
                  </text>
                </g>
              );
            })}
            {yTicks.map((yv, idx) => {
              const py = sy(yv);
              return (
                <g key={`yt-${idx}`}>
                  <line x1={pad.l - 4} y1={py} x2={pad.l} y2={py} stroke={c.axis} strokeWidth="1" />
                  <text
                    x={pad.l - 7}
                    y={py + 3}
                    textAnchor="end"
                    fill={c.label}
                    fontSize="9"
                    fontFamily="var(--font-num)"
                  >
                    {fmtSci(yv, 2)}
                  </text>
                </g>
              );
            })}
            <text x={pad.l + plotW / 2} y={svgH - 7} textAnchor="middle" className="diagram-axis-label">
              {isLb ? t('kinetics.inhAxisInvS') : t('kinetics.inhAxisS')}
            </text>
            <text
              x={14}
              y={pad.t + plotH / 2}
              textAnchor="middle"
              className="diagram-axis-label"
              transform={`rotate(-90 14 ${pad.t + plotH / 2})`}
            >
              {isLb ? t('kinetics.inhAxisInvV') : t('kinetics.inhAxisV')}
            </text>
          </g>

          {/* Plotted curves & points clipped cleanly to plot box */}
          <g clipPath={`url(#${clipId})`}>
            {isLb
              ? modelData.lineweaverBurk.map((lb, idx) => {
                  const color = seriesColorAt(scheme, idx);
                  const yAtMin = lb.intercept + lb.slope * xMin;
                  const yAtMax = lb.intercept + lb.slope * xMax;
                  return (
                    <line
                      key={`lb-line-${lb.inhibitor}`}
                      x1={sx(xMin)}
                      y1={sy(yAtMin)}
                      x2={sx(xMax)}
                      y2={sy(yAtMax)}
                      stroke={color}
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  );
                })
              : modelData.curves.map((curve, idx) => {
                  const color = seriesColorAt(scheme, idx);
                  const d = curve.points
                    .map((pt, k) => `${k === 0 ? 'M' : 'L'} ${sx(pt.s).toFixed(2)} ${sy(pt.v).toFixed(2)}`)
                    .join(' ');
                  return (
                    <path
                      key={`mm-curve-${curve.inhibitor}`}
                      d={d}
                      fill="none"
                      stroke={color}
                      strokeWidth="2.1"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  );
                })}

            {intersectionPt && (
              <circle
                cx={sx(intersectionPt.x)}
                cy={sy(intersectionPt.y)}
                r="4"
                fill="var(--surface-2)"
                stroke={c.axis}
                strokeWidth="1.6"
              />
            )}

            {(isLb ? posPts : res.points).map((pt, idx) => {
              const inhIdx = levels.indexOf(pt.i);
              const color = seriesColorAt(scheme, Math.max(0, inhIdx));
              const px = sx(isLb ? 1 / pt.s : pt.s);
              const py = sy(isLb ? 1 / pt.v : pt.v);
              return (
                <circle
                  key={`inh-pt-${idx}`}
                  cx={px}
                  cy={py}
                  r="3.4"
                  fill={color}
                  stroke="var(--surface-2)"
                  strokeWidth="1.2"
                />
              );
            })}
          </g>

          {/* Series legend */}
          <g className="diagram-key" transform={`translate(${legendX}, ${legendY})`}>
            <rect
              x="0"
              y="0"
              width={legendBoxW}
              height={legendBoxH}
              rx="4"
              fill="var(--surface-2)"
              fillOpacity="0.9"
              stroke="var(--border)"
              strokeWidth="0.8"
            />
            {legendItems.map((it, idx) => (
              <g key={`leg-${it.inh}`} transform={`translate(7, ${7 + idx * 13})`}>
                <line x1="0" y1="3" x2="12" y2="3" stroke={it.color} strokeWidth="2.2" strokeLinecap="round" />
                <text x="17" y="6" fontSize="9" fill="var(--text-mid)" fontFamily="var(--font-num)">
                  {it.label}
                </text>
              </g>
            ))}
          </g>

          {/* Interactive crosshair & readout HUD */}
          {hoverInfo && (
            <g data-export-ignore="true" pointerEvents="none">
              <line
                x1={hoverInfo.px}
                y1={pad.t}
                x2={hoverInfo.px}
                y2={pad.t + plotH}
                stroke="var(--text-dim)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              {hoverInfo.items.map((it) => (
                it.py != null ? (
                  <circle
                    key={`hdot-${it.inh}`}
                    cx={hoverInfo.px}
                    cy={it.py}
                    r="3.6"
                    fill={it.color}
                    stroke="var(--surface-2)"
                    strokeWidth="1.4"
                  />
                ) : null
              ))}
              <rect
                x={hoverInfo.boxX}
                y={hoverInfo.boxY}
                width={hoverInfo.boxW}
                height={hoverInfo.boxH}
                rx="4"
                fill="var(--surface)"
                stroke="var(--border-strong)"
                strokeWidth="1"
              />
              {hoverInfo.lines.map((line, idx) => (
                <text
                  key={`hline-${idx}`}
                  x={hoverInfo.boxX + 8}
                  y={hoverInfo.boxY + 14 + idx * 13}
                  fontSize="9.2"
                  fontWeight={idx === 0 ? '600' : '400'}
                  fill={idx === 0 ? 'var(--text)' : 'var(--text-mid)'}
                  fontFamily="var(--font-num)"
                >
                  {line}
                </text>
              ))}
            </g>
          )}
        </svg>

        <div className="diagram-foot">
          <figcaption className="diagram-caption">
            {isLb
              ? t('kinetics.inhLbCaption', { model: t(`kinetics.model_${modelName}`) })
              : t('kinetics.inhMmCaption', { model: t(`kinetics.model_${modelName}`) })}
          </figcaption>
        </div>

        <DiagramToolbar
          svgRef={svgRef}
          filenameBase={`kinetics-inhibition-${modelName}-${plotView}`}
          title={t('kinetics.inhChartTitle')}
          theme={theme}
        />
      </figure>
    </div>
  );
}

export default function KineticsTab({ onRecord, restored, theme = 'dark' }) {
  const { t } = useI18n();
  const isInhRestored = restored?.mode === 'inhibition';
  const [mode, setMode] = useState(restored?.mode ?? 'mm');
  const [mmText, setMmText] = useState(restored?.mmText ?? DEFAULT_MM_DATA);
  const [enzConc, setEnzConc] = useState(restored?.enzConc ?? '');
  const [batchText, setBatchText] = useState(restored?.batchText ?? DEFAULT_BATCH_DATA);
  const [extCoeff, setExtCoeff] = useState(restored?.extCoeff ?? '18500');
  const [pathLen, setPathLen] = useState(restored?.pathLen ?? '1');

  const [inhText, setInhText] = useState(
    isInhRestored && restored?.inhText != null ? restored.inhText : INHIBITION_PRESETS[0].text,
  );
  const [selectedModel, setSelectedModel] = useState(
    isInhRestored && restored?.selectedModel ? restored.selectedModel : null,
  );
  const [plotView, setPlotView] = useState('mm');

  // Cheng-Prusoff IC50 <-> Ki converter state
  const [cpIc50, setCpIc50] = useState('10');
  const [cpSubstrate, setCpSubstrate] = useState('15');
  const [cpKm, setCpKm] = useState('15');
  const [cpMode, setCpMode] = useState('competitive');
  const [cpAlpha, setCpAlpha] = useState('3');

  useEffect(() => {
    setSelectedModel(null);
  }, [inhText]);

  const mmOutcome = useMemo(() => {
    if (mode !== 'mm') return null;
    try {
      const pts = parseMmRows(mmText);
      const res = fitMichaelisMenten(pts, { enzymeConcM: enzConc === '' ? null : n(enzConc) });
      return { pts, res, err: null };
    } catch (e) {
      return { pts: [], res: null, err: errorMessage(e, t) };
    }
  }, [mode, mmText, enzConc, t]);

  const batchOutcome = useMemo(() => {
    if (mode !== 'batch') return null;
    try {
      const parsed = parseBatchTable(batchText);
      const res = batchInitialRates({
        times: parsed.times,
        series: parsed.series,
        pathLengthCm: n(pathLen) || 1,
        extinctionCoeff: Number(extCoeff) > 0 ? Number(extCoeff) : 0,
      });
      return { res, err: null };
    } catch (e) {
      return { res: null, err: errorMessage(e, t) };
    }
  }, [mode, batchText, extCoeff, pathLen, t]);

  const inhOutcome = useMemo(() => {
    if (mode !== 'inhibition') return null;
    const parsed = parseInhibitionTable(inhText);
    if (parsed.errorKey) {
      return { res: null, err: t(parsed.errorKey, parsed.errorParams) };
    }
    try {
      const res = fitEnzymeInhibition(parsed.points);
      return { res, err: null };
    } catch (e) {
      return { res: null, err: errorMessage(e, t) };
    }
  }, [mode, inhText, t]);

  const cpOutcome = useMemo(() => {
    if (mode !== 'inhibition') return null;
    try {
      const out = chengPrusoff({
        ic50: n(cpIc50),
        substrate: n(cpSubstrate),
        km: n(cpKm),
        mode: cpMode,
        alpha: cpMode === 'mixed' ? n(cpAlpha) : 1,
      });
      return { out, err: null };
    } catch (e) {
      return { out: null, err: errorMessage(e, t) };
    }
  }, [mode, cpIc50, cpSubstrate, cpKm, cpMode, cpAlpha, t]);

  const activeModelName = inhOutcome?.res
    ? (selectedModel && inhOutcome.res.models[selectedModel] ? selectedModel : inhOutcome.res.bestModel)
    : null;
  const activeModel = activeModelName ? inhOutcome.res.models[activeModelName] : null;

  const inhWorked = useMemo(() => {
    if (!inhOutcome?.res || !activeModel || !activeModelName) return null;
    const res = inhOutcome.res;
    const params = activeModel.params;
    const steps = [
      {
        term: t('kinetics.inhWorkedEquation', { model: t(`kinetics.model_${activeModelName}`) }),
        value: INHIBITION_EQUATIONS[activeModelName],
      },
      {
        term: t('kinetics.inhWorkedGlobalFit'),
        value: t('kinetics.inhWorkedGlobalFitVal', {
          n: res.n,
          levels: res.inhibitorLevels.length,
          dof: activeModel.dof,
          r2: fmt(activeModel.r2, 5),
          rmse: fmtSci(activeModel.rmse, 3),
        }),
      },
      {
        term: t('kinetics.inhWorkedAicc'),
        value: t('kinetics.inhWorkedAiccVal', {
          best: t(`kinetics.model_${res.bestModel}`),
          aicc: fmt(activeModel.aicc, 2),
          delta: fmt(activeModel.deltaAicc ?? 0, 2),
          weight: fmt(activeModel.akaikeWeight * 100, 1),
        }),
      },
      {
        term: t('kinetics.inhWorkedParams'),
        value: activeModelName === 'mixed'
          ? `Vmax = ${fmtSci(params.vmax, 4)}, Km = ${fmtSci(params.km, 4)}, Ki = ${fmtSci(params.ki, 4)}, α = ${fmt(params.alpha, 3)}`
          : `Vmax = ${fmtSci(params.vmax, 4)}, Km = ${fmtSci(params.km, 4)}, Ki = ${fmtSci(params.ki, 4)}`,
      },
    ];
    return steps;
  }, [inhOutcome, activeModel, activeModelName, t]);

  const saveMmRecord = () => {
    if (!mmOutcome?.res) return;
    onRecord?.({
      kind: 'kinetics',
      inputs: { mode: 'mm', mmText, enzConc },
      outputs: { vmax: mmOutcome.res.vmax, km: mmOutcome.res.km, r2: mmOutcome.res.r2 },
      summary: `Michaelis-Menten: Km = ${fmtSci(mmOutcome.res.km, 4)}, Vmax = ${fmtSci(mmOutcome.res.vmax, 4)}, R² = ${fmt(mmOutcome.res.r2, 4)}`,
    });
  };

  const saveInhRecord = () => {
    if (!inhOutcome?.res || !activeModel || !activeModelName) return;
    const res = inhOutcome.res;
    onRecord?.({
      kind: 'kinetics',
      inputs: { mode: 'inhibition', inhText, selectedModel: activeModelName },
      outputs: {
        bestModel: res.bestModel,
        selectedModel: activeModelName,
        vmax: activeModel.params.vmax,
        km: activeModel.params.km,
        ki: activeModel.params.ki,
        alpha: activeModel.params.alpha ?? null,
        r2: activeModel.r2,
        aicc: activeModel.aicc,
        akaikeWeight: activeModel.akaikeWeight,
      },
      summary: `${t(`kinetics.model_${activeModelName}`)}: Ki = ${fmtSci(activeModel.params.ki, 4)}, Km = ${fmtSci(activeModel.params.km, 4)}, Vmax = ${fmtSci(activeModel.params.vmax, 4)} (AICc w = ${fmt(activeModel.akaikeWeight * 100, 1)}%)`,
    });
  };

  const fillConverterFromFit = () => {
    if (!activeModel || !activeModelName) return;
    setCpKm(String(Number(activeModel.params.km.toPrecision(6))));
    setCpMode(activeModelName);
    if (activeModelName === 'mixed' && Number.isFinite(activeModel.params.alpha)) {
      setCpAlpha(String(Number(activeModel.params.alpha.toPrecision(5))));
    }
  };

  return (
    <Card className={mode === 'inhibition' && inhOutcome?.res ? 'is-wide-result' : ''}>
      <div className="field">
        <div className="seg" role="tablist" aria-label={t('kinetics.title')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'mm'}
            className={`seg-btn${mode === 'mm' ? ' is-on' : ''}`}
            onClick={() => setMode('mm')}
          >
            {t('kinetics.modeMm')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'batch'}
            className={`seg-btn${mode === 'batch' ? ' is-on' : ''}`}
            onClick={() => setMode('batch')}
          >
            {t('kinetics.modeBatch')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'inhibition'}
            className={`seg-btn${mode === 'inhibition' ? ' is-on' : ''}`}
            onClick={() => setMode('inhibition')}
          >
            {t('kinetics.modeInhibition')}
          </button>
        </div>
      </div>

      {mode === 'mm' && (
        <>
          <div className="field">
            <label htmlFor="mm-textarea">{t('kinetics.mmInputLabel')}</label>
            <textarea
              id="mm-textarea"
              rows={7}
              value={mmText}
              onChange={(e) => setMmText(e.target.value)}
              spellCheck={false}
            />
          </div>
          <NumField
            label={t('kinetics.enzymeConcLabel')}
            value={enzConc}
            onChange={setEnzConc}
            placeholder="e.g. 1e-6"
          />
          {mmOutcome?.err && <Err>{mmOutcome.err}</Err>}
          {mmOutcome?.res && (
            <>
              <Result
                value={fmtSci(mmOutcome.res.km, 4)}
                unit="mM (Km)"
                rows={[
                  [t('kinetics.km'), `${fmtSci(mmOutcome.res.km, 4)} ± ${fmtSci(mmOutcome.res.seKm, 3)} mM`],
                  [t('kinetics.vmax'), `${fmtSci(mmOutcome.res.vmax, 4)} ± ${fmtSci(mmOutcome.res.seVmax, 3)}`],
                  ['R² / RMSE', `${fmt(mmOutcome.res.r2, 5)} / ${fmtSci(mmOutcome.res.rmse, 3)}`],
                  ...(mmOutcome.res.kcat != null
                    ? [
                        ['kcat (s⁻¹)', fmtSci(mmOutcome.res.kcat, 4)],
                        ['kcat / Km (M⁻¹ s⁻¹)', fmtSci(mmOutcome.res.catalyticEfficiency, 4)],
                      ]
                    : []),
                ]}
                worked={[
                  { term: 'Michaelis–Menten', value: 'v₀ = Vmax·[S] / (Km + [S])' },
                  {
                    term: 'Levenberg–Marquardt',
                    value: `n = ${mmOutcome.res.n}, Km = ${fmtSci(mmOutcome.res.km, 4)} mM, Vmax = ${fmtSci(mmOutcome.res.vmax, 4)}`,
                  },
                  {
                    term: 'R² / RMSE',
                    value: `${fmt(mmOutcome.res.r2, 5)} / ${fmtSci(mmOutcome.res.rmse, 3)}`,
                  },
                  ...(mmOutcome.res.kcat != null
                    ? [{
                        term: 'kcat = Vmax / [E]',
                        value: `${fmtSci(mmOutcome.res.kcat, 4)} s⁻¹`,
                        detail: `kcat/Km = ${fmtSci(mmOutcome.res.catalyticEfficiency, 4)} M⁻¹ s⁻¹`,
                      }]
                    : []),
                ]}
                workedLabel={t('common.worked')}
              />
              <button type="button" className="primary" onClick={saveMmRecord} style={{ marginBottom: 10 }}>
                {t('common.save')}
              </button>
              <KineticsSvgPlot points={mmOutcome.pts} fit={mmOutcome.res} theme={theme} />
            </>
          )}
        </>
      )}

      {mode === 'batch' && (
        <>
          <div className="field">
            <label htmlFor="batch-textarea">{t('kinetics.batchInputLabel')}</label>
            <textarea
              id="batch-textarea"
              rows={7}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
              spellCheck={false}
            />
          </div>
          <div className="row">
            <NumField label={t('kinetics.extCoeff')} value={extCoeff} onChange={setExtCoeff} />
            <NumField label={t('kinetics.pathLen')} value={pathLen} onChange={setPathLen} />
          </div>
          {batchOutcome?.err && <Err>{batchOutcome.err}</Err>}
          {batchOutcome?.res && (
            <Result
              value={fmtSci(batchOutcome.res.samples[0]?.netSlope ?? 0, 4)}
              unit="/unit"
              rows={[
                [t('kinetics.blankSlope'), `${fmtSci(batchOutcome.res.blankSlope, 4)} (n=${batchOutcome.res.blankCount})`],
                ...batchOutcome.res.samples.map((s) => [
                  `${s.name} (R²=${fmt(s.r2, 4)})`,
                  s.rateMicromolarPerUnit != null
                    ? `${fmtSci(s.netSlope, 4)} /unit | ${fmt(s.rateMicromolarPerUnit, 3)} µM/unit`
                    : `${fmtSci(s.netSlope, 4)} /unit`,
                ]),
              ]}
              worked={[
                { term: 'dA/dt', value: 'OLS linear slope per series' },
                {
                  term: t('kinetics.blankSlope'),
                  value: `${fmtSci(batchOutcome.res.blankSlope, 4)} (n=${batchOutcome.res.blankCount})`,
                },
                ...batchOutcome.res.samples.map((s) => ({
                  term: s.name,
                  value: `${fmtSci(s.rawSlope, 4)} − ${fmtSci(batchOutcome.res.blankSlope, 4)} = ${fmtSci(s.netSlope, 4)} /unit`,
                  ...(s.rateMicromolarPerUnit != null
                    ? { detail: `v₀ = net / (ε·l) = ${fmt(s.rateMicromolarPerUnit, 3)} µM/unit` }
                    : {}),
                })),
              ]}
              workedLabel={t('common.worked')}
            />
          )}
        </>
      )}

      {mode === 'inhibition' && (
        <>
          <div className="field">
            <span className="field-label">{t('kinetics.inhPresetsLabel')}</span>
            <div className="chip-row" role="group" aria-label={t('kinetics.inhPresetsLabel')}>
              {INHIBITION_PRESETS.map((preset) => {
                const isActive = inhText.trim() === preset.text;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`chip${isActive ? ' is-active' : ''}`}
                    style={isActive ? {
                      background: 'var(--accent-soft)',
                      borderColor: 'var(--accent-line)',
                      color: 'var(--accent)',
                    } : undefined}
                    onClick={() => setInhText(preset.text)}
                  >
                    {t(preset.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="field">
            <label htmlFor="inh-textarea">{t('kinetics.inhInputLabel')}</label>
            <textarea
              id="inh-textarea"
              rows={8}
              value={inhText}
              onChange={(e) => setInhText(e.target.value)}
              spellCheck={false}
              style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}
            />
            <div className="hint">{t('kinetics.inhInputHint')}</div>
          </div>

          {inhOutcome?.err && <Err>{inhOutcome.err}</Err>}

          {inhOutcome?.res && activeModel && activeModelName && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--s3)' }}>
                <button type="button" className="primary" onClick={saveInhRecord}>
                  {t('common.save')}
                </button>
              </div>

              <div style={{ marginTop: 'var(--s5)', paddingTop: 'var(--s5)', borderTop: '1px solid var(--border)' }}>
                <Result
                  title={t('kinetics.inhResultTitle')}
                  value={fmtSci(activeModel.params.ki, 4)}
                  unit={activeModelName === 'uncompetitive' ? "Ki'" : 'Ki'}
                  note={activeModelName === inhOutcome.res.bestModel
                    ? t('kinetics.inhBestNote', {
                      model: t(`kinetics.model_${activeModelName}`),
                      weight: fmt(activeModel.akaikeWeight * 100, 1),
                    })
                    : t('kinetics.inhSelectedNote', {
                      model: t(`kinetics.model_${activeModelName}`),
                      best: t(`kinetics.model_${inhOutcome.res.bestModel}`),
                    })}
                  rows={[
                    [
                      t('kinetics.vmax'),
                      activeModel.se?.vmax != null
                        ? `${fmtSci(activeModel.params.vmax, 4)} ± ${fmtSci(activeModel.se.vmax, 3)}`
                        : fmtSci(activeModel.params.vmax, 4),
                    ],
                    [
                      t('kinetics.km'),
                      activeModel.se?.km != null
                        ? `${fmtSci(activeModel.params.km, 4)} ± ${fmtSci(activeModel.se.km, 3)}`
                        : fmtSci(activeModel.params.km, 4),
                    ],
                    ...(activeModel.ci95?.ki ? [[
                      t('kinetics.inhKiCi95'),
                      `${fmtSci(activeModel.ci95.ki[0], 4)} – ${fmtSci(activeModel.ci95.ki[1], 4)}`,
                    ]] : []),
                    ...(activeModelName === 'mixed' ? [
                      [
                        t('kinetics.inhAlpha'),
                        activeModel.ci95?.alpha
                          ? `${fmt(activeModel.params.alpha, 3)} (${fmt(activeModel.ci95.alpha[0], 3)} – ${fmt(activeModel.ci95.alpha[1], 3)})`
                          : fmt(activeModel.params.alpha, 3),
                      ],
                      [
                        t('kinetics.inhAlphaKi'),
                        fmtSci(activeModel.params.alpha * activeModel.params.ki, 4),
                      ],
                    ] : []),
                    ['R²', fmt(activeModel.r2, 5)],
                    ['AICc / ΔAICc', `${fmt(activeModel.aicc, 2)} / ${fmt(activeModel.deltaAicc ?? 0, 2)}`],
                    [t('kinetics.inhColWeight'), `${fmt(activeModel.akaikeWeight * 100, 1)}%`],
                  ]}
                  worked={inhWorked}
                  workedLabel={t('common.worked')}
                />

                {/* 4-Model AICc Comparison Table */}
                <div style={{ marginTop: 'var(--s5)' }}>
                  <div className="field-label" style={{ marginBottom: 'var(--s2)' }}>
                    {t('kinetics.inhComparisonTitle')}
                  </div>
                  <div className="hint" style={{ marginTop: 0, marginBottom: 'var(--s2)' }}>
                    {t('kinetics.inhComparisonHint')}
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="series-table">
                      <thead>
                        <tr>
                          <th scope="col">{t('kinetics.inhColModel')}</th>
                          <th scope="col">{t('kinetics.vmax')}</th>
                          <th scope="col">{t('kinetics.km')}</th>
                          <th scope="col">{t('kinetics.inhColKi')}</th>
                          <th scope="col">{t('kinetics.inhColAlpha')}</th>
                          <th scope="col">R²</th>
                          <th scope="col">ΔAICc</th>
                          <th scope="col">{t('kinetics.inhColWeight')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {inhOutcome.res.ranking.map((entry) => {
                          const m = inhOutcome.res.models[entry.model];
                          const isBest = entry.model === inhOutcome.res.bestModel;
                          const isSelected = entry.model === activeModelName;
                          const kiInterval = m.ci95?.ki
                            ? `${fmtSci(m.ci95.ki[0], 4)}–${fmtSci(m.ci95.ki[1], 4)}`
                            : null;
                          return (
                            <tr
                              key={entry.model}
                              onClick={() => setSelectedModel(entry.model)}
                              style={{
                                cursor: 'pointer',
                                background: isSelected ? 'var(--accent-soft)' : undefined,
                              }}
                            >
                              <td>
                                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                                  <button
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedModel(entry.model);
                                    }}
                                    style={{
                                      background: 'none',
                                      border: 'none',
                                      padding: 0,
                                      font: 'inherit',
                                      fontWeight: isSelected ? 600 : 500,
                                      color: isSelected ? 'var(--accent)' : 'var(--text)',
                                      cursor: 'pointer',
                                      textAlign: 'left',
                                    }}
                                  >
                                    {t(`kinetics.model_${entry.model}`)}
                                  </button>
                                  {isBest && (
                                    <span
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '3px',
                                        padding: '1px 7px',
                                        borderRadius: 'var(--r-full)',
                                        fontSize: 'var(--t-xs)',
                                        fontWeight: 600,
                                        background: 'var(--accent-soft)',
                                        color: 'var(--accent)',
                                        border: '1px solid var(--accent-line)',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      <Icons.check size={ICON_SIZE.inline} aria-hidden="true" />
                                      {t('kinetics.inhBestBadge')}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                                {fmtSci(m.params.vmax, 4)}
                              </td>
                              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                                {fmtSci(m.params.km, 4)}
                              </td>
                              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                                <div>
                                  {fmtSci(m.params.ki, 4)}
                                  {entry.model === 'uncompetitive' ? " (Ki')" : ''}
                                </div>
                                {kiInterval && (
                                  <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-dim)' }}>
                                    {kiInterval}
                                  </div>
                                )}
                              </td>
                              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                                {entry.model === 'mixed' ? fmt(m.params.alpha, 3) : '—'}
                              </td>
                              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                                {fmt(m.r2, 5)}
                              </td>
                              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                                {fmt(m.deltaAicc ?? 0, 2)}
                              </td>
                              <td style={{ fontFamily: 'var(--font-num)', fontVariantNumeric: 'tabular-nums' }}>
                                {`${fmt(m.akaikeWeight * 100, 1)}%`}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Interactive Dual-View SVG Plot */}
                <InhibitionSvgPlot
                  res={inhOutcome.res}
                  modelName={activeModelName}
                  plotView={plotView}
                  onChangePlotView={setPlotView}
                  theme={theme}
                  t={t}
                />

                {/* Cheng-Prusoff IC50 <-> Ki Quick Converter Card */}
                <div
                  style={{
                    marginTop: 'var(--s5)',
                    padding: 'var(--s4)',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--r-md)',
                    background: 'var(--surface-2)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 'var(--s2)',
                      marginBottom: 'var(--s3)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 'var(--t-base)', color: 'var(--text)' }}>
                        {t('kinetics.cpTitle')}
                      </div>
                      <div className="hint" style={{ marginTop: '2px' }}>
                        {t('kinetics.cpSubtitle')}
                      </div>
                    </div>
                    <button type="button" className="chip" onClick={fillConverterFromFit}>
                      {t('kinetics.cpFillFromFit')}
                    </button>
                  </div>

                  <div className="row">
                    <NumField label={t('kinetics.cpIc50')} value={cpIc50} onChange={setCpIc50} min="0" />
                    <NumField label={t('kinetics.cpSubstrate')} value={cpSubstrate} onChange={setCpSubstrate} min="0" />
                  </div>

                  <div className="row">
                    <NumField label={t('kinetics.cpKm')} value={cpKm} onChange={setCpKm} min="0" />
                    <div className="field">
                      <label htmlFor="cp-mode-select">{t('kinetics.cpMode')}</label>
                      <select id="cp-mode-select" value={cpMode} onChange={(e) => setCpMode(e.target.value)}>
                        {INHIBITION_MODELS.map((m) => (
                          <option key={m} value={m}>{t(`kinetics.model_${m}`)}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {cpMode === 'mixed' && (
                    <NumField label={t('kinetics.cpAlpha')} value={cpAlpha} onChange={setCpAlpha} min="0" />
                  )}

                  {cpOutcome?.err && <Err>{cpOutcome.err}</Err>}
                  {cpOutcome?.out && (
                    <div className="result-grid" style={{ marginTop: 'var(--s3)' }}>
                      <div>
                        <span>{t('kinetics.cpKiResult')}</span>
                        <strong>{fmtSci(cpOutcome.out.ki, 4)}</strong>
                      </div>
                      {cpOutcome.out.kiPrime != null && (
                        <div>
                          <span>{t('kinetics.cpKiPrimeResult')}</span>
                          <strong>{fmtSci(cpOutcome.out.kiPrime, 4)}</strong>
                        </div>
                      )}
                      <div>
                        <span>{t('kinetics.cpSubstrateRatio')}</span>
                        <strong>{fmt(cpOutcome.out.sOverKm, 3)}</strong>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </>
      )}
    </Card>
  );
}
