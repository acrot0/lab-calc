import { useCallback, useEffect, useRef, useState } from 'react';
import { createBackgroundCalculation } from '../runtime/browser-calculations.mjs';
import { isAbortError } from '../runtime/calc-protocol';

export function useBackgroundJob(channel, calculate) {
  const job = useRef(null);
  const active = useRef(null);
  const [waiting, setWaiting] = useState(false);
  const cancel = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setWaiting(false);
  }, []);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
    job.current?.dispose();
    job.current = null;
  }, [channel, calculate]);

  const run = useCallback(async (payload) => {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setWaiting(false);
    job.current ??= createBackgroundCalculation(channel, calculate, 10000);
    const timer = setTimeout(() => {
      if (active.current === request) setWaiting(true);
    }, 120);
    try {
      const value = await job.current.run(payload, request.signal);
      request.signal.throwIfAborted();
      return value;
    } finally {
      clearTimeout(timer);
      if (active.current === request) {
        active.current = null;
        setWaiting(false);
      }
    }
  }, [channel, calculate]);

  return { run, cancel, waiting };
}

export function useLiveCalculation(channel, calculate, payload) {
  const { run, cancel, waiting } = useBackgroundJob(channel, calculate);
  const [settled, setSettled] = useState(null);
  useEffect(() => {
    if (!payload) { setSettled(null); return undefined; }
    let disposed = false;
    void run(payload).then((value) => {
      if (!disposed) setSettled({ payload, value });
    }, (error) => {
      if (!disposed && !isAbortError(error)) setSettled({ payload, error });
    });
    return () => { disposed = true; cancel(); };
  }, [run, cancel, payload]);

  const current = Boolean(payload && settled?.payload === payload);
  return { value: payload ? settled?.value : undefined, error: current ? settled.error : undefined, current, waiting };
}
