import { lazy, Suspense, useSyncExternalStore } from 'react';

const loadViewport = () => import('./BenchToastViewport.jsx');
const ToastViewport = lazy(loadViewport);
const listeners = new Set();
let requested = false;

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function requestToast(send) {
  if (!requested) {
    requested = true;
    listeners.forEach((listener) => listener());
  }
  void loadViewport().then(({ toast }) => send(toast));
}

export function benchError(message) {
  requestToast((toast) => toast.error(message));
}

export function offerBenchUndo(message, label, undo) {
  requestToast((toast) => {
    const duration = 5000;
    const until = Date.now() + duration;
    const id = toast(message, {
      duration,
      action: { label, onClick: () => { if (Date.now() <= until) void undo(); } },
    });
    globalThis.setTimeout(() => toast.dismiss(id), duration);
  });
}

export function BenchToaster() {
  const enabled = useSyncExternalStore(subscribe, () => requested, () => false);
  return enabled && <Suspense fallback={null}><ToastViewport /></Suspense>;
}
