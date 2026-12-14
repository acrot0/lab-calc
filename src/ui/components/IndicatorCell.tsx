import React, { useState } from 'react';

const dyes = [
  ['广泛指示剂','Universal', 7, 0, 0],
  ['酚酞','Phenolphthalein', 9.4, 0, 553],
  ['溴百里酚蓝','Bromothymol blue', 7.1, 433, 616],
  ['甲基橙','Methyl orange', 3.46, 508, 464],
  ['酚红','Phenol red', 7.9, 433, 558],
] as const;
export default function IndicatorCell({ph,locale}: {ph:number;locale:string}) {
  const [index,setIndex] = useState(2);
  if(!Number.isFinite(ph)) return null;
  const [,,pKa,acid,base] = dyes[index]!;
  const zh = locale==='zh', fraction=1/(1+10**(pKa-ph));
  const wavelength = fraction>=0.5 ? base : acid;
  const style = {
    '--base-ratio':(100*fraction)+'%',
    '--indicator-angle':Math.max(0,Math.min(300,(ph-2)*25))+'deg',
  } as React.CSSProperties;
  return <div className="sp-cell" data-dye={index} style={style}>
    <div className="sp-cuvette" aria-hidden="true"/>
    <div>
      <select aria-label={zh?'指示剂':'Indicator'} value={index} onChange={e=>setIndex(+e.target.value)}>
        {dyes.map(([cn,en],i)=><option key={en} value={i}>{zh?cn:en}</option>)}
      </select>
      <div className="sp-metric">
        <span>pH {ph.toFixed(3)}</span>
        {index!==0 && <span>{zh?'碱式':'Base'} {(fraction*100).toFixed(1)}%</span>}
        {!!wavelength && <span>λₘₐₓ ≈ {wavelength} nm</span>}
      </div>
      <small>{zh?'色泽为示意，吸收峰取主导形态近似值':'Illustrative colour. Peaks approximate the dominant form.'}</small>
    </div>
  </div>;
}
