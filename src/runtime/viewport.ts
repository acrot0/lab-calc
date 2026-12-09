import { keyboardInset } from '../ui/float-window.mjs';

export function trackSoftwareKeyboard(win: Window) {
  const viewport = win.visualViewport;
  if (!viewport) return;

  const { document } = win;
  const root = document.documentElement;
  let heightBeforeKeyboard = win.innerHeight;
  let width = win.innerWidth;

  function update() {
    const focused = document.activeElement;
    const editing = focused?.matches('textarea, input:not([type="checkbox"], [type="radio"], [type="range"], [readonly]), [contenteditable="true"]');
    if (win.innerWidth !== width || !editing) {
      width = win.innerWidth;
      heightBeforeKeyboard = win.innerHeight;
    }

    // Chrome may shrink both viewports. Safari only shrinks the visual viewport.
    const editingAtNormalScale = editing && viewport && viewport.scale === 1;
    const overlap = editingAtNormalScale ? keyboardInset({ height: win.innerHeight }, viewport) : 0;
    const layoutShrink = editingAtNormalScale ? heightBeforeKeyboard - win.innerHeight : 0;
    root.style.setProperty('--kb-inset', `${Math.round(overlap)}px`);
    root.toggleAttribute('data-keyboard-open', Math.max(overlap, layoutShrink) > 80);
  }

  win.addEventListener('resize', update);
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  document.addEventListener('focusin', update);
  document.addEventListener('focusout', () => win.requestAnimationFrame(update));
  update();
}
