import { lazy, Suspense, useEffect } from 'react';
import { assessMixtureSafety, physicalGuards } from '../../core/safety-reactivity';
import { useI18n } from '../preferences-bindings.jsx';
import { feedback, openTool } from '../workspace-dock';

const WarningIcon = lazy(() => import('../assets/ghs').then(module => ({ default:module.GhsPictogram })));
const risks = {
  gas:['有毒气体','Toxic gas'], chlorine:['氯气 Cl₂','Chlorine Cl₂'], hcn:['氰化氢 HCN','Hydrogen cyanide HCN'],
  h2s:['硫化氢 H₂S','Hydrogen sulfide H₂S'], nox:['氮氧化物 NOₓ','Nitrogen oxides NOₓ'],
  heat:['剧烈放热','Exothermic reaction'], pressure:['放气增压','Gas pressure'], fire:['起火','Fire'],
  explosion:['爆炸','Explosion'], polymerization:['失控聚合','Uncontrolled polymerization'],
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
      <Suspense fallback={null}><WarningIcon size={26} code={ghs} locale={en?'en':'zh'} /></Suspense>
      <span><b>{pair.join(' + ')}</b> · {risks[risk][en?1:0]} · {severity==='danger'?(en?'Keep separate':'禁止混合'):(en?'Check compatibility':'核查相容性')}</span>
    </div>)}
    {warnings.length>6 && <small>{en?'First six warnings shown.':'仅显示前六项预警。'}</small>}
    {!!warnings.length && <small>{en?'Isolate and consult SDS sections 7 and 10 before handling.':'请分开存放，操作前核对安全数据表第 7、10 节。'}</small>}
    {near && <span>{reagents[0]} · {en?'Check saturation at 20 °C. Reference per 100 mL of water':'请核查饱和度。20 °C 每 100 mL 水的参考溶解量'} {limit} g</span>}
    {small && <span>{en?'Below 5 mg. Confirm the balance minimum weight from repeatability (USP ⟨41⟩).':'低于 5 mg。请按天平重复性核对最小称量值（USP ⟨41⟩）。'}</span>}
    {source && !warnings.length && <button type="button" className="lc-btn lc-btn--sm" onClick={()=>onStock?onStock(source):openTool('chempad',{source})}>
      {en?'Calculate a 10× stock and dilution':'计算 10 倍母液和稀释量'}
    </button>}
  </aside>;
}
