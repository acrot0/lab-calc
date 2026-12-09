import React, { useState, useEffect, useRef, useId } from 'react';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { looksLikeExpression } from '../../core/expression';
import { readNumberField, safeEvaluate } from '../field-input.mjs';
import { fmt } from '../format.mjs';
import { useI18n } from '../LocaleContext.jsx';
import { claimField, registerField, publishResults } from '../field-bridge.mjs';
import { RevealValue } from '../primitives/ResultCard';
import { saveFile } from '../../runtime/save-file';

const PLAIN_NUM_RE = /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?$/;

function toFiniteNumber(rawVal, fallbackVal) {
  if (typeof rawVal === 'number' && Number.isFinite(rawVal)) return rawVal;
  if (typeof fallbackVal === 'number' && Number.isFinite(fallbackVal)) return fallbackVal;
  if (typeof fallbackVal === 'string') {
    const cleaned = fallbackVal.trim().replace(/−/g, '-');
    if (PLAIN_NUM_RE.test(cleaned)) {
      const n = Number(cleaned);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function useFillTarget(label) {
  const inputRef = useRef(null);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return undefined;
    const unregister = registerField(el, label);
    let release = null;
    const onFocus = () => {
      release?.();
      release = claimField(el, label);
    };
    el.addEventListener('focus', onFocus);
    return () => {
      el.removeEventListener('focus', onFocus);
      release?.();
      unregister();
    };
  }, [label]);
  return inputRef;
}

export function NumField({ label, value, onChange, hint, error, step = 'any', min, disabled = false, id: idProp }) {
  const id = idProp ?? `f-${typeof label === 'string' ? label : ''}`;
  const { t } = useI18n();
  const [draft, setDraft] = useState(null);
  const inputRef = useFillTarget(label);
  const shown = draft ?? value;
  const preview = draft !== null && looksLikeExpression(draft) ? safeEvaluate(draft) : null;

  function handle(e) {
    const next = e.target.value;
    setDraft(next);
    if (next.trim() === '') {
      onChange('');
      return;
    }
    const parsed = readNumberField(next);
    if (parsed !== null) onChange(String(parsed));
  }

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="decimal"
        step={step}
        min={min}
        disabled={disabled}
        value={shown ?? ''}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={hint || error || preview !== null ? `${id}-hint` : undefined}
        onChange={handle}
        onBlur={() => setDraft(null)}
      />
      {preview !== null && (
        <div className="hint" id={`${id}-hint`}>
          =
          <span className="expr-value" key={fmt(preview, 6)}>{fmt(preview, 6)}</span>
        </div>
      )}
      {(error || hint) && !preview && (
        <div className={`hint${error ? ' err' : ''}`} id={`${id}-hint`}>{error || hint}</div>
      )}
      {preview !== null && (
        <span className="sr-only" aria-live="polite">{t('common.expressionValue')} {fmt(preview, 6)}</span>
      )}
    </div>
  );
}

export function TextField({ label, value, onChange, hint, error, placeholder, rows, id: idProp }) {
  const id = idProp ?? `f-${label}`;
  const inputRef = useFillTarget(label);

  const shared = {
    ref: inputRef,
    id,
    value,
    'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': hint || error ? `${id}-hint` : undefined,
    onChange: (e) => onChange(e.target.value),
  };

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {rows
        ? <textarea {...shared} className="points-input" rows={rows} spellCheck={false} />
        : <input {...shared} type="text" placeholder={placeholder} />}
      {(error || hint) && (
        <div className={`hint${error ? ' err' : ''}`} id={`${id}-hint`}>{error || hint}</div>
      )}
    </div>
  );
}

