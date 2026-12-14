import { useEffect, useRef } from 'react';
import { cycleTab, isTyping, matchShortcut, shouldIgnore, worksWhileTyping } from './shortcuts.mjs';

export function useGlobalShortcuts({ goTo, tabRef, TAB_IDS, setQuickJumpOpen, setCalcOpen, setHistoryCollapsed, setSettingsOpen, command }) {
  const latest = useRef({ goTo });
  latest.current.goTo = goTo;

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || shouldIgnore(e)) return;
      if ((e.ctrlKey || e.metaKey) && e.code === 'Backslash' && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey || innerWidth < 1024) setCalcOpen(v => !v);
        else command('split');
        return;
      }
      const action = matchShortcut(e);
      if (!action || action === 'saveResult') return;
      if (isTyping(document.activeElement) && !worksWhileTyping(action)) return;
      e.preventDefault();
      switch (action) {
        case 'quickJump': setQuickJumpOpen((v) => !v); break;
        case 'calc': setCalcOpen((v) => !v); break;
        case 'toggleHistory': setHistoryCollapsed((v) => !v); break;
        case 'nextTab': latest.current.goTo(cycleTab(TAB_IDS, tabRef.current, 1)); break;
        case 'prevTab': latest.current.goTo(cycleTab(TAB_IDS, tabRef.current, -1)); break;
        case 'focusWork': document.querySelector('.work input, .work select, .work button')?.focus(); break;
        case 'help': setSettingsOpen((v) => !v); break;
        default: break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [command]);
}
