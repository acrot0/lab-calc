import { useEffect, useRef } from 'react';
import { LAB_PACK_OPEN } from './components/LabPackButton.jsx';
import { BENCH_LAYER_EVENT, installBackNav } from './back-nav.mjs';

export function useOverlayNavigation({ benchLayer, noticeOpen, quickJumpOpen, calcOpen, navEditorOpen, settingsOpen, mobileHistoryOpen, mobileNavOpen, labPackOpen, ackd, setBenchLayer, setNoticeOpen, setQuickJumpOpen, setCalcOpen, setNavEditorOpen, setSettingsOpen, setMobileHistoryOpen, setMobileNavOpen, setLabPackOpen }) {
  useEffect(() => {
    if (!mobileHistoryOpen && !mobileNavOpen) return undefined;
    const mobile = globalThis.matchMedia?.('(width < 768px)');
    const onResize = () => {
      if (mobile?.matches) return;
      setMobileHistoryOpen(false);
      setMobileNavOpen(false);
    };
    mobile?.addEventListener?.('change', onResize);
    return () => mobile?.removeEventListener?.('change', onResize);
  }, [mobileHistoryOpen, mobileNavOpen]);
  // System back-gesture layer stack
  const openRef = useRef({});
  const benchLayerRef = useRef(benchLayer);
  benchLayerRef.current = benchLayer;
  openRef.current = {
    benchMode: Boolean(benchLayer), notice: noticeOpen && ackd, quickJump: quickJumpOpen,
    calc: calcOpen, navEditor: navEditorOpen, settings: settingsOpen,
    mobileHistory: mobileHistoryOpen, mobileNavSheet: mobileNavOpen, labPack: labPackOpen,
  };
  const backNavRef = useRef(null);
  useEffect(() => {
    const onBenchLayer = ({ detail }) => setBenchLayer(detail);
    const nav = installBackNav({
      win: typeof window !== 'undefined' ? window : globalThis,
      getOpen: () => openRef.current,
      close: (layer) => {
        if (layer === 'benchMode') benchLayerRef.current?.close();
        else if (layer === 'notice') setNoticeOpen(false);
        else if (layer === 'quickJump') setQuickJumpOpen(false);
        else if (layer === 'calc') setCalcOpen(false);
        else if (layer === 'navEditor') setNavEditorOpen(false);
        else if (layer === 'settings') setSettingsOpen(false);
        else if (layer === 'labPack') setLabPackOpen(false);
        else if (layer === 'mobileHistory') setMobileHistoryOpen(false);
        else if (layer === 'mobileNavSheet') setMobileNavOpen(false);
      },
    });
    window.addEventListener(BENCH_LAYER_EVENT, onBenchLayer);
    backNavRef.current = nav;
    return () => {
      nav.stop();
      backNavRef.current = null;
      window.removeEventListener(BENCH_LAYER_EVENT, onBenchLayer);
    };
  }, []);
  useEffect(() => { backNavRef.current?.resync(); }, [
    benchLayer, noticeOpen, quickJumpOpen, calcOpen, navEditorOpen, settingsOpen, mobileHistoryOpen, mobileNavOpen, labPackOpen, ackd,
  ]);
  useEffect(() => {
    const open = () => { setSettingsOpen(false); setLabPackOpen(true); };
    window.addEventListener(LAB_PACK_OPEN, open);
    return () => window.removeEventListener(LAB_PACK_OPEN, open);
  }, []);
}
