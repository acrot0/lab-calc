import { balanceEquation, limitingReagent, molarMass } from './formula';
import { evaluatePad, resolveReagent } from './chempad';
import { assessMixtureSafety, physicalGuards } from './safety-reactivity';
import { convert } from './units';
import { centrifuge } from './molbio';
import { fail } from './errors';

type Bottle = {name?:string;formula?:string;stockConc?:number|string;purity?:number|string;remaining?:number;stockUnit?:string;lot?:string;expiry?:string};
type Intent = {
  kind:'command'|'mix'|'reaction'|'conversion'|'invalid';
  answer:string; source?:string; command?:string; seconds?:number; reagents?:string[];
  blocked?:boolean; equation?:ReturnType<typeof balanceEquation>;
};
const show=(value:number)=>String(Number(value.toPrecision(8)));
const commands = new Map(Object.entries({
  暗房:'darkroom',手套:'glove',分屏:'split',音效:'sound',计时:'timer',演算本:'chempad',孔板:'plate',
}));
function command(input:string):Intent|null {
  const [,action='',duration,unit]=/^>\s*(\S+?)(?:\s*(\d+(?:\.\d+)?)\s*(s|m|h|分钟|秒|小时))?$/.exec(input.toLowerCase())??[];
  const name=commands.get(action)??action;
  if (!/^(darkroom|glove|split|sound|timer|chempad|plate)$/.test(name)) return null;
  const seconds=Number(duration)*(unit==='h'||unit==='小时'?3600:unit==='m'||unit==='分钟'?60:1);
  if (name==='timer' ? !(seconds>=1 && seconds<=86400) : !!duration) return null;
  return {kind:'command',command:name,answer:input,seconds:name==='timer'?Math.round(seconds):undefined};
}
function reaction(input:string,en:boolean):Intent {
  const [raw='',amounts,...rest]=input.split('|');
  if (rest.length || (raw.match(/\+/g)?.length??0)>24 || raw.length>420) fail('equationMalformed');
  const equation=balanceEquation({equation:raw});
  const reagents=equation.reactants.map(r=>r.formula);
  const mass=(s:{coefficient:number;formula:string})=>s.coefficient*molarMass(s.formula);
  const main=equation.products[0]!;
  const economy=100*mass(main)/equation.reactants.reduce((sum,s)=>sum+mass(s),0);
  const lines=[equation.equation,(en?'Atom economy':'原子经济性')+' ('+main.formula+') '+show(economy)+'%'];
  if (amounts!=null) {
    const supplied=amounts.split(/[,，]/).map(term=>{
      const m=/^\s*([\d.]+)\s*([umknp]?g|[umknp]?mol)\s+(\S+)\s*$/.exec(term);
      if (!m || !(Number(m[1])>0)) fail('amountMissing');
      return {amount:Number(m[1]),unit:m[2]!,formula:m[3]!};
    });
    if (new Set(supplied.map(s=>s.formula)).size!==supplied.length) fail('duplicate');
    const result=limitingReagent({equation:raw,amounts:supplied});
    lines.push((en?'Limiting ':'限量 ')+result.limiting);
    for (const r of result.reactants) if (r.extent>result.extent)
      lines.push(r.formula+(en?' excess ':' 过量 ')+show(100*(r.extent/result.extent-1))+'%');
    for (const p of result.products) lines.push(p.formula+(en?' theoretical ':' 理论产量 ')+show(p.massG)+' g');
  }
  return {kind:'reaction',answer:lines.join('\n'),equation,reagents,
    source:lines.map(l=>'# '+l).join('\n')+'\nMW('+main.formula+')'};
}
function conversion(input:string):Intent|null {
  const protein=/^([\d.]+)\s*([num]?M)\s*(?:of|的)\s*([\d.]+)\s*kDa\s*(?:in|在)\s*([\d.]+)\s*([umn]?L)\s*(?:to|转为?)\s*([mun]?g)$/.exec(input);
  const spin=/^([\d.]+)\s*rpm\s+([\d.]+)\s*cm\s*(?:to|转为?)\s*rcf$/i.exec(input);
  const ph=/^pH\s*(-?[\d.]+)\s*(?:to|转为?)\s*\[H\+\]$/i.exec(input);
  let source=input;
  if (protein) source=protein[1]+' '+protein[2]+' * ('+protein[3]+' kg / 1 mol) * '+protein[4]+' '+protein[5]+' to '+protein[6];
  else if (spin) {
    const rcf=centrifuge(Number(spin[1]),Number(spin[2])).rcf;
    return {kind:'conversion',answer:show(rcf)+' × g',source:'RCF = 1.118e-5 * '+spin[2]+' * '+spin[1]+'^2'};
  } else if (ph) source='10^(-1 * '+ph[1]+') * 1 M';
  else if (!/^(?:MW|pKa|weigh|dilute)\s*\(/i.test(input)) return null;
  const result=evaluatePad(source)[0]?.result;
  if (!result) return null;
  return {kind:'conversion',source,answer:show(result.value)+' '+(result.unit??'')};
}
function mix(match:RegExpExecArray,inventory:readonly Bottle[],en:boolean):Intent {
  const volumeMl=convert(Number(match[1]),match[2]!,'mL');
  if (!(volumeMl>0)) fail('invalidVolume');
  const items=match[3]!.split(/\s*\+\s*/);
  if (items.length>24) fail('componentsLimit');
  const lines=['vol = '+volumeMl+' mL'];
  const names:string[]=[],reagents:string[]=[],liquids:string[]=[];
  let blocked=false;
  for (const term of items) {
    const m=/^(?:([\d.]+)\s*([num]?M)\s*(?:->|→|至)\s*)?([\d.]+)\s*([num]?M|[xX×]|%(?:\s*[wv]\/v)?)\s*([\w\u3400-\u9fff·().-]+)$/.exec(term.trim());
    if (!m || !(Number(m[3])>0)) fail('invalidIngredient');
    const amount=Number(m[3]), unit=m[4]!.replace(/\s/g,''), name=m[5]!;
    const bottles=inventory.filter(b=>b.name===name||b.formula===name);
    const bottle=bottles.length===1 ? bottles[0] : undefined;
    const formula=resolveReagent(bottle?.formula||name);
    if (!/^[\w\u3400-\u9fff·().-]{1,90}$/.test(formula)) fail('invalidFormula');
    const id='part'+(names.length+1);
    let expr='',liquid=false;
    let identity=name===formula?name:name+' ('+formula+')';
    if (m[1] && !unit.endsWith('M')) fail('invalidConcentration');
    if (unit.startsWith('%')) {
      if (amount>100 && unit==='%v/v') fail('outOfRange');
      liquid=unit==='%v/v';
      identity+=liquid?' v/v':' w/v';
      expr='vol * '+amount+' / 100'+(liquid?' to mL':' * (1 g / 1 mL) to g');
    } else if (/^[xX×]$/.test(unit)) {
      if (amount<1) fail('invalidFactor');
      liquid=true;
      expr='vol / '+amount+' to mL';
    } else {
      const stock=m[1] ? convert(Number(m[1]),m[2]!,'M') : Number(bottle?.stockConc);
      if (m[1] && !(stock>0)) fail('invalidStock');
      if (stock>0) {
        liquid=true;
        expr='dilute('+stock+' M -> '+amount+' '+unit+', vol) to mL';
        identity+=' · '+stock+' M';
      } else {
        const purity=Number(bottle?.purity);
        expr='weigh('+formula+', '+amount+' '+unit+', vol)';
        if (purity>0 && purity<100) {
          identity+=' · '+purity+'%';
          expr+=' * 100 / '+purity;
        }
      }
    }
    if (bottle?.lot) identity+=' · '+bottle.lot;
    if (bottle?.expiry) identity+=' · '+bottle.expiry;
    if (bottles.length>1) identity+=en?' · multiple lots, ignored':' · 多批次，未套用库存';
    if (liquid) liquids.push(id);
    if (reagents.includes(formula)) fail('duplicate');
    reagents.push(formula);
    names.push(identity);
    lines.push(id+' = '+expr+' # @'+formula+(name!==formula?' '+name:''));
  }
  if (liquids.length) lines.push('balance = vol - '+liquids.join(' - ')+' to mL');
  const source=lines.join('\n');
  const rows=evaluatePad(source);
  const answers=names.map((n,i)=>{
    const r=rows[i+1]?.result;
    if (!r) fail('invalidIngredient');
    const stock=inventory.filter(b=>b.name===items[i]!.trim().split(/\s+/).pop()||b.formula===reagents[i]);
    const shortage=stock.length===1 && stock[0]?.stockUnit===r.unit && stock[0]?.remaining!=null && stock[0].remaining<r.value;
    const near=r.unit==='g' && physicalGuards(reagents[i]!,r.value*1000,volumeMl).near;
    blocked ||= near || shortage;
    return n+'   '+show(r.value)+' '+r.unit+(shortage?(en?' · insufficient':' · 库存不足'):'')+(near?(en?' · check saturation':' · 核查饱和度'):'');
  });
  const remainder=liquids.length ? rows.at(-1)?.result?.value : volumeMl;
  if (remainder==null||remainder<0) fail('invalidVolume');
  answers.push((en?'Make up to ':'定容至 ')+show(volumeMl)+' mL'+(liquids.length?(en?' · nominal solvent ':' · 名义补液 ')+show(remainder)+' mL':''));
  blocked ||= assessMixtureSafety(reagents).length>0;
  return {kind:'mix',answer:answers.join('\n'),source,reagents,blocked};
}

export function compileIntent(raw:string,inventory:readonly Bottle[]=[],locale='zh'):Intent|null {
  if (typeof raw!=='string'||!raw.trim()||raw.length>1200||/[\r\n]/.test(raw)) return null;
  const en=locale==='en';
  const text=raw.trim().replace(/[μµ]/g,'u').replace(/：/g,':').replace(/＋/g,'+')
    .replace(/^配制\s*/,'').replace(/毫升/g,'mL').replace(/微升/g,'uL').replace(/毫摩尔每升/g,'mM');
  try {
    if (text.startsWith('>')) return command(text);
    const m=/^([\d.]+)\s*([mun]?L)(?:\s*:\s*|\s+)(.+)$/.exec(text);
    if (m && /[+:]/.test(text)) return mix(m,inventory,en);
    const quick=conversion(text);
    if (quick) return quick;
    if (/(?:->|→)/.test(text)&&!/^dilute/i.test(text)) return reaction(text,en);
    return null;
  } catch {
    return {kind:'invalid',blocked:true,answer:en?'Check formulas, amounts and units. Specify the exact salt or stock.':'请核对化学式、用量与单位，并注明具体盐型或母液浓度。'};
  }
}
