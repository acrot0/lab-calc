import React, { useId, useState } from 'react';
import { serializeJournalDiagram, JOURNAL_PRESETS, diagramFilename } from '../svg-export.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { saveFile, SAVE_FAILED } from '../../runtime/save-file';
import { sizeCanvas } from '../chart-animate.mjs';

export const HIDDEN_SVG_STYLE = {
  position: 'absolute',
  width: 0,
  height: 0,
  overflow: 'hidden',
  pointerEvents: 'none',
};

/** Map a pointer event on a scaled canvas to logical (width × height) pixels. */
export function pointerToCanvas(e, canvas, width, height) {
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (!rect || rect.width === 0 || rect.height === 0) return null;
  return {
    px: ((e.clientX - rect.left) / rect.width) * width,
    py: ((e.clientY - rect.top) / rect.height) * height,
  };
}

/**
 * Find bracketing indices `[lo, hi, t]` for `targetX` in a sorted series.
 */
export function bracketSeries(points, xKey, targetX) {
  if (!points?.length) return null;
  if (points.length === 1 || targetX <= points[0][xKey]) return { lo: 0, hi: 0, t: 0 };
  const last = points.length - 1;
  if (targetX >= points[last][xKey]) return { lo: last, hi: last, t: 0 };
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][xKey] <= targetX) lo = mid;
    else hi = mid;
  }
  const x0 = points[lo][xKey];
  const x1 = points[hi][xKey];
  const t = x1 === x0 ? 0 : (targetX - x0) / (x1 - x0);
  return { lo, hi, t };
}

/** Resolve a computed CSS custom property color for Canvas 2D contexts. */
function resolveCanvasToken(el, tokens, fallback) {
  if (typeof getComputedStyle === 'function') {
    const target = el ?? (typeof document !== 'undefined' ? document.documentElement : null);
    if (target) {
      try {
        const style = getComputedStyle(target);
        for (const name of tokens) {
          const val = style.getPropertyValue(name).trim();
          if (val) return val;
        }
      } catch {
        // Ignore detached or non-browser environments.
      }
    }
  }
  return fallback;
}

/**
 * Draw or clear a zero-jank pointer crosshair + edge coordinate pill on a
 * dedicated overlay `<canvas>` stacked above a chart canvas.
 */
export function drawCrosshairOverlay(overlayCanvas, {
  width, height, pad, px, py, dots = [], label, colors,
}) {
  if (!overlayCanvas) return;
  const ctx = sizeCanvas(overlayCanvas, width, height);
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  if (px == null || py == null || !pad || !colors) return;

  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;

  const surfaceColor = resolveCanvasToken(
    overlayCanvas,
    ['--surface-1', '--surface-2', '--surface'],
    'Canvas',
  );
  const ruleColor = resolveCanvasToken(
    overlayCanvas,
    ['--rule-strong', '--rule', '--border'],
    colors.axis,
  );
  const inkColor = resolveCanvasToken(
    overlayCanvas,
    ['--ink', '--text'],
    colors.label ?? 'CanvasText',
  );

  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = colors.eq ?? ruleColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px, pad.t);
  ctx.lineTo(px, pad.t + ph);
  ctx.moveTo(pad.l, py);
  ctx.lineTo(pad.l + pw, py);
  ctx.stroke();
  ctx.restore();

  for (const dot of dots) {
    ctx.fillStyle = dot.color ?? colors.point ?? colors.curve;
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = surfaceColor;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  if (label) {
    ctx.save();
    ctx.font = '11px ui-monospace, monospace';
    const tw = ctx.measureText(label).width;
    const boxW = tw + 12;
    const boxH = 20;
    const placeLeft = px > pad.l + pw * 0.5;
    const boxX = placeLeft ? pad.l + 6 : pad.l + pw - boxW - 6;
    const boxY = pad.t + 4;

    ctx.fillStyle = surfaceColor;
    ctx.strokeStyle = ruleColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(boxX, boxY, boxW, boxH, 4);
    } else {
      ctx.rect(boxX, boxY, boxW, boxH);
    }
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = inkColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, boxX + boxW / 2, boxY + boxH / 2);
    ctx.restore();
  }
}

/**
 * Reusable journal-ready SVG export toolbar for diagrams and plots.
 *
 * Provides a journal width preset selector, a white-paper contrast toggle
 * (for researchers working in dark themes), and a one-click SVG export button.
 */
export default function DiagramToolbar({
  svgRef,
  filenameBase = 'diagram',
  title,
  extraActions = null,
  theme,
}) {
  const { t } = useI18n();
  const selectId = useId();
  const paperId = useId();
  const [preset, setPreset] = useState('natureSingle');
  const [paperLight, setPaperLight] = useState(false);
  const [status, setStatus] = useState('');

  async function handleExport() {
    const svg = svgRef?.current;
    if (!svg) return;

    let background;
    if (!paperLight) {
      const surfaceEl = svg.closest('.diagram')?.querySelector('.diagram-svg')
        ?? svg.closest('.chart-figure')?.querySelector('canvas')
        ?? svg;
      try {
        const bg = getComputedStyle(surfaceEl).backgroundColor;
        if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') background = bg;
      } catch {
        background = undefined;
      }
    }

    const markup = serializeJournalDiagram(svg, { preset, background, paperLight });
    if (!markup) return;

    const resolvedTheme = theme
      ?? (typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined)
      ?? 'default';
    const stem = preset === 'standard' ? filenameBase : `${filenameBase}-${preset}`;
    const result = await saveFile(
      markup,
      diagramFilename(stem, paperLight ? `${resolvedTheme}-paper` : resolvedTheme),
      'image/svg+xml;charset=utf-8',
    );
    setStatus(result === SAVE_FAILED
      ? t('diagram.exportFailed')
      : t('diagram.exported'));
    setTimeout(() => setStatus(''), 1800);
  }

  return (
    <div
      className="diagram-toolbar"
      role="toolbar"
      aria-label={title || t('diagram.toolbarLabel')}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '8px',
        marginTop: '8px',
        fontSize: 'var(--t-xs, 12px)',
        color: 'var(--ink-soft)',
      }}
    >
      <select
        id={selectId}
        value={preset}
        onChange={(e) => setPreset(e.target.value)}
        aria-label={t('diagram.columnWidth')}
        style={{
          padding: '4px 8px',
          border: '1px solid var(--rule)',
          borderRadius: 'var(--r-sm, 6px)',
          background: 'var(--surface-1, var(--surface-2))',
          color: 'var(--ink)',
          font: 'inherit',
          fontSize: 'inherit',
          minWidth: 0,
          maxWidth: '100%',
        }}
      >
        <option value="standard">{t('diagram.presetStandard')}</option>
        {Object.entries(JOURNAL_PRESETS).map(([key, spec]) => (
          <option key={key} value={key}>{spec.label}</option>
        ))}
      </select>

      <label
        htmlFor={paperId}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          color: 'var(--ink)',
          userSelect: 'none',
        }}
      >
        <input
          id={paperId}
          type="checkbox"
          checked={paperLight}
          onChange={(e) => setPaperLight(e.target.checked)}
          style={{ accentColor: 'var(--accent)', margin: 0 }}
        />
        <span>{t('diagram.whitePaper')}</span>
      </label>

      <button
        type="button"
        className="diagram-export"
        onClick={handleExport}
        title={t('diagram.exportTitle')}
      >
        <Icons.download size={ICON_SIZE.inline} aria-hidden="true" />
        <span>{status || t('diagram.export')}</span>
      </button>

      {extraActions}
    </div>
  );
}
