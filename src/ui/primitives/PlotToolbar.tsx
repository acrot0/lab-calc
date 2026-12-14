import React, { useState } from 'react';
import { SciPlot, plotSeriesToCsv, type SciPlotSpec } from './SciPlot';
import { PUBLICATION_PRESETS, type PublicationPreset } from './publication-presets';
import { SAVE_FAILED, saveFile } from '../../runtime/save-file';
import type { PublicationDpi } from '../../runtime/svg-raster';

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

export function InstrumentPlot({ spec, locale, ...tools }: {
  spec: SciPlotSpec; locale: 'zh' | 'en';
  draggableMarker?: number; onMarkerDrag?: (x:number,y:number)=>void;
}) {
  const [zoomed, setZoomed] = useState(false);
  const [reset, setReset] = useState(0);
  return (
    <div className="lc-plot-wrap">
      <PlotToolbar spec={spec} locale={locale} zoomed={zoomed} onResetZoom={() => setReset((value) => value + 1)} />
      <SciPlot {...spec} {...tools} onZoomChange={setZoomed} resetZoomSignal={reset} />
    </div>
  );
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
  const [dpi, setDpi] = useState<PublicationDpi>(600);
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);

  const t = locale === 'zh'
    ? { reset: '重置缩放', svg: '导出 SVG', png: '导出 PNG', csv: '导出 CSV', preset: '期刊版面预设', dpi: 'PNG 分辨率', failed: '导出失败，请重试。' }
    : { reset: 'Reset zoom', svg: 'SVG', png: 'PNG', csv: 'CSV', preset: 'Journal figure preset', dpi: 'PNG resolution', failed: 'Export failed. Try again.' };

  const slug = (title ?? spec.title ?? 'plot')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-|-$/g, '') || 'plot';

  const exportFigure = async (format: 'svg' | 'png'): Promise<void> => {
    setExporting(true);
    setFailed(false);
    try {
      const { toPublicationSvg } = await import('./publication-svg');
      const markup = toPublicationSvg(spec, { preset });
      const callback = format === 'svg' ? onExportSvg : onExportPng;
      if (callback) {
        await callback(markup, preset);
        return;
      }
      const { widthMm, heightMm } = PUBLICATION_PRESETS[preset];
      const blob = format === 'svg'
        ? new Blob([markup], { type: 'image/svg+xml;charset=utf-8' })
        : await (await import('../../runtime/svg-raster')).rasterizePublicationSvg(markup, { widthMm, heightMm, dpi });
      const filename = format === 'svg' ? `${slug}-${preset}.svg` : `${slug}-${preset}-${dpi}dpi.png`;
      setFailed(!blob || await saveFile({ content: blob, filename, mime: blob.type }) === SAVE_FAILED);
    } catch {
      setFailed(true);
    } finally {
      setExporting(false);
    }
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

        <button type="button" className="lc-btn lc-btn--sm" disabled={exporting} onClick={() => void exportFigure('svg')}>
          {t.svg}
        </button>
        <select className="lc-field-select" aria-label={t.dpi} value={dpi} onChange={(e) => setDpi(Number(e.target.value) as PublicationDpi)}>
          <option value={600}>600 DPI</option>
          <option value={300}>300 DPI</option>
        </select>
        <button type="button" className="lc-btn lc-btn--sm" disabled={exporting} onClick={() => void exportFigure('png')}>
          {t.png}
        </button>
        <button type="button" className="lc-btn lc-btn--sm" onClick={handleCsv}>
          {t.csv}
        </button>
      </div>
      {failed && <span className="lc-result-note" role="status">{t.failed}</span>}
    </div>
  );
}
