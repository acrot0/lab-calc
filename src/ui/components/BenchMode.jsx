import { useEffect, useRef, useState } from 'react';
import { VoiceControl, ParallelTimers } from './BenchControls';
import InstrumentSwitches from './InstrumentSwitches';
import { feedback } from '../workspace-dock';
import { createPortal } from 'react-dom';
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
export default function BenchMode({ open, onClose, title, steps, renderGuide, balance }) {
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
  const guideRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useOverlayFocus(open, renderGuide ? guideRef : closeBtnRef);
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
      const target = e.target instanceof Element ? e.target : document.activeElement;
      if (e.key === 'Escape' && !e.defaultPrevented
        && closeBtnRef.current?.closest('[role="dialog"]')?.contains(target)) onCloseRef.current?.();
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

  useEffect(()=>{ if(open && activeIndex>0) feedback('step'); },[open,activeIndex]);
  useEffect(()=>{ if(open && timerMode==='countdown' && timerMs===0) feedback('timer'); },[open,timerMode,timerMs]);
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

  const wakeState = !wakeSupported ? 'unsupported' : wakeActive ? 'on' : 'off';
  const nextGuideStep = () => {
    if (activeIndex >= safeSteps.length) return;
    setChecked((previous) => new Set([...previous, activeIndex]));
    setActiveIndex(activeIndex + 1);
  };

  return createPortal(
    <div className="bench-overlay" role="dialog" aria-modal="true" aria-labelledby="bench-mode-title" onKeyDown={(event) => {
      if (!renderGuide || event.code !== 'Space' || event.repeat || event.defaultPrevented
        || event.target.closest('button, input, select, textarea, a')) return;
      event.preventDefault();
      nextGuideStep();
    }}>
      <header className="bench-header">
        <div className="bench-heading">
          <h2 id="bench-mode-title">{title}</h2>
          <div className="bench-controls">
            <span className="bench-badge" data-wake={wakeState}>
              <Icons.electro size={ICON_SIZE.inline} aria-hidden="true" />
              {wakeLabel}
            </span>
            <span className="bench-badge" aria-label={t('bench.progress')}>
              <Icons.check size={ICON_SIZE.inline} aria-hidden="true" />
              {checkedCount} / {safeSteps.length}
            </span>
          </div>
        </div>
        <InstrumentSwitches />
        <VoiceControl index={activeIndex} steps={safeSteps} startPreset={startPreset} setRunning={setRunning}
          navigate={d=>{if(d===1 && renderGuide)nextGuideStep();else focusStep(activeIndex+d);}} />
        <button ref={closeBtnRef} type="button" className="control" onClick={onClose}>
          <Icons.close size={ICON_SIZE.control} aria-hidden="true" />
          {t('bench.exit')}
        </button>
      </header>

      {balance}
      <section className="bench-checklist">
        {renderGuide ? <>
          <div tabIndex={-1} ref={guideRef} aria-live="polite">{activeIndex < safeSteps.length ? renderGuide(activeIndex) : t('plateStudio.completed')}</div>
          <div className="bench-step-navigation">
            <button type="button" className="control" disabled={activeIndex === 0} onClick={() => setActiveIndex((index) => index - 1)}>{t('bench.prev')}</button>
            <button type="button" className="control primary" disabled={activeIndex >= safeSteps.length} onClick={nextGuideStep}>{t('bench.next')}</button>
          </div>
        </> : <>
        {safeSteps.map((step, idx) => {
          const isChecked = checked.has(idx);
          return (
            <button
              key={idx}
              ref={(element) => { stepRefs.current[idx] = element; }}
              type="button"
              className="bench-step"
              aria-pressed={isChecked}
              data-current={activeIndex === idx || undefined}
              onClick={() => toggleStep(idx)}
              onFocus={() => setActiveIndex(idx)}
            >
              <span className="bench-step-number" aria-hidden="true">
                {isChecked ? <Icons.check size={ICON_SIZE.display} weight="bold" /> : idx + 1}
              </span>
              <span className="bench-step-text">{step}</span>
            </button>
          );
        })}
        <div className="bench-step-navigation">
          <div className="bench-controls">
            <button type="button" className="control" disabled={activeIndex <= 0} onClick={() => focusStep(activeIndex - 1)}>
              {t('bench.prev')}
            </button>
            <button type="button" className="control" disabled={activeIndex >= safeSteps.length - 1} onClick={() => focusStep(activeIndex + 1)}>
              {t('bench.next')}
            </button>
          </div>
          <button type="button" className="control" disabled={checkedCount === 0} onClick={resetChecks}>
            <Icons.replay size={ICON_SIZE.control} aria-hidden="true" />
            {t('bench.reset')}
          </button>
        </div>
        </>}
      </section>

      <ParallelTimers />
      <footer className="bench-timer" data-done={timerDone || undefined}>
        <div className="bench-controls">
          <Icons.timers size={ICON_SIZE.display} aria-hidden="true" />
          <span className="bench-timer-value">
            {timerMode === 'stopwatch' ? formatStopwatch(timerMs) : formatClock(timerMs)}
          </span>
          {timerDone && <span className="bench-badge" role="status">{t('bench.timerDone')}</span>}
        </div>
        <div className="bench-controls">
          {PRESET_SECONDS.map((preset) => (
            <button key={preset.key} type="button" className="control"
              onClick={() => startPreset(preset.ms)} aria-pressed={timerMode === 'countdown' && durationMs === preset.ms}>
              {t(preset.key)}
            </button>
          ))}
          <button type="button" className="control" onClick={switchStopwatch} aria-pressed={timerMode === 'stopwatch'}>
            {t('bench.stopwatch')}
          </button>
          <button type="button" className="primary" onClick={() => setRunning((wasRunning) => !wasRunning)}>
            {running ? t('bench.pause') : t('bench.start')}
          </button>
          <button type="button" className="control" onClick={resetTimer}>
            {t('bench.timerReset')}
          </button>
        </div>
      </footer>
    </div>,
    document.body,
  );
}
