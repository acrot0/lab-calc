import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createAuditLedger, readLegacySnapshotBundle } from '../../runtime/ledger';

const FALLBACK = createAuditLedger({ forceLegacy: true });
const Scope = createContext({ ledger: FALLBACK, legacy: undefined, hasPrimary: false });
const EMPTY = [];
const keep = (rows) => Array.isArray(rows) ? rows : EMPTY;

export function LedgerDataProvider({ ledger, legacy, children }) {
  const value = useMemo(() => {
    const hasPrimary = typeof ledger?.subscribeChanges === 'function' && typeof ledger?.updateDomain === 'function';
    return { ledger: hasPrimary ? ledger : createAuditLedger({ legacyStorage: legacy, forceLegacy: true }), legacy, hasPrimary };
  }, [ledger, legacy]);
  return <Scope.Provider value={value}>{children}</Scope.Provider>;
}

export function useLabPackLedger() {
  return useContext(Scope).ledger;
}

export function useLedgerData(id, normalize = keep) {
  const { ledger, legacy, hasPrimary } = useContext(Scope);
  const initial = useMemo(() => hasPrimary ? EMPTY : readLegacySnapshotBundle(legacy)[id] ?? EMPTY, [id, legacy, hasPrimary]);
  const [snapshot, setSnapshot] = useState(initial);
  const [ready, setReady] = useState(false);
  const sequence = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    await ledger.init();
    const next = await ledger.getSnapshot(id, EMPTY);
    if (request === sequence.current) {
      setSnapshot(next);
      setReady(true);
    }
  }, [ledger, id]);

  useEffect(() => {
    const sync = () => { void refresh().catch(() => {}); };
    const stop = ledger.subscribeChanges(sync);
    globalThis.addEventListener?.('focus', sync);
    sync();
    return () => {
      ++sequence.current;
      stop();
      globalThis.removeEventListener?.('focus', sync);
    };
  }, [ledger, refresh]);

  const write = useCallback(async (update) => {
    try {
      await ledger.updateDomain(id, (current) => update(normalize(current)));
      await refresh();
      return true;
    } catch {
      return false;
    }
  }, [ledger, id, normalize, refresh]);

  return [useMemo(() => normalize(snapshot), [normalize, snapshot]), write, ready];
}
