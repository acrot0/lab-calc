import { useId, useState } from 'react';
import { serializeJournalDiagram, JOURNAL_PRESETS, diagramFilename } from '../svg-export.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { saveFile, SAVE_FAILED } from '../../runtime/save-file';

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
