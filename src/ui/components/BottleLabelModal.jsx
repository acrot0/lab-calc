import React, { useEffect, useId, useRef, useState } from 'react';
import { Icons } from '../icons.jsx';
import { useI18n } from '../LocaleContext.jsx';
import { saveFile } from '../save-file.mjs';

const STORAGE_OPTIONS = ['RT', '4 °C', '-20 °C'];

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
  const { t } = useI18n();
  const titleId = useId();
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

  useEffect(() => {
    if (!open) return;
    setName(initial?.title ?? '');
    setConcentration(initial?.concentration ?? '');
    setNotes(initial?.summary ?? '');
    setPrepDate(todayIso());
    setExpDate('');
    setExpPreset('');
    setStorage(initial?.storage || 'RT');
    setLot(initial?.lot ?? '');
    setLocation(initial?.location ?? '');
  }, [open, initial]);

  useEffect(() => {
    if (!open) return undefined;
    const focusTimer = typeof window !== 'undefined'
      ? window.setTimeout(() => nameRef.current?.focus(), 0)
      : null;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const storageLabel = storage === 'RT' ? t('label.storageRt') : storage;
  const displayName = truncateText(name || t('label.namePlaceholder'), 34);
  const nameFontSize = displayName.length > 26 ? 11.5 : displayName.length > 18 ? 12.5 : 14;
  const displayConc = truncateText(concentration, 40);
  const noteLines = wrapLabelLines(notes, 44, 2);
  const displayLot = truncateText(lot || '—', 18);
  const displayInitials = truncateText(initials || '—', 14);
  const displayLocation = truncateText(location, 36);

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

  async function handleDownloadSvg() {
    const markup = serializeSvg();
    if (!markup) return;
    const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
    const safeName = (name || 'solution')
      .trim()
      .toLowerCase()
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'solution';
    await saveFile(blob, `${safeName}-label.svg`, 'image/svg+xml;charset=utf-8');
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
    <div className="scrim" role="presentation" onClick={onClose}>
      <div
        className="modal bottle-label-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <Icons.meta aria-hidden="true" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 id={titleId}>{t('label.modalTitle')}</h2>
            <p>{t('label.modalSubtitle')}</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t('label.close')}
          >
            <Icons.close aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body">
          <div className="bottle-label-preview">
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
                stroke="#9ca3af"
                strokeWidth="1"
                strokeDasharray="4 3"
              />
              <path
                d="M 6.5 1.5 H 273.5 A 5 5 0 0 1 278.5 6.5 V 24 H 1.5 V 6.5 A 5 5 0 0 1 6.5 1.5 Z"
                fill="#0f766e"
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
              <rect x="210" y="5" width="60" height="14" rx="7" fill="#ffffff" />
              <text
                x="240"
                y="14.5"
                textAnchor="middle"
                fill="#0f766e"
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
                  fill="#0f766e"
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
                  fill="#374151"
                  style={{
                    fontFamily: svgFont,
                    fontSize: '8.5px',
                    fontWeight: 400,
                  }}
                >
                  {line}
                </text>
              ))}

              <line x1="10" y1="95" x2="270" y2="95" stroke="#d1d5db" strokeWidth="0.75" />

              <text
                x="10"
                y="109"
                style={{ fontFamily: svgFont, fontSize: '8.5px', fontVariantNumeric: 'tabular-nums' }}
              >
                <tspan fill="#6b7280" fontWeight="600">{`${t('label.svgPrep')} `}</tspan>
                <tspan fill="#111827" fontWeight="600">{prepDate || '—'}</tspan>
              </text>
              <text
                x="145"
                y="109"
                style={{ fontFamily: svgFont, fontSize: '8.5px', fontVariantNumeric: 'tabular-nums' }}
              >
                <tspan fill="#6b7280" fontWeight="600">{`${t('label.svgExp')} `}</tspan>
                <tspan fill="#111827" fontWeight="600">{expDate || '—'}</tspan>
              </text>

              <text
                x="10"
                y="125"
                style={{ fontFamily: svgFont, fontSize: '8.5px', fontVariantNumeric: 'tabular-nums' }}
              >
                <tspan fill="#6b7280" fontWeight="600">{`${t('label.svgLot')} `}</tspan>
                <tspan fill="#111827" fontWeight="500">{displayLot}</tspan>
              </text>
              <text
                x="145"
                y="125"
                style={{ fontFamily: svgFont, fontSize: '8.5px' }}
              >
                <tspan fill="#6b7280" fontWeight="600">{`${t('label.svgBy')} `}</tspan>
                <tspan fill="#111827" fontWeight="500">{displayInitials}</tspan>
              </text>

              {displayLocation && (
                <text
                  x="10"
                  y="141"
                  style={{ fontFamily: svgFont, fontSize: '8px' }}
                >
                  <tspan fill="#6b7280" fontWeight="600">{`${t('label.svgLoc')} `}</tspan>
                  <tspan fill="#374151" fontWeight="500">{displayLocation}</tspan>
                </text>
              )}
            </svg>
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
          </div>
        </div>

        <div className="modal-foot">
          <span className="note">70 × 38 mm</span>
          <div className="bottle-label-actions" style={{ display: 'flex', gap: 'var(--s2)' }}>
            <button type="button" className="control" onClick={handleDownloadSvg}>
              <Icons.download aria-hidden="true" />
              <span>{t('label.downloadSvg')}</span>
            </button>
            <button type="button" className="primary" onClick={handlePrintLabel}>
              <Icons.markdown aria-hidden="true" />
              <span>{t('label.print')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
