/**
 * Screen Wake Lock controller for bench-side procedure execution.
 *
 * Keeps the screen awake while a bench workflow is open, automatically
 * re-acquires the lock if the browser releases it when the tab is hidden and
 * later returns to `visible`, and degrades to a safe no-op when the Screen
 * Wake Lock API is unsupported or permission is denied.
 */

/** Whether the runtime exposes `navigator.wakeLock.request`. */
export function isWakeLockSupported(nav = globalThis.navigator) {
  return Boolean(nav?.wakeLock?.request);
}

/**
 * Create a lifecycle-managed screen wake lock controller.
 *
 * @param {object} [options]
 * @param {Navigator} [options.nav]
 * @param {Document} [options.doc]
 * @param {(active: boolean) => void} [options.onChange]
 */
export function createWakeLockController({
  nav = globalThis.navigator,
  doc = globalThis.document,
  onChange,
} = {}) {
  let sentinel = null;
  let wanted = false;
  let destroyed = false;
  let pending = null;
  let lastNotified = false;

  const isActive = () => Boolean(sentinel && !sentinel.released);

  const notify = () => {
    const active = isActive();
    if (active !== lastNotified) {
      lastNotified = active;
      onChange?.(active);
    }
  };

  const onSentinelRelease = (event) => {
    const target = event?.currentTarget ?? event?.target;
    if (target && target !== sentinel) return;
    if (sentinel) {
      sentinel.removeEventListener?.('release', onSentinelRelease);
      sentinel = null;
    }
    notify();
  };

  async function releaseSentinel(target) {
    if (!target) return;
    target.removeEventListener?.('release', onSentinelRelease);
    try {
      await target.release?.();
    } catch {
      // Ignore browser release errors (e.g. already released).
    }
  }

  async function acquire() {
    if (destroyed) return false;
    wanted = true;
    if (!isWakeLockSupported(nav)) return false;
    if (isActive()) return true;
    if (pending) return pending;

    pending = (async () => {
      try {
        const next = await nav.wakeLock.request('screen');
        if (!next) return false;
        if (destroyed || !wanted) {
          await releaseSentinel(next);
          return false;
        }
        sentinel = next;
        sentinel.addEventListener?.('release', onSentinelRelease);
        notify();
        return isActive();
      } catch {
        sentinel = null;
        notify();
        return false;
      } finally {
        pending = null;
      }
    })();

    return pending;
  }

  async function release() {
    wanted = false;
    const current = sentinel;
    sentinel = null;
    notify();
    await releaseSentinel(current);
  }

  const onVisibilityChange = () => {
    if (destroyed || !wanted) return;
    if (doc?.visibilityState === 'visible' && !isActive()) {
      void acquire();
    }
  };

  doc?.addEventListener?.('visibilitychange', onVisibilityChange);

  function destroy() {
    destroyed = true;
    doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
    return release();
  }

  return { acquire, release, isActive, destroy };
}