export function Worked({ steps, label }) {
  const [open, setOpen] = useState(false);
  if (!steps || steps.length === 0) return null;
  return (
    <div className="worked">
      <button
        type="button"
        className="link-btn worked-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? '▾' : '▸'} {label}
      </button>
      {open && (
        <dl className="worked-steps">
          {steps.map((step, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <div className="worked-step" key={i}>
              <dt>{step.term}</dt>
              <dd>
                {step.value !== undefined && <strong>{step.value}</strong>}
                {step.detail && <span className="worked-detail">{step.detail}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export function Result({ value, raw, unit, note, rows, worked, workedLabel, unc, title }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef(null);
  const sourceId = useId();
  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  const headline = unc?.value ?? value;
  const stamp = value === null || value === undefined
    ? ''
    : `${headline}|${rows?.map((r) => (Array.isArray(r) ? `${r[0]}${r[1]}` : `${r?.label ?? ''}${r?.value ?? ''}`)).join(',') ?? ''}`;

  // Publish structured numeric values directly via field-bridge (zero DOM regex scraping).
  useEffect(() => {
    if (value === null || value === undefined) return undefined;
    const published = [];
    const primaryNum = toFiniteNumber(raw ?? unc?.raw, headline);
    if (primaryNum !== null) {
      const mainLabel = typeof title === 'string' && title.trim() !== ''
        ? title.trim()
        : t('convert.calcResult');
      published.push({
        label: mainLabel,
        value: primaryNum,
        unit: typeof unit === 'string' ? unit.trim() : '',
      });
    }

    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (published.length >= 6) break;
        if (Array.isArray(row)) {
          const [rowLabel, rowVal, rowRaw, rowUnit] = row;
          const num = toFiniteNumber(rowRaw, rowVal);
          if (num !== null) {
            published.push({
              label: String(rowLabel ?? '').trim(),
              value: num,
              unit: typeof rowUnit === 'string' ? rowUnit.trim() : '',
            });
          }
        } else if (row && typeof row === 'object') {
          const num = toFiniteNumber(row.raw, row.value);
          if (num !== null) {
            published.push({
              label: String(row.label ?? '').trim(),
              value: num,
              unit: typeof row.unit === 'string' ? row.unit.trim() : '',
            });
          }
        }
      }
    }

    if (published.length === 0) return undefined;
    return publishResults(sourceId, published.slice(0, 6));
  }, [stamp, value, raw, headline, unit, title, rows, unc?.raw, sourceId, t]);

  if (value === null || value === undefined) return null;

  async function handleCopy() {
    const text = unit ? `${headline} ${unit}` : String(headline);
    try {
      await navigator?.clipboard?.writeText?.(text);
    } catch {
      // Clipboard unavailable in restricted contexts.
    }
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="result" role="status" aria-live="polite">
      <div className="result-body" key={stamp}>
        <div className="result-main">
          <RevealValue text={String(headline)} />
          {unit && <span className="unit">{unit}</span>}
          <button
            type="button"
            className={`copy-result-btn${copied ? ' is-copied' : ''}`}
            onClick={handleCopy}
            aria-label={copied ? t('common.copied') : t('common.copyResult')}
            title={copied ? t('common.copied') : t('common.copyResult')}
          >
            {copied
              ? <Icons.check size={ICON_SIZE.inline} aria-hidden="true" />
              : <Icons.copy size={ICON_SIZE.inline} aria-hidden="true" />}
          </button>
        </div>
        {unc && (unc.uncText || unc.detail) && (
          <div className="result-unc" title={unc.detail ?? undefined}>
            {unc.uncValue && <span className="result-unc-value">{unc.uncValue}</span>}
            {unc.detail && <span className="result-unc-detail">{unc.detail}</span>}
          </div>
        )}
        {note && <div className="result-note">{note}</div>}
        {rows && rows.length > 0 && (
          <div className="result-grid">
            {rows.map((row) => {
              const k = Array.isArray(row) ? row[0] : row.label;
              const v = Array.isArray(row) ? row[1] : row.value;
              return (
                <div key={k}><span>{k}</span><strong>{v}</strong></div>
              );
            })}
          </div>
        )}
        <ShareButton
          value={headline}
          unit={unit}
          note={unc?.uncText || note || ''}
          rows={rows}
          label={title ?? note ?? ''}
        />
      </div>
      {worked && <Worked steps={worked} label={workedLabel} />}
    </div>
  );
}

function ShareButton({ value, unit, rows, note, label }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  async function share() {
    setBusy(true);
    try {
      const { shareCardSvg, renderShareCard, shareCardFilename } = await import('../share-card.mjs');
      const scheme = globalThis.document?.documentElement?.dataset?.themeScheme;
      const theme = scheme === 'light' ? 'light' : 'dark';
      const markup = shareCardSvg({
        title: label ?? '',
        value: String(value),
        unit: unit ?? '',
        rows: rows ?? [],
        note,
        software: 'Lab Calc',
        version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '',
        theme,
      });
      const blob = await renderShareCard(markup, {
        background: theme === 'light' ? '#fbfaf7' : '#12161f',
      });
      await saveFile(blob, shareCardFilename({ title: label ?? '' }), 'image/png');
    } catch {
      // Keep result visible if PNG rendering fails.
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className="link-btn share-btn" onClick={share} disabled={busy}>
      <Icons.download size={ICON_SIZE.inline} aria-hidden="true" />
      {t('common.shareCard')}
    </button>
  );
}

export function Warn({ children }) {
  return (
    <div className="msg warn">
      <Icons.warning size={ICON_SIZE.control} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

export function Err({ children }) {
  return (
    <div className="msg err" role="alert">
      <Icons.warning size={ICON_SIZE.control} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}
