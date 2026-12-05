import { describe, it, expect, vi } from 'vitest';
import { isWakeLockSupported, createWakeLockController } from '../src/ui/wake-lock.mjs';

function makeEmitter() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type, event = {}) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function makeSentinel() {
  const emitter = makeEmitter();
  const sentinel = {
    released: false,
    addEventListener: emitter.addEventListener.bind(emitter),
    removeEventListener: emitter.removeEventListener.bind(emitter),
    release: vi.fn(async () => {
      sentinel.released = true;
      emitter.emit('release', { currentTarget: sentinel });
    }),
    simulateBrowserRelease() {
      sentinel.released = true;
      emitter.emit('release', { currentTarget: sentinel });
    },
  };
  return sentinel;
}

describe('isWakeLockSupported', () => {
  it('should return false when wakeLock API is missing', () => {
    expect(isWakeLockSupported(null)).toBe(false);
    expect(isWakeLockSupported(undefined)).toBe(false);
    expect(isWakeLockSupported({})).toBe(false);
    expect(isWakeLockSupported({ wakeLock: {} })).toBe(false);
  });

  it('should return true when navigator.wakeLock.request exists', () => {
    expect(isWakeLockSupported({ wakeLock: { request: vi.fn() } })).toBe(true);
  });
});

describe('createWakeLockController', () => {
  it('should gracefully no-op when unsupported', async () => {
    const onChange = vi.fn();
    const ctrl = createWakeLockController({ nav: {}, doc: null, onChange });
    expect(await ctrl.acquire()).toBe(false);
    expect(ctrl.isActive()).toBe(false);
    await ctrl.release();
    await ctrl.destroy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('should acquire and release screen wake lock and notify onChange', async () => {
    const sentinel = makeSentinel();
    const request = vi.fn(async () => sentinel);
    const doc = { ...makeEmitter(), visibilityState: 'visible' };
    const onChange = vi.fn();

    const ctrl = createWakeLockController({
      nav: { wakeLock: { request } },
      doc,
      onChange,
    });

    expect(await ctrl.acquire()).toBe(true);
    expect(request).toHaveBeenCalledWith('screen');
    expect(ctrl.isActive()).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(true);

    await ctrl.release();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
    expect(ctrl.isActive()).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('should re-acquire on visibilitychange when visible and wanted', async () => {
    const s1 = makeSentinel();
    const s2 = makeSentinel();
    const request = vi.fn()
      .mockResolvedValueOnce(s1)
      .mockResolvedValueOnce(s2);
    const doc = { ...makeEmitter(), visibilityState: 'visible' };
    const onChange = vi.fn();

    const ctrl = createWakeLockController({
      nav: { wakeLock: { request } },
      doc,
      onChange,
    });

    await ctrl.acquire();
    expect(ctrl.isActive()).toBe(true);

    // Browser drops wake lock when tab goes hidden.
    doc.visibilityState = 'hidden';
    s1.simulateBrowserRelease();
    expect(ctrl.isActive()).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(false);

    // Hidden visibilitychange must not re-acquire.
    doc.emit('visibilitychange');
    expect(request).toHaveBeenCalledTimes(1);

    // Visible visibilitychange re-acquires automatically.
    doc.visibilityState = 'visible';
    doc.emit('visibilitychange');
    await Promise.resolve();
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);
    expect(ctrl.isActive()).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(true);

    // After explicit release, visibilitychange must not re-acquire.
    await ctrl.release();
    doc.emit('visibilitychange');
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('should handle rejected requests without throwing', async () => {
    const request = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    const doc = { ...makeEmitter(), visibilityState: 'visible' };
    const onChange = vi.fn();

    const ctrl = createWakeLockController({
      nav: { wakeLock: { request } },
      doc,
      onChange,
    });

    expect(await ctrl.acquire()).toBe(false);
    expect(ctrl.isActive()).toBe(false);
  });

  it('should release sentinel immediately if release/destroy ran mid-acquire', async () => {
    let resolveReq;
    const sentinel = makeSentinel();
    const request = vi.fn(() => new Promise((res) => { resolveReq = res; }));
    const doc = { ...makeEmitter(), visibilityState: 'visible' };

    const ctrl = createWakeLockController({
      nav: { wakeLock: { request } },
      doc,
    });

    const p = ctrl.acquire();
    await ctrl.destroy();
    resolveReq(sentinel);
    expect(await p).toBe(false);
    expect(sentinel.release).toHaveBeenCalledTimes(1);
    expect(ctrl.isActive()).toBe(false);
    expect(doc.listenerCount('visibilitychange')).toBe(0);
  });
});
