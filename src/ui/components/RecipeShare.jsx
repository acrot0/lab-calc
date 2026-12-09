import { useEffect, useRef, useState } from 'react';
import { recipeShareLink, readRecipeShare } from '../../runtime/share-recipe';
import { recipeQr } from '../../runtime/recipe-qr';
import { fieldLabel } from '../field-labels.mjs';
import { useI18n } from '../preferences-bindings.jsx';
import { AppDialog } from '../primitives/Overlays';
import { benchError } from './BenchToaster.jsx';

function ShareLinkDialog({ url, close }) {
  const { t } = useI18n();
  const [qr, setQr] = useState(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    void recipeQr(url).then((code) => { if (live) setQr(code); }).catch(() => {});
    return () => { live = false; };
  }, [url]);

  return (
    <AppDialog open onOpenChange={(open) => { if (!open) close(); }}
      title={t('bench.shareRecipe')} description={t('bench.shareDescription')} closeLabel={t('label.close')}>
      <div className="modal-body bench-share">
        {qr && <svg width="160" height="160" viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={t('bench.qrRecipe')}>
          <rect width={qr.size} height={qr.size} fill="white" />
          <path d={qr.path} fill="black" shapeRendering="crispEdges" />
        </svg>}
        <input value={url} readOnly aria-label={t('bench.shareRecipe')} onFocus={(event) => event.target.select()} />
        <button type="button" className="lc-btn lc-btn--primary" onClick={async () => {
          try { await navigator.clipboard.writeText(url); setCopied(true); }
          catch { benchError(t('bench.copyLinkFailed')); }
        }}>{copied ? t('bench.linkCopied') : t('bench.copyLink')}</button>
      </div>
    </AppDialog>
  );
}

export function RecipeShareButton({ draft }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const url = recipeShareLink(draft);
  if (!url) return null;
  return <>
    <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={() => setOpen(true)}>{t('bench.shareRecipe')}</button>
    {open && <ShareLinkDialog url={url} close={() => setOpen(false)} />}
  </>;
}

export function RecipeReceiver({ allowed, onPrefill }) {
  const { t, locale } = useI18n();
  const [recipe, setRecipe] = useState(null);
  const last = useRef('');
  useEffect(() => {
    if (!allowed) return undefined;
    const read = () => {
      const hash = globalThis.location?.hash ?? '';
      if (!hash.startsWith('#share=')) { last.current = ''; setRecipe(null); return; }
      if (hash === last.current) return;
      last.current = hash;
      const received = readRecipeShare(hash);
      setRecipe(received);
      if (!received) benchError(t('bench.badShare'));
    };
    read();
    globalThis.addEventListener('hashchange', read);
    return () => globalThis.removeEventListener('hashchange', read);
  }, [allowed, t]);

  function dismiss() {
    setRecipe(null);
    const url = new URL(globalThis.location.href);
    url.hash = '';
    globalThis.history.replaceState(globalThis.history.state, '', url);
  }

  if (!allowed || !recipe) return null;
  return (
    <AppDialog open onOpenChange={(open) => { if (!open) dismiss(); }}
      title={t('bench.openSharedRecipe')} description={t('bench.shareDescription')} closeLabel={t('label.close')}>
      <div className="modal-body">
        <strong>{t(`tabs.${recipe.tab}`)}</strong>
        <dl className="bench-share-values">
          {Object.entries(recipe.inputs).filter(([key]) => key !== 'tabMode' && key !== 'mode')
            .map(([key, value]) => <div key={key}>
              <dt>{fieldLabel(key, locale)}</dt>
              <dd>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd>
            </div>)}
        </dl>
        <button type="button" className="lc-btn lc-btn--primary" onClick={() => {
          onPrefill(recipe.tab, recipe.inputs);
          dismiss();
        }}>{t('bench.loadSharedRecipe')}</button>
      </div>
    </AppDialog>
  );
}
