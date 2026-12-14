import words from '../locales/instruments/ReactionGuard.mjs';
import { lazy, Suspense, useEffect } from 'react';
import { assessMixtureSafety, physicalGuards } from '../../core/safety-reactivity';
import { useI18n } from '../preferences-bindings.jsx';
import { ICON_SIZE } from '../icons.jsx';
import { feedback, openTool } from '../workspace-dock';

const WarningIcon = lazy(() => import('../assets/ghs').then(module => ({ default:module.GhsPictogram })));
const risks = {
  gas:[...words.toxicGas], chlorine:[...words.chlorineCl2], hcn:[...words.hydrogenCyanideHCN],
  h2s:[...words.hydrogenSulfideH2S], nox:[...words.nitrogenOxidesNOx],
  heat:[...words.exothermicReaction], pressure:[...words.gasPressure], fire:[...words.fire],
  explosion:[...words.explosion], polymerization:[...words.uncontrolledPolymerization],
};

export default function ReactionGuard({reagents=[], massMg, volumeMl, location, onStock}) {
  const en=useI18n().locale==='en';
  const warnings=assessMixtureSafety(reagents);
  const {small, near, limit, source}=physicalGuards(reagents[0], massMg, volumeMl);
  const show=!!(warnings.length || small || near);
  useEffect(()=>{if (show) feedback('warn');},[show]);
  if (!show) return null;
  return <aside className="pad-alert" role="alert">
    {location && <strong>{location}</strong>}
    {warnings.slice(0,6).map(({pair,risk,ghs,severity})=><div key={JSON.stringify([risk,pair])}>
      <Suspense fallback={null}><WarningIcon size={ICON_SIZE.display} code={ghs} locale={en?'en':'zh'} /></Suspense>
      <span><b>{pair.join(' + ')}</b> · {risks[risk][en?1:0]} · {severity==='danger'?(words.keepSeparate[en ? 1 : 0]):(words.checkCompatibility[en ? 1 : 0])}</span>
    </div>)}
    {warnings.length>6 && <small>{words.firstSixWarningsShown[en ? 1 : 0]}</small>}
    {!!warnings.length && <small>{words.isolateAndConsultSDSSections7And10BeforeHandling[en ? 1 : 0]}</small>}
    {near && <span>{reagents[0]} · {words.checkSaturationAt20CReferencePer100MLOfWater[en ? 1 : 0]} {limit} g</span>}
    {small && <span>{words.below5MgConfirmTheBalanceMinimumWeightFromRepeatab[en ? 1 : 0]}</span>}
    {source && !warnings.length && <button type="button" className="lc-btn lc-btn--sm" onClick={()=>onStock?onStock(source):openTool('chempad',{source})}>
      {words.calculateA10StockAndDilution[en ? 1 : 0]}
    </button>}
  </aside>;
}
