import { useEffect, useState } from 'react';

export function useExitPresence(open, duration = 160) {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return undefined;
    }
    if (!mounted) return undefined;
    if (!globalThis.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
        || ['reduced', 'off'].includes(document.documentElement.dataset.motion)) {
      setMounted(false);
      return undefined;
    }
    const timeout = setTimeout(() => setMounted(false), duration);
    return () => clearTimeout(timeout);
  }, [open, mounted, duration]);
  return open || mounted;
}
