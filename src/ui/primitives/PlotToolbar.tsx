import React, { useState } from 'react';
import {
  PUBLICATION_PRESETS,
  SciPlot,
  plotSeriesToCsv,
  toPublicationSvg,
  type PublicationPreset,
  type SciPlotSpec,
} from './SciPlot';
import { saveFile } from '../../runtime/save-file';

export interface PlotToolbarProps {
  title?: string;
  spec: SciPlotSpec;
  zoomed?: boolean;
  onResetZoom?: () => void;
  onExportSvg?: (svgMarkup: string, preset: PublicationPreset) => void;
  onExportPng?: (svgMarkup: string, preset: PublicationPreset) => void;
  onExportCsv?: (csvContent: string) => void;
  locale?: 'zh' | 'en';
  className?: string;
}

function triggerDownload(blob: Blob, filename: string): void {
  void saveFile({ content: blob, filename, mime: blob.type });
}

export function InstrumentPlot({ spec, locale }: { spec: SciPlotSpec; locale: 'zh' | 'en' }) {
  const [zoomed, setZoomed] = useState(false);
  const [reset, setReset] = useState(0);
  return (
    <div className="lc-plot-wrap">
      <PlotToolbar spec={spec} locale={locale} zoomed={zoomed} onResetZoom={() => setReset((value) => value + 1)} />
      <SciPlot {...spec} onZoomChange={setZoomed} resetZoomSignal={reset} />
    </div>
  );
}

async function svgMarkupToPngBlob(svgMarkup: string, scale = 3): Promise<Blob | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function PlotToolbar({
  title,
  spec,
  zoomed = false,
  onResetZoom,
  onExportSvg,
  onExportPng,
  onExportCsv,
  locale = 'zh',
  className = '',
}: PlotToolbarProps): React.ReactElement {
  const [preset, setPreset] = useState<PublicationPreset>('nature-single');

  const t = locale === 'zh'
    ? { reset: '重置缩放', svg: '导出 SVG', png: '导出 PNG', csv: '导出 CSV', preset: '期刊版面预设' }
    : { reset: 'Reset zoom', svg: 'SVG', png: 'PNG', csv: 'CSV', preset: 'Journal figure preset' };

  const slug = (title ?? spec.title ?? 'plot')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-|-$/g, '') || 'plot';

  const handleSvg = (): void => {
    const markup = toPublicationSvg(spec, { preset });
    if (onExportSvg) {
      onExportSvg(markup, preset);
      return;
    }
    triggerDownload(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }), `${slug}-${preset}.svg`);
  };

  const handlePng = async (): Promise<void> => {
    const markup = toPublicationSvg(spec, { preset });
    if (onExportPng) {
      onExportPng(markup, preset);
      return;
    }
    const pngBlob = await svgMarkupToPngBlob(markup, 3);
    if (pngBlob) triggerDownload(pngBlob, `${slug}-${preset}.png`);
  };

  const handleCsv = (): void => {
    const csv = plotSeriesToCsv(spec);
    if (onExportCsv) {
      onExportCsv(csv);
      return;
    }
    triggerDownload(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }), `${slug}.csv`);
  };

  return (
    <div className={`lc-plot-toolbar${className ? ` ${className}` : ''}`}>
      <span className="lc-plot-toolbar-title">{title ?? spec.title ?? ''}</span>

      <div className="lc-plot-toolbar-group">
        <select
          className="lc-field-select"
          aria-label={t.preset}
          value={preset}
          style={{ width: 'auto', minHeight: '30px', padding: '0 var(--s2)', fontSize: 'var(--t-xs)' }}
          onChange={(e) => setPreset(e.target.value as PublicationPreset)}
        >
          {(Object.keys(PUBLICATION_PRESETS) as PublicationPreset[]).map((key) => (
            <option key={key} value={key}>
              {PUBLICATION_PRESETS[key].label}
            </option>
          ))}
        </select>

        {zoomed && onResetZoom && (
          <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={onResetZoom}>
            {t.reset}
          </button>
        )}

        <button type="button" className="lc-btn lc-btn--sm" onClick={handleSvg}>
          {t.svg}
        </button>
        <button type="button" className="lc-btn lc-btn--sm" onClick={handlePng}>
          {t.png}
        </button>
        <button type="button" className="lc-btn lc-btn--sm" onClick={handleCsv}>
          {t.csv}
        </button>
      </div>
    </div>
  );
}
