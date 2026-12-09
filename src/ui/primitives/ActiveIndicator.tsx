import { useLayoutEffect, useRef } from 'react';

export function ActiveIndicator({ revision, selector }: { revision: string; selector: string }) {
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const indicator = marker.current;
    const container = indicator?.parentElement;
    if (!indicator || !container) return undefined;
    const item = container.querySelector<HTMLElement>(selector);
    const position = () => {
      if (!item) {
        indicator.removeAttribute('data-ready');
        return;
      }
      const frame = container.getBoundingClientRect();
      const active = item.getBoundingClientRect();
      indicator.style.setProperty('--indicator-x', `${active.left - frame.left + container.scrollLeft - container.clientLeft}px`);
      indicator.style.setProperty('--indicator-y', `${active.top - frame.top + container.scrollTop - container.clientTop}px`);
      indicator.style.setProperty('--indicator-width', `${active.width}px`);
      indicator.style.setProperty('--indicator-height', `${active.height}px`);
      indicator.toggleAttribute('data-ready', active.width > 0 && active.height > 0);
    };
    position();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(position) : null;
    observer?.observe(container);
    if (item) observer?.observe(item);
    return () => observer?.disconnect();
  }, [revision, selector]);
  return <span ref={marker} className="lc-active-indicator" aria-hidden="true" />;
}
