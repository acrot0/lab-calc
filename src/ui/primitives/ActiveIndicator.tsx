import { useLayoutEffect, useRef } from 'react';

export function ActiveIndicator({ revision, selector }: { revision: string; selector: string }) {
  const marker = useRef<HTMLSpanElement>(null);
  const animation = useRef<Animation | null>(null);
  useLayoutEffect(() => () => animation.current?.cancel(), []);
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
      const x = active.left - frame.left + container.scrollLeft - container.clientLeft;
      const y = active.top - frame.top + container.scrollTop - container.clientTop;
      const geometry = { '--indicator-x': x, '--indicator-y': y, '--indicator-width': active.width, '--indicator-height': active.height };
      if (indicator.hasAttribute('data-ready') && Object.entries(geometry).every(([property, value]) => indicator.style.getPropertyValue(property) === `${value}px`)) return;

      const previous = indicator.hasAttribute('data-ready') ? indicator.getBoundingClientRect() : null;
      animation.current?.cancel();
      for (const [property, value] of Object.entries(geometry)) indicator.style.setProperty(property, `${value}px`);
      const visible = active.width > 0 && active.height > 0;
      indicator.toggleAttribute('data-ready', visible);
      if (!previous || !visible || !indicator.animate || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
        || ['reduced', 'off'].includes(document.documentElement.dataset.motion ?? '')) return;

      const offsetX = x + previous.left - active.left;
      const offsetY = y + previous.top - active.top;
      const style = getComputedStyle(indicator);
      const slideTime = style.getPropertyValue('--dur-slide').trim();
      const duration = Number.parseFloat(slideTime) * (slideTime.endsWith('ms') ? 1 : 1000);
      if (!(duration > 0)) return;
      animation.current = indicator.animate([
        { transform: `translate(${offsetX}px, ${offsetY}px) scale(${previous.width / active.width}, ${previous.height / active.height})` },
        { transform: `translate(${x}px, ${y}px) scale(1)` },
      ], { duration, easing: style.getPropertyValue('--ease-slide').trim() });
    };
    position();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(position) : null;
    observer?.observe(container);
    if (item) observer?.observe(item);
    return () => observer?.disconnect();
  }, [revision, selector]);
  return <span ref={marker} className="lc-active-indicator" aria-hidden="true" />;
}
