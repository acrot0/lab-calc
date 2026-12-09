import { usePreferenceSelector, usePreferencesStore } from '../state/preferences-store';
import { useEffect, useRef, useState } from 'react';
import { Icons, ICON_SIZE } from '../icons.jsx';
import { useI18n } from '../preferences-bindings.jsx';
import { installMode, isIos, isStandalone, watchInstall } from '../install.mjs';

/**
 * Offers to install the app.
 *
 * Rendered in the footer rather than as a modal, and dismissed permanently on
 * request. An install prompt that reappears after being declined is a nag, and
 * the value here — offline access on a bench with bad wifi — is real but not
 * urgent enough to interrupt anyone over.
 *
 * The dismissal is stored under its own key rather than reusing the disclaimer
 * store, so clearing one does not resurrect the other.
 */
export default function InstallPrompt() {
  const { t } = useI18n();
  const [available, setAvailable] = useState(false);
  const dismissed = usePreferenceSelector((state) => state.installDismissed);
  const { dismissInstall } = usePreferencesStore();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const apiRef = useRef(null);

  const ios = isIos(globalThis.navigator?.userAgent ?? '', globalThis.navigator?.maxTouchPoints ?? 0);
  const standalone = isStandalone(globalThis);

  useEffect(() => {
    const api = watchInstall({
      win: globalThis,
      onAvailable: () => setAvailable(true),
      onInstalled: () => setAvailable(false),
    });
    apiRef.current = api;
    return api.stop;
  }, []);

  const mode = installMode({ canPrompt: available, standalone, ios, dismissed });
  if (mode === 'none') return null;

  const onInstall = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const accepted = await apiRef.current.prompt();
      setNotice(accepted ? t('install.accepted') : t('install.dismissed'));
      if (accepted) setAvailable(false);
    } catch {
      // The held event can go stale (a browser update, a spent event). Telling
      // the user it failed is better than a button that appears to do nothing.
      setNotice(t('install.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="install-prompt" role="complementary" aria-label={t('install.title')}>
      <Icons.download size={ICON_SIZE.control} aria-hidden="true" />
      <div className="install-text">
        <strong>{t('install.title')}</strong>
        <span>
          {mode === 'manual'
            ? (ios ? t('install.iosSteps') : t('install.iosStepsChrome'))
            : t('install.lead')}
        </span>
        {notice && <span className="install-notice">{notice}</span>}
      </div>
      <div className="install-actions">
        {mode === 'prompt' && (
          <button className="primary" type="button" onClick={onInstall} disabled={busy}>
            <Icons.download size={ICON_SIZE.control} aria-hidden="true" />
            {busy ? t('install.installing') : t('install.prompt')}
          </button>
        )}
        <button className="control" type="button" onClick={dismissInstall}>
          {t('install.later')}
        </button>
      </div>
    </div>
  );
}
