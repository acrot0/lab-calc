import { useEffect, useId, useRef, useState } from 'react';
import { Icons } from '../icons.jsx';
import { useI18n } from '../preferences-bindings.jsx';
import { SAVE_FAILED, saveFile } from '../../runtime/save-file';
import { recipeQr } from '../../runtime/recipe-qr';
import { svgMarkupToPngBlob } from '../../runtime/svg-raster';
import { GhsPictogram, GHS_CODES, GHS_REGISTRY } from '../assets/ghs';
import { renderSvgNodes } from '../assets/svg-nodes';
import { AppDialog } from '../primitives/Overlays';

const STORAGE_OPTIONS = ['RT', '4 °C', '-20 °C'];
const DANGER_GHS_CODES = new Set(['GHS01', 'GHS02', 'GHS03', 'GHS05', 'GHS06', 'GHS08']);

/** Resolve regulatory GHS SVG markup into standalone inline colors for thermal/color export. */
function resolveGhsMarkup(code, monochrome) {
  const item = GHS_REGISTRY[code];
  if (!item) return '';
  const border = monochrome ? '#111111' : '#d91c24';
  return item.markup
    .replaceAll('var(--ghs-border, #d91c24)', border)
    .replaceAll('fill="red"', `fill="${border}"`)
    .replaceAll('var(--ghs-surface, #ffffff)', '#ffffff')
    .replaceAll('var(--ghs-ink, #111111)', '#111111');
}

/** Compute GHS diamond positions inside the right-hand hazard zone (x: 198..272, y: 27..91). */
function layoutGhsDiamonds(codes) {
  const n = codes.length;
  if (n === 0) return [];
  if (n === 1) {
    return [{ code: codes[0], x: 215, y: 31, size: 46 }];
  }
  if (n === 2) {
    return codes.map((code, i) => ({ code, x: 199 + i * 37, y: 40, size: 35 }));
  }
  if (n <= 4) {
    return codes.map((code, i) => ({
      code,
      x: 204 + (i % 2) * 33,
      y: 28 + Math.floor(i / 2) * 31,
      size: 29,
    }));
  }
  if (n <= 6) {
    return codes.map((code, i) => ({
      code,
      x: 199 + (i % 3) * 25,
      y: 32 + Math.floor(i / 3) * 26,
      size: 23,
    }));
  }
  return codes.map((code, i) => ({
    code,
    x: 203 + (i % 3) * 22,
    y: 28 + Math.floor(i / 3) * 21,
    size: 20,
  }));
}

function ghsSignalWord(codes, t) {
  if (!codes.length) return '';
  const isDanger = codes.some((c) => DANGER_GHS_CODES.has(c));
  return isDanger ? t('uiV3.labelDanger') : t('uiV3.labelWarning');
}

function todayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addExpiryOffset(baseIso, { days = 0, months = 0 }) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(baseIso ?? '').trim());
  const base = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date();
  if (Number.isNaN(base.getTime())) return todayIso();
  if (months > 0) {
    const origDay = base.getDate();
    base.setMonth(base.getMonth() + months);
    if (base.getDate() !== origDay) base.setDate(0);
  }
  if (days > 0) {
    base.setDate(base.getDate() + days);
  }
  return todayIso(base);
}

function truncateText(value, maxChars) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function wrapLabelLines(value, maxChars = 44, maxLines = 2) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return [];
  const words = text.split(' ');
  const lines = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else if (!current) {
      lines.push(truncateText(word, maxChars));
      if (lines.length >= maxLines) return lines;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        lines[maxLines - 1] = truncateText(`${lines[maxLines - 1]} ${word}`, maxChars);
        return lines;
      }
      current = word.length > maxChars ? truncateText(word, maxChars) : word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/**
 * Printable & exportable 70 x 38 mm thermal bottle label modal.
 *
 * Renders an inline standalone SVG (`viewBox="0 0 280 152"`) with explicit
 * inline styles so downloaded `.svg` files and printed thermal labels match
 * the live preview regardless of viewer stylesheet support.
 */
