import words from '../locales/instruments/InstrumentSwitches.mjs';
import { useEffect, useState } from 'react';
import { useI18n, useTheme } from '../preferences-bindings';
import { usePreferencesStore, usePreferenceSelector } from '../state/preferences-store';
import { feedback } from '../workspace-dock';

const paths = {
  darkroom: 'M3 12Q12 -2 21 12Q12 26 3 12ZM15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12Z',
  glove: 'M6 12V6a1.5 1.5 0 0 1 3 0v5V4a1.5 1.5 0 0 1 3 0v7V5a1.5 1.5 0 0 1 3 0v6V7a1.5 1.5 0 0 1 3 0v8q0 6-6 6q-4 0-6-4l-3-5q0-3 3 0Z',
  sound: 'M3 10v4h4l5 4V6l-5 4ZM16 9q3 3 0 6M19 6q5 6 0 12',
  split: 'M3 4H21V20H3ZM12 4V20',
};
export default function InstrumentSwitches({ dual, command }) {
  const {locale} = useI18n();
  const en = locale === 'en';
  const { resolved, setPreference } = useTheme();
  const store = usePreferencesStore();
  const glove = usePreferenceSelector(s => s.glove);
  const sound = usePreferenceSelector(s => s.sound);
  const [serial,setSerial] = useState(false);
  useEffect(() => {
    const status = e => setSerial(e.detail);
    window.addEventListener('lab:serial',status);
    return () => window.removeEventListener('lab:serial',status);
  },[]);
  const controls = [
    ['darkroom', words.redDisplay635NmSimulation[en ? 1 : 0], resolved === 'darkroom', e => setPreference(resolved==='darkroom'?'dark':'darkroom',e)],
    ['glove', words.gloveMode[en ? 1 : 0], glove, () => store.update({glove:!glove})],
    ['sound', words.tactileAudio[en ? 1 : 0], sound, () => {store.update({sound:!sound});feedback('tick');}],
    ...(command ? [['split', words.splitWorkspaceCtrl[en ? 1 : 0], dual, () => command('split')]] : []),
  ];
  return <div className="instrument-switches">
    {serial && <span className="instrument-led" role="status">USB</span>}
    {controls.map(([id,title,active,toggle]) =>
      <button type="button" key={id} data-switch={id} className="control" aria-label={title} title={title} aria-pressed={active} onClick={toggle}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" fill="none"><path d={paths[id]} /></svg>
      </button>)}
  </div>;
}
