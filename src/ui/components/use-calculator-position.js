import { useCallback, useEffect, useRef, useState } from 'react';
import { clampPosition, defaultPosition, dragTo, isDragHandle } from '../float-window.mjs';

/** Where the window was last left, so it reopens where the user put it. */
const POSITION_KEY = 'lab-calc.calcPos.v1';
function loadPosition(store) {
  try {
    const raw = store?.getItem(POSITION_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    return Number.isFinite(p?.x) && Number.isFinite(p?.y) ? p : null;
  } catch {
    return null;
  }
}

function savePosition(store, pos) {
  try {
    store?.setItem(POSITION_KEY, JSON.stringify(pos));
    return true;
  } catch {
    return false;
  }
}

export function useCalculatorPosition(open, store) {
  const [pos, setPos] = useState(() => loadPosition(store) ?? { x: 0, y: 0 });
  const [placed, setPlaced] = useState(false);
  /*
   * How far the software keyboard reaches up the viewport.
   *
   * The sheet is anchored to `bottom: 0`, and no viewport unit accounts for the
   * on-screen keyboard — it overlays the page rather than resizing it. Left at
   * zero on a phone, the keyboard covers the bottom rows of the keypad, which
   * is the one thing the sheet exists to show. Published as a custom property
   * so the sheet's own rule consumes it and the breakpoint stays in the
   * stylesheet.
   */
  const winRef = useRef(null);
  const headRef = useRef(null);
  const drag = useRef(null);

  const viewport = () => ({
    width: globalThis.innerWidth ?? 1440,
    height: globalThis.innerHeight ?? 900,
  });

  // Place the window the first time it opens, once its size is known. Before
  // that the element has no measured height, so a default computed from it
  // would be wrong.
  useEffect(() => {
    if (!open || placed) return;
    const el = winRef.current;
    if (!el) return;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const stored = loadPosition(store);
    const next = clampPosition(
      stored ?? defaultPosition(size, viewport()),
      size, viewport(),
    );
    setPos(next);
    setPlaced(true);
  }, [open, placed, store]);

  // Keep the window reachable when the viewport shrinks — a rotate, or a
  // window resize. Without this a window parked at the bottom right ends up
  // off screen and cannot be recovered without clearing storage.
  useEffect(() => {
    if (!open) return undefined;
    const onResize = () => {
      const el = winRef.current;
      if (!el) return;
      setPos((p) => clampPosition(
        p, { width: el.offsetWidth, height: el.offsetHeight }, viewport(),
      ));
    };
    globalThis.addEventListener?.('resize', onResize);
    return () => globalThis.removeEventListener?.('resize', onResize);
  }, [open]);

  useEffect(() => { if (placed) savePosition(store, pos); }, [store, pos, placed]);

  /*
   * Dragging, via pointer events rather than mouse events.
   *
   * Pointer events cover mouse, touch and pen in one path, and
   * `setPointerCapture` keeps the drag alive when the cursor outruns the title
   * bar — with mouse events the window stops following the moment the pointer
   * leaves the handle, which happens on any fast drag.
   *
   * ## Why the move and up handlers are on the window, not the title bar
   *
   * `setPointerCapture` on the window retargets every subsequent pointer event
   * for that pointer to the window — so a `pointerup` delivered over the title
   * bar never reaches the title bar. With the handlers bound there, the up was
   * never seen, `drag.current` was never cleared, and the window kept following
   * the cursor on plain hover afterwards. That is the "it sticks to the mouse
   * as soon as you touch the top" report.
   *
   * Bound on the window, the handlers sit exactly where the captured events are
   * delivered, so the release is always seen.
   *
   * The `buttons` check is the second half of the same fix. A `pointermove`
   * with no button held is a hover, not a drag, and must be ignored even if
   * some path left the drag state set. Belt and braces, because the failure it
   * prevents — a window that follows the pointer with nothing pressed — looks
   * like the app is possessed.
   */
  const onPointerDown = useCallback((e) => {
    if (!isDragHandle(e.target, headRef.current)) return;
    // Primary button only: a right-click on the title bar must not start a drag
    // and swallow the context menu.
    if (e.button !== 0) return;
    const el = winRef.current;
    if (!el) return;
    e.preventDefault();
    /*
     * Capture is best-effort, and the drag must not depend on it.
     *
     * `setPointerCapture` throws `NotFoundError` when the pointer id is not one
     * the browser is tracking — which happens with a synthetic event, and can
     * happen for real when the pointer is released between the event firing and
     * this line running. Unguarded, that exception aborts the handler before
     * `drag.current` is set, so the window simply refuses to move and the cause
     * is invisible.
     *
     * Without capture the drag still works for a slow move; it only stops
     * following if the cursor outruns the title bar, which is the lesser
     * failure.
     */
    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {
      // Not fatal: the drag proceeds uncaptured.
    }
    drag.current = { id: e.pointerId, from: { x: e.clientX, y: e.clientY }, start: pos };
  }, [pos]);

  const onPointerMove = useCallback((e) => {
    const d = drag.current;
    if (!d) return;
    // Ignore a move for a different pointer, and any move with nothing held.
    if (e.pointerId !== d.id) return;
    if (e.buttons === 0) { drag.current = null; return; }
    const el = winRef.current;
    const size = { width: el?.offsetWidth ?? 420, height: el?.offsetHeight ?? 560 };
    setPos(clampPosition(
      dragTo(d.start, d.from, { x: e.clientX, y: e.clientY }), size, viewport(),
    ));
  }, []);

  const onPointerUp = useCallback((e) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    try {
      winRef.current?.releasePointerCapture?.(e.pointerId);
    } catch {
      // Already released, or never captured. Either way the drag is over.
    }
  }, []);

  /*
   * Bind the move and up handlers for the duration of a drag.
   *
   * On the window rather than on the title bar, for the capture reason above.
   * Mounted only while dragging, so a pointermove anywhere on the page costs
   * nothing when the window is not being moved.
   */
  useEffect(() => {
    if (!open) return undefined;
    globalThis.addEventListener?.('pointermove', onPointerMove);
    globalThis.addEventListener?.('pointerup', onPointerUp);
    globalThis.addEventListener?.('pointercancel', onPointerUp);
    return () => {
      globalThis.removeEventListener?.('pointermove', onPointerMove);
      globalThis.removeEventListener?.('pointerup', onPointerUp);
      globalThis.removeEventListener?.('pointercancel', onPointerUp);
    };
  }, [open, onPointerMove, onPointerUp]);
  return { pos, winRef, headRef, onPointerDown };
}
