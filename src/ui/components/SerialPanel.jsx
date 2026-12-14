import { useEffect, useRef, useState } from 'react';
import { applyInstrumentReading, playInstrumentDemo, readSerialInstrument, supportsSerial } from '../../runtime/serial-bridge';
import { useI18n } from '../preferences-bindings.jsx';

export default function SerialPanel({ kind, fieldId }) {
  const { t } = useI18n();
  const [baud, setBaud] = useState(9600);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const session = useRef(null);
  useEffect(() => () => {
    const controller = session.current;
    session.current = null;
    controller?.abort();
    if(controller) window.dispatchEvent(new CustomEvent('lab:serial',{detail:false}));
  }, []);

  const focusField = () => document.getElementById(fieldId)?.focus({ preventScroll: true });
  const accept = (frame, simulated) => {
    const scale = {kg:1000,g:1,mg:.001,ug:.000001}[frame.unit];
    if (frame.kind==='balance' && frame.value!=null && scale) {
      window.dispatchEvent(new CustomEvent('lab:balance',{detail:{
        fieldId, simulated, mass:frame.value*scale, stable:frame.stability==='stable',
      }}));
    }
    if (applyInstrumentReading(frame, fieldId, simulated)) {
      setStatus(t(simulated ? 'instrument.simulatedCaptured' : 'instrument.captured'));
    }
  };

  async function connect() {
    if (session.current) return;
    const controller = new AbortController();
    session.current = controller;
    setBusy(true);
    setStatus(t('instrument.connecting'));
    try {
      await readSerialInstrument({
        baudRate: baud, signal: controller.signal,
        onOpen: () => { window.dispatchEvent(new CustomEvent('lab:serial',{detail:true})); setStatus(t('instrument.listening')); focusField(); },
        onFrame: (frame) => accept(frame, false),
      });
      if (!controller.signal.aborted) setStatus(t('instrument.disconnected'));
    } catch {
      if (!controller.signal.aborted) setStatus(t('instrument.serialError'));
    } finally {
      if (session.current === controller) {
        if (controller.signal.aborted) setStatus(t('instrument.disconnected'));
        session.current = null;
        setBusy(false);
        window.dispatchEvent(new CustomEvent('lab:serial',{detail:false}));
      }
    }
  }

  return <div className="lc-instrument-panel">
    {supportsSerial() ? <>
      <select aria-label={t('instrument.baud')} className="control" value={baud} disabled={busy} onChange={(e) => setBaud(Number(e.target.value))}>
        {[9600, 19200, 115200].map((speed) => <option value={speed} key={speed}>{speed}</option>)}
      </select>
      <button type="button" className="lc-btn lc-btn--sm" onClick={busy ? () => session.current?.abort() : () => void connect()}>
        {t(busy ? 'instrument.disconnect' : 'instrument.connect')}
      </button>
    </> : <span>{t('instrument.serialUnavailable')}</span>}
    <button type="button" className="lc-btn lc-btn--sm lc-btn--ghost" disabled={busy} onClick={() => {
      focusField();
      playInstrumentDemo(kind, (frame) => accept(frame, true));
    }}>{t('instrument.demo')}</button>
    {status && <p role="status">{status}</p>}
  </div>;
}
