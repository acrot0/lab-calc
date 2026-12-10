import { useEffect, useRef, useState } from 'react';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { useI18n } from '../preferences-bindings.jsx';
import { createWakeLockController, isWakeLockSupported } from '../wake-lock.mjs';
import { BENCH_LAYER_EVENT } from '../back-nav.mjs';
import { useOverlayFocus } from '../use-overlay-focus.mjs';

const PRESET_SECONDS = [
  { key: 'bench.preset1m', ms: 60_000 },
  { key: 'bench.preset5m', ms: 300_000 },
  { key: 'bench.preset10m', ms: 600_000 },
];

function formatClock(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatStopwatch(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Fullscreen high-contrast Bench Mode overlay for gloved hands at the lab bench.
 */
export default function BenchMode({ open, onClose, title, steps }) {
  const { t } = useI18n();
  const safeSteps = Array.isArray(steps) ? steps : [];

  const [wakeSupported] = useState(() => isWakeLockSupported());
  const [wakeActive, setWakeActive] = useState(false);
  const [checked, setChecked] = useState(() => new Set());
  const [activeIndex, setActiveIndex] = useState(0);

  // Inline timer state: stopwatch or countdown.
  const [timerMode, setTimerMode] = useState('countdown');
  const [durationMs, setDurationMs] = useState(60_000);
  const [timerMs, setTimerMs] = useState(60_000);
  const [running, setRunning] = useState(false);

  const closeBtnRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useOverlayFocus(open, closeBtnRef);
  const stepRefs = useRef([]);
  const lastTickRef = useRef(null);

  // Reset checklist focus when steps change or modal opens.
  useEffect(() => {
    if (!open) {
      setRunning(false);
      return;
    }
    setActiveIndex(0);
  }, [open]);

  // Keep wake lock active while Bench Mode is open.
  useEffect(() => {
    if (!open) {
      setWakeActive(false);
      return undefined;
    }
    const controller = createWakeLockController({ onChange: setWakeActive });
    void controller.acquire();
    return () => {
      void controller.destroy();
    };
  }, [open]);

  // Close on Escape.
  useEffect(() => {
    if (!open) return undefined;
    const layer = { close: () => onCloseRef.current?.() };
    window.dispatchEvent(new CustomEvent(BENCH_LAYER_EVENT, { detail: layer }));
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented
        && closeBtnRef.current?.closest('[role="dialog"]')?.contains(e.target)) onCloseRef.current?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.dispatchEvent(new CustomEvent(BENCH_LAYER_EVENT, { detail: null }));
    };
  }, [open]);

  // Drift-free timer loop.
  useEffect(() => {
    if (!open || !running) {
      lastTickRef.current = null;
      return undefined;
    }
    lastTickRef.current = Date.now();
    const id = setInterval(() => {
      const now = Date.now();
      const delta = Math.max(0, now - (lastTickRef.current ?? now));
      lastTickRef.current = now;
      setTimerMs((prev) => {
        if (timerMode === 'stopwatch') return prev + delta;
        const next = prev - delta;
        if (next <= 0) {
          setRunning(false);
          return 0;
        }
        return next;
      });
    }, 200);
    return () => clearInterval(id);
  }, [open, running, timerMode]);

  if (!open) return null;

  const toggleStep = (idx) => {
    setActiveIndex(idx);
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const focusStep = (idx) => {
    if (safeSteps.length === 0) return;
    const bounded = Math.max(0, Math.min(safeSteps.length - 1, idx));
    setActiveIndex(bounded);
    stepRefs.current[bounded]?.focus();
  };

  const resetChecks = () => {
    setChecked(new Set());
  };

  const startPreset = (ms) => {
    setTimerMode('countdown');
    setDurationMs(ms);
    setTimerMs(ms);
    setRunning(true);
  };

  const switchStopwatch = () => {
    setRunning(false);
    setTimerMode('stopwatch');
    setTimerMs(0);
  };

  const resetTimer = () => {
    setRunning(false);
    setTimerMs(timerMode === 'stopwatch' ? 0 : durationMs);
  };

  const checkedCount = safeSteps.reduce((acc, _s, idx) => acc + (checked.has(idx) ? 1 : 0), 0);
  const timerDone = timerMode === 'countdown' && timerMs === 0 && !running;
  const wakeLabel = !wakeSupported
    ? t('bench.wakeUnsupported')
    : wakeActive
      ? t('bench.wakeOn')
      : t('bench.wakeOff');

  const wakeStyle = !wakeSupported
    ? { background: 'var(--surface-2)', color: 'var(--text-dim)', borderColor: 'var(--border)' }
    : wakeActive
      ? { background: 'var(--ok-soft)', color: 'var(--ok)', borderColor: 'var(--ok)' }
      : { background: 'var(--warn-soft)', color: 'var(--warn-ink)', borderColor: 'var(--warn-line)' };

  return (
    <div
      className="bench-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bench-mode-title"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 140,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--bg)',
        color: 'var(--text)',
        paddingTop: 'calc(var(--s4) + var(--safe-top))',
        paddingRight: 'calc(var(--s4) + var(--safe-right))',
        paddingBottom: 'calc(var(--s4) + var(--safe-bottom))',
        paddingLeft: 'calc(var(--s4) + var(--safe-left))',
        overflowY: 'auto',
      }}
    >
      {/* Top bar */}
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--s3)',
          paddingBottom: 'var(--s4)',
          borderBottom: '1px solid var(--border-strong)',
          maxWidth: '960px',
          width: '100%',
          margin: '0 auto',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)', minWidth: 0, flex: '1 1 280px' }}>
          <h2
            id="bench-mode-title"
            style={{
              margin: 0,
              fontSize: 'clamp(1.25rem, 2.5vw, 1.65rem)',
              fontWeight: 700,
              lineHeight: 1.25,
              letterSpacing: '-0.02em',
              color: 'var(--text)',
            }}
          >
            {title}
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--s2)' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 12px',
                borderRadius: 'var(--r-full)',
                border: '1px solid',
                fontSize: 'var(--t-sm)',
                fontWeight: 600,
                ...wakeStyle,
              }}
            >
              <Icons.electro size={ICON_SIZE.inline} aria-hidden="true" />
              {wakeLabel}
            </span>
            <span
              aria-label={t('bench.progress')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 12px',
                borderRadius: 'var(--r-full)',
                background: 'var(--surface-2)',
                border: '1px solid var(--border-strong)',
                color: 'var(--text)',
                fontSize: 'var(--t-sm)',
                fontWeight: 700,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <Icons.check size={ICON_SIZE.inline} aria-hidden="true" />
              {`${checkedCount} / ${safeSteps.length}`}
            </span>
          </div>
        </div>

        <button
          ref={closeBtnRef}
          type="button"
          className="control"
          onClick={onClose}
          style={{
            minHeight: '52px',
            minWidth: '108px',
            padding: '0 var(--s5)',
            fontSize: 'var(--t-md)',
            fontWeight: 700,
            borderRadius: 'var(--r-md)',
            borderColor: 'var(--border-strong)',
            background: 'var(--surface-2)',
            color: 'var(--text)',
          }}
        >
          <Icons.close size={ICON_SIZE.control} aria-hidden="true" />
          <span>{t('bench.exit')}</span>
        </button>
      </header>

      {/* Main step checklist */}
      <main
        style={{
          flex: '1 1 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--s3)',
          maxWidth: '960px',
          width: '100%',
          margin: 'var(--s5) auto',
        }}
      >
        {safeSteps.map((step, idx) => {
          const isChecked = checked.has(idx);
          const isFocused = activeIndex === idx;
          return (
            <button
              key={idx}
              ref={(el) => { stepRefs.current[idx] = el; }}
              type="button"
              aria-pressed={isChecked}
              onClick={() => toggleStep(idx)}
              onFocus={() => setActiveIndex(idx)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--s4)',
                width: '100%',
                minHeight: '76px',
                padding: 'var(--s4) var(--s5)',
                textAlign: 'left',
                cursor: 'pointer',
                borderRadius: 'var(--r-lg)',
                border: `2px solid ${
                  isChecked
                    ? 'var(--ok)'
                    : isFocused
                      ? 'var(--accent)'
                      : 'var(--border-strong)'
                }`,
                background: isChecked
                  ? 'var(--ok-soft)'
                  : isFocused
                    ? 'var(--surface-2)'
                    : 'var(--surface)',
                color: 'var(--text)',
                transition: 'border-color var(--dur-fast) var(--ease), background var(--dur-fast) var(--ease)',
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  display: 'grid',
                  placeItems: 'center',
                  width: '40px',
                  height: '40px',
                  flexShrink: 0,
                  borderRadius: 'var(--r-full)',
                  fontWeight: 700,
                  fontSize: 'var(--t-md)',
                  fontVariantNumeric: 'tabular-nums',
                  background: isChecked ? 'var(--ok)' : 'var(--surface-3)',
                  color: isChecked ? 'var(--accent-ink)' : 'var(--text)',
                  border: isChecked ? 'none' : '1px solid var(--border-strong)',
                }}
              >
                {isChecked ? <Icons.check size={ICON_SIZE.display} weight="bold" /> : idx + 1}
              </span>

              <span
                style={{
                  flex: '1 1 auto',
                  fontSize: 'clamp(1.1rem, 2.2vw, 1.35rem)',
                  fontWeight: 600,
                  lineHeight: 1.45,
                  textDecoration: isChecked ? 'line-through' : 'none',
                  opacity: isChecked ? 0.78 : 1,
                }}
              >
                {step}
              </span>
            </button>
          );
        })}

        {/* Step navigation & reset */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--s3)',
            marginTop: 'var(--s2)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s2)' }}>
            <button
              type="button"
              className="control"
              disabled={safeSteps.length === 0 || activeIndex <= 0}
              onClick={() => focusStep(activeIndex - 1)}
              style={{
                minHeight: '48px',
                padding: '0 var(--s5)',
                fontSize: 'var(--t-base)',
                fontWeight: 600,
                borderRadius: 'var(--r-md)',
              }}
            >
              {t('bench.prev')}
            </button>
            <button
              type="button"
              className="control"
              disabled={safeSteps.length === 0 || activeIndex >= safeSteps.length - 1}
              onClick={() => focusStep(activeIndex + 1)}
              style={{
                minHeight: '48px',
                padding: '0 var(--s5)',
                fontSize: 'var(--t-base)',
                fontWeight: 600,
                borderRadius: 'var(--r-md)',
              }}
            >
              {t('bench.next')}
            </button>
          </div>

          <button
            type="button"
            className="control"
            disabled={checkedCount === 0}
            onClick={resetChecks}
            style={{
              minHeight: '48px',
              padding: '0 var(--s5)',
              fontSize: 'var(--t-base)',
              fontWeight: 600,
              borderRadius: 'var(--r-md)',
            }}
          >
            <Icons.replay size={ICON_SIZE.control} aria-hidden="true" />
            <span>{t('bench.reset')}</span>
          </button>
        </div>
      </main>

      {/* Inline bench timer */}
      <footer
        style={{
          maxWidth: '960px',
          width: '100%',
          margin: '0 auto',
          padding: 'var(--s4) var(--s5)',
          borderRadius: 'var(--r-lg)',
          border: `1px solid ${timerDone ? 'var(--warn-line)' : 'var(--border-strong)'}`,
          background: timerDone ? 'var(--warn-soft)' : 'var(--surface)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--s3)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)' }}>
          <Icons.timers size={ICON_SIZE.display} aria-hidden="true" />
          <span
            style={{
              fontSize: 'clamp(1.45rem, 3vw, 2rem)',
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              letterSpacing: '-0.02em',
              color: timerDone ? 'var(--warn-ink)' : 'var(--text)',
            }}
          >
            {timerMode === 'stopwatch' ? formatStopwatch(timerMs) : formatClock(timerMs)}
          </span>
          {timerDone && (
            <span
              style={{
                padding: '3px 10px',
                borderRadius: 'var(--r-full)',
                background: 'var(--warn)',
                color: 'var(--accent-ink)',
                fontSize: 'var(--t-xs)',
                fontWeight: 700,
              }}
            >
              {t('bench.timerDone')}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--s2)' }}>
          {PRESET_SECONDS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              className="control"
              onClick={() => startPreset(preset.ms)}
              style={{
                minHeight: '48px',
                padding: '0 var(--s4)',
                fontSize: 'var(--t-base)',
                fontWeight: 600,
                borderRadius: 'var(--r-md)',
                borderColor: timerMode === 'countdown' && durationMs === preset.ms
                  ? 'var(--accent)'
                  : undefined,
              }}
            >
              {t(preset.key)}
            </button>
          ))}
          <button
            type="button"
            className="control"
            onClick={switchStopwatch}
            style={{
              minHeight: '48px',
              padding: '0 var(--s4)',
              fontSize: 'var(--t-base)',
              fontWeight: 600,
              borderRadius: 'var(--r-md)',
              borderColor: timerMode === 'stopwatch' ? 'var(--accent)' : undefined,
            }}
          >
            {t('bench.stopwatch')}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => setRunning((r) => !r)}
            style={{
              minHeight: '48px',
              padding: '0 var(--s5)',
              fontSize: 'var(--t-base)',
              fontWeight: 700,
              borderRadius: 'var(--r-md)',
            }}
          >
            {running ? t('bench.pause') : t('bench.start')}
          </button>
          <button
            type="button"
            className="control"
            onClick={resetTimer}
            style={{
              minHeight: '48px',
              padding: '0 var(--s4)',
              fontSize: 'var(--t-base)',
              fontWeight: 600,
              borderRadius: 'var(--r-md)',
            }}
          >
            {t('bench.timerReset')}
          </button>
        </div>
      </footer>
    </div>
  );
}
