import { useLayoutEffect } from 'react';

export function useOverlayFocus(open, initialRef, triggerRef, selector) {
  useLayoutEffect(() => {
    if (!open) return undefined;
    const trigger = document.activeElement === document.body
      ? triggerRef?.current
      : document.activeElement;
    const initial = selector ? initialRef.current?.querySelector(selector) : initialRef.current;
    initial?.focus({ preventScroll: true });
    return () => {
      // A replacement overlay can claim focus during the same React commit.
      queueMicrotask(() => {
        if (trigger?.isConnected && (document.activeElement === document.body || document.activeElement === initial)) {
          trigger.focus({ preventScroll: true });
        }
      });
    };
  }, [open, initialRef, triggerRef, selector]);
}