export default function BottleLabelModal({ open, onClose, initial }) {
  const { t, locale } = useI18n();
  const nameInputId = useId();
  const concInputId = useId();
  const notesInputId = useId();
  const prepInputId = useId();
  const expInputId = useId();
  const lotInputId = useId();
  const locInputId = useId();
  const initialsInputId = useId();

  const nameRef = useRef(null);
  const svgRef = useRef(null);

  const [name, setName] = useState('');
  const [concentration, setConcentration] = useState('');
  const [notes, setNotes] = useState('');
  const [prepDate, setPrepDate] = useState(() => todayIso());
  const [expDate, setExpDate] = useState('');
  const [expPreset, setExpPreset] = useState('');
  const [storage, setStorage] = useState('RT');
  const [lot, setLot] = useState('');
  const [location, setLocation] = useState('');
  const [initials, setInitials] = useState('');
  const [selectedGhs, setSelectedGhs] = useState([]);
  const [monochrome, setMonochrome] = useState(false);
  const [qr, setQr] = useState(null);
  const [exportFailed, setExportFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(initial?.title ?? '');
    setConcentration(initial?.concentration ?? '');
    setNotes(initial?.summary ?? '');
    setPrepDate(todayIso());
    setExpDate(initial?.expiry ?? '');
    setExpPreset('');
    setStorage(initial?.storage || 'RT');
    setLot(initial?.lot ?? '');
    setLocation(initial?.location ?? '');
    setSelectedGhs(
      Array.isArray(initial?.ghs)
        ? initial.ghs.filter((code) => GHS_CODES.includes(code))
        : [],
    );
  }, [open, initial]);

  useEffect(() => {
    if (!open || !name.trim()) { setQr(null); return undefined; }
    let live = true;
    const title = [...name.trim()].slice(0, 12).join('');
    const detail = [...concentration].slice(0, 18).join('');
    const code = initial?.recipeLink ?? `LC1|${initial?.bottleId ?? ''}|${title}|${detail}`;
    void recipeQr(code).then((value) => { if (live) setQr(value); })
      .catch(() => { if (live) setQr(null); });
    return () => { live = false; };
  }, [open, initial?.bottleId, initial?.recipeLink, name, concentration]);

  useEffect(() => {
    if (!open) return undefined;
    const focusTimer = typeof window !== 'undefined'
      ? window.setTimeout(() => nameRef.current?.focus(), 0)
      : null;
    return () => {
      if (focusTimer !== null) window.clearTimeout(focusTimer);
    };
  }, [open]);

  if (!open) return null;

  const hasGhs = selectedGhs.length > 0;
  const ghsLayout = layoutGhsDiamonds(selectedGhs);
  const signalWord = ghsSignalWord(selectedGhs, t);

  const storageLabel = storage === 'RT' ? t('label.storageRt') : storage;
  const displayName = truncateText(name || t('label.namePlaceholder'), hasGhs ? 22 : 34);
  const nameFontSize = displayName.length > (hasGhs ? 18 : 26)
    ? 11.5
    : displayName.length > (hasGhs ? 13 : 18)
      ? 12.5
      : 14;
  const displayConc = truncateText(concentration, hasGhs ? 26 : 40);
  const noteLines = wrapLabelLines(notes, hasGhs ? 30 : 44, 2);
  const displayLot = truncateText(lot || '—', 18);
  const displayInitials = truncateText(initials || '—', 14);
  const displayLocation = truncateText(location, qr ? 23 : 36);

  const labelAccent = monochrome ? '#111111' : '#0f766e';
  const labelBorder = monochrome ? '#111111' : '#9ca3af';
  const labelDivider = monochrome ? '#111111' : '#d1d5db';
  const labelMetaInk = monochrome ? '#111111' : '#6b7280';
  const labelBodyInk = monochrome ? '#111111' : '#374151';
  const labelSignalFill = monochrome ? '#111111' : '#d91c24';

  function toggleGhs(code) {
    setSelectedGhs((prev) => (
      prev.includes(code)
        ? prev.filter((c) => c !== code)
        : GHS_CODES.filter((c) => c === code || prev.includes(c))
    ));
  }

  function applyExpiryPreset(key, offset) {
    setExpPreset(key);
    setExpDate(addExpiryOffset(prepDate, offset));
  }

  function serializeSvg() {
    const el = svgRef.current;
    if (!el) return '';
    const raw = typeof XMLSerializer !== 'undefined'
      ? new XMLSerializer().serializeToString(el)
      : el.outerHTML;
    return raw.includes('xmlns=')
      ? raw
      : raw.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  async function handleDownload(format = 'svg') {
    const markup = serializeSvg();
    if (!markup) return;
    setExportFailed(false);
    const safeName = (name || 'solution')
      .trim()
      .toLowerCase()
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'solution';
    try {
      let content = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
      if (format !== 'svg') {
        const image = await svgMarkupToPngBlob(markup, 4);
        if (!image) throw new Error('Label could not be rasterized');
        content = image;
        if (format === 'pdf') {
          const { labelPdf } = await import('../../runtime/pdf-label');
          const bytes = await labelPdf(image);
          content = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
        }
      }
      setExportFailed(await saveFile(content, `${safeName}-label.${format}`, content.type) === SAVE_FAILED);
    } catch { setExportFailed(true); }
  }

  function handlePrintLabel() {
    const markup = serializeSvg();
    if (!markup || typeof document === 'undefined') return;
    const html = `<!doctype html><html><head><meta charset="utf-8" /><style>@page{size:70mm 38mm;margin:0;}html,body{margin:0;padding:0;width:70mm;height:38mm;overflow:hidden;background:#ffffff;}svg{display:block;width:70mm;height:38mm;}</style></head><body>${markup}</body></html>`;

    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const cleanup = () => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    };

    const win = iframe.contentWindow;
    if (win && win.document) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      win.addEventListener?.('afterprint', cleanup, { once: true });
      win.focus();
      win.print();
      window.setTimeout(cleanup, 1500);
      return;
    }

    cleanup();
    const popup = typeof window !== 'undefined' ? window.open('', '_blank') : null;
    if (popup && popup.document) {
      popup.document.open();
      popup.document.write(html);
      popup.document.close();
      popup.focus();
      popup.print();
    }
  }

  const svgFont = "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

  return (
    <AppDialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={t('label.modalTitle')}
      description={t('label.modalSubtitle')}
      closeLabel={t('label.close')}
      className="bottle-label-modal"
    >
      <div className="modal-body">
        <div
          className="bottle-label-preview"
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--s2)' }}
        >
          <svg
            ref={svgRef}
            className="bottle-label-svg"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 280 152"
            width="280"
            height="152"
            role="img"
            aria-label={t('label.previewAria')}
            style={{
              display: 'block',
              width: '100%',
              maxWidth: '350px',
              height: 'auto',
              background: '#ffffff',
              fontFamily: svgFont,
            }}
          >
            <rect
              x="1.5"
              y="1.5"
              width="277"
              height="149"
              rx="5"
              fill="#ffffff"
              stroke={labelBorder}
              strokeWidth="1"
              strokeDasharray="4 3"
            />
            <path
              d="M 6.5 1.5 H 273.5 A 5 5 0 0 1 278.5 6.5 V 24 H 1.5 V 6.5 A 5 5 0 0 1 6.5 1.5 Z"
              fill={labelAccent}
            />
            <text
              x="10"
              y="16"
              fill="#ffffff"
              style={{
                fontFamily: svgFont,
                fontSize: '8.5px',
                fontWeight: 700,
                letterSpacing: '0.8px',
              }}
            >
              {t('label.svgHeader')}
            </text>
            {signalWord && (
              <>
                <rect x="148" y="5" width="56" height="14" rx="7" fill="#ffffff" />
                <text
                  x="176"
                  y="14.5"
                  textAnchor="middle"
                  fill={labelSignalFill}
                  style={{
                    fontFamily: svgFont,
                    fontSize: '8px',
                    fontWeight: 800,
                    letterSpacing: '0.4px',
                  }}
                >
                  {signalWord}
                </text>
              </>
            )}
            <rect x="210" y="5" width="60" height="14" rx="7" fill="#ffffff" />
            <text
              x="240"
              y="14.5"
              textAnchor="middle"
              fill={labelAccent}
              style={{
                fontFamily: svgFont,
                fontSize: '8.5px',
                fontWeight: 700,
              }}
            >
              {storageLabel}
            </text>

            <text
              x="10"
              y="42"
              fill="#111827"
              style={{
                fontFamily: svgFont,
                fontSize: `${nameFontSize}px`,
                fontWeight: 700,
              }}
            >
              {displayName}
            </text>

            {displayConc && (
              <text
                x="10"
                y="58"
                fill={labelAccent}
                style={{
                  fontFamily: svgFont,
                  fontSize: '10.5px',
                  fontWeight: 600,
                }}
              >
                {displayConc}
              </text>
            )}

            {noteLines.map((line, idx) => (
              <text
                key={`${idx}-${line}`}
                x="10"
                y={73 + idx * 11}
                fill={labelBodyInk}
                style={{
                  fontFamily: svgFont,
                  fontSize: '8.5px',
                  fontWeight: 400,
                }}
              >
                {line}
              </text>
            ))}

            {hasGhs && ghsLayout.map(({ code, x, y, size }) => {
              const meta = GHS_REGISTRY[code];
              return (
                <svg
                  key={code}
                  x={x}
                  y={y}
                  width={size}
                  height={size}
                  viewBox={meta.viewBox}
                >
                  {renderSvgNodes(resolveGhsMarkup(code, monochrome))}
                </svg>
              );
            })}

            <line x1="10" y1="95" x2="270" y2="95" stroke={labelDivider} strokeWidth="0.75" />

            <text
              x="10"
              y="109"
              style={{ fontFamily: svgFont, fontSize: '8.5px', fontVariantNumeric: 'tabular-nums' }}
            >
              <tspan fill={labelMetaInk} fontWeight="600">{`${t('label.svgPrep')} `}</tspan>
              <tspan fill="#111827" fontWeight="600">{prepDate || '—'}</tspan>
            </text>
            <text
              x={qr ? 110 : 145}
              y="109"
              style={{ fontFamily: svgFont, fontSize: '8.5px', fontVariantNumeric: 'tabular-nums' }}
            >
              <tspan fill={labelMetaInk} fontWeight="600">{`${t('label.svgExp')} `}</tspan>
              <tspan fill="#111827" fontWeight="600">{expDate || '—'}</tspan>
            </text>

            <text
              x="10"
              y="125"
              style={{ fontFamily: svgFont, fontSize: '8.5px', fontVariantNumeric: 'tabular-nums' }}
            >
              <tspan fill={labelMetaInk} fontWeight="600">{`${t('label.svgLot')} `}</tspan>
              <tspan fill="#111827" fontWeight="500">{displayLot}</tspan>
            </text>
            <text
              x={qr ? 110 : 145}
              y="125"
              style={{ fontFamily: svgFont, fontSize: '8.5px' }}
            >
              <tspan fill={labelMetaInk} fontWeight="600">{`${t('label.svgBy')} `}</tspan>
              <tspan fill="#111827" fontWeight="500">{displayInitials}</tspan>
            </text>

            {displayLocation && (
              <text
                x="10"
                y="141"
                style={{ fontFamily: svgFont, fontSize: '8px' }}
              >
                <tspan fill={labelMetaInk} fontWeight="600">{`${t('label.svgLoc')} `}</tspan>
                <tspan fill={labelBodyInk} fontWeight="500">{displayLocation}</tspan>
              </text>
            )}
            {qr && <svg x="222" y="96" width="53" height="53" viewBox={`0 0 ${qr.size} ${qr.size}`} aria-hidden="true">
              <rect width={qr.size} height={qr.size} fill="white" />
              <path d={qr.path} fill="black" shapeRendering="crispEdges" />
            </svg>}
          </svg>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', maxWidth: '350px', gap: 'var(--s2)' }}>
            <button
              type="button"
              role="switch"
              aria-checked={monochrome}
              className={`chip${monochrome ? ' is-active' : ''}`}
              onClick={() => setMonochrome((v) => !v)}
            >
              {monochrome ? t('uiV3.labelMonoOn') : t('uiV3.labelMonoOff')}
            </button>
            {hasGhs && (
              <button
                type="button"
                className="link-btn"
                onClick={() => setSelectedGhs([])}
              >
                {t('uiV3.labelClearGhs', { n: selectedGhs.length })}
              </button>
            )}
          </div>
        </div>

        <div className="bottle-label-form">
            <div className="row">
              <div className="field">
                <label htmlFor={nameInputId}>{t('label.name')}</label>
                <input
                  ref={nameRef}
                  id={nameInputId}
                  type="text"
                  value={name}
                  placeholder={t('label.namePlaceholder')}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor={concInputId}>{t('label.concentration')}</label>
                <input
                  id={concInputId}
                  type="text"
                  value={concentration}
                  placeholder={t('label.concentrationPlaceholder')}
                  onChange={(e) => setConcentration(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor={notesInputId}>{t('label.notes')}</label>
              <input
                id={notesInputId}
                type="text"
                value={notes}
                placeholder={t('label.notesPlaceholder')}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <div className="row">
              <div className="field">
                <label htmlFor={prepInputId}>{t('label.prepDate')}</label>
                <input
                  id={prepInputId}
                  type="date"
                  value={prepDate}
                  onChange={(e) => setPrepDate(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor={expInputId}>{t('label.expDate')}</label>
                <input
                  id={expInputId}
                  type="date"
                  value={expDate}
                  onChange={(e) => {
                    setExpDate(e.target.value);
                    setExpPreset('');
                  }}
                />
                <div
                  className="bottle-label-chips-row"
                  role="group"
                  aria-label={t('label.expQuickGroup')}
                  style={{ marginTop: 'var(--s2)' }}
                >
                  <button
                    type="button"
                    className={`chip${expPreset === '7d' ? ' is-active' : ''}`}
                    aria-pressed={expPreset === '7d'}
                    onClick={() => applyExpiryPreset('7d', { days: 7 })}
                  >
                    {t('label.exp7d')}
                  </button>
                  <button
                    type="button"
                    className={`chip${expPreset === '30d' ? ' is-active' : ''}`}
                    aria-pressed={expPreset === '30d'}
                    onClick={() => applyExpiryPreset('30d', { days: 30 })}
                  >
                    {t('label.exp30d')}
                  </button>
                  <button
                    type="button"
                    className={`chip${expPreset === '6m' ? ' is-active' : ''}`}
                    aria-pressed={expPreset === '6m'}
                    onClick={() => applyExpiryPreset('6m', { months: 6 })}
                  >
                    {t('label.exp6m')}
                  </button>
                </div>
              </div>
            </div>

            <div className="field">
              <span className="field-label">{t('label.storage')}</span>
              <div
                className="bottle-label-chips-row"
                role="group"
                aria-label={t('label.storage')}
                style={{ marginTop: 'var(--s2)' }}
              >
                {STORAGE_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className={`chip${storage === opt ? ' is-active' : ''}`}
                    aria-pressed={storage === opt}
                    onClick={() => setStorage(opt)}
                  >
                    {opt === 'RT' ? t('label.storageRt') : opt}
                  </button>
                ))}
              </div>
            </div>

            <div className="row">
              <div className="field">
                <label htmlFor={lotInputId}>{t('label.lot')}</label>
                <input
                  id={lotInputId}
                  type="text"
                  value={lot}
                  placeholder={t('label.lotPlaceholder')}
                  onChange={(e) => setLot(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor={initialsInputId}>{t('label.initials')}</label>
                <input
                  id={initialsInputId}
                  type="text"
                  value={initials}
                  placeholder={t('label.initialsPlaceholder')}
                  onChange={(e) => setInitials(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor={locInputId}>{t('label.location')}</label>
              <input
                id={locInputId}
                type="text"
                value={location}
                placeholder={t('label.locationPlaceholder')}
                onChange={(e) => setLocation(e.target.value)}
              />
            </div>

            <div className="field">
              <span className="field-label">
                {t('uiV3.labelGhsTitle')}
              </span>
              <div
                className="lc-ghs-picker-grid"
                role="group"
                aria-label={t('uiV3.labelGhsAria')}
                style={{ marginTop: 'var(--s2)' }}
              >
                {GHS_CODES.map((code) => {
                  const meta = GHS_REGISTRY[code];
                  const active = selectedGhs.includes(code);
                  return (
                    <button
                      key={code}
                      type="button"
                      className="lc-ghs-picker-btn"
                      aria-pressed={active}
                      onClick={() => toggleGhs(code)}
                      title={`${code} · ${meta.name[locale]} (${meta.signal[locale]})`}
                    >
                      <GhsPictogram
                        code={code}
                        size={30}
                        monochrome={monochrome}
                        locale={locale}
                        decorative
                      />
                      <span style={{ fontFamily: 'var(--font-code)', fontWeight: 600 }}>{code}</span>
                      <span>{meta.name[locale]}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="modal-foot">
          <span className="note">70 × 38 mm{monochrome ? t('uiV3.labelMonoSuffix') : ''}</span>
          {exportFailed && <span role="alert">{t('history.exportFailed')}</span>}
          <div className="bottle-label-actions" style={{ display: 'flex', gap: 'var(--s2)' }}>
            <button type="button" className="control" onClick={() => { void handleDownload(); }}>
              <Icons.download aria-hidden="true" />
              <span>{t('label.downloadSvg')}</span>
            </button>
            <button type="button" className="control" onClick={() => { void handleDownload('png'); }}>PNG</button>
            <button type="button" className="control" onClick={() => { void handleDownload('pdf'); }}>PDF</button>
            <button type="button" className="primary" onClick={handlePrintLabel}>
              <Icons.markdown aria-hidden="true" />
              <span>{t('label.print')}</span>
            </button>
          </div>
        </div>
    </AppDialog>
  );
}
