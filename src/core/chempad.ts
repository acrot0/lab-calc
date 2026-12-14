import { bufferPreset, dilution, massForMolarity, pKaAt } from './aqueous';
import { CalcError, fail } from './errors';
import { evaluate, type EvaluationResult } from './expression';
import { molarMass } from './formula';
import { convert, EXPONENTS, UNITS } from './units';

const aliases = new Map(Object.entries({
  Tris:'C4H11NO3', tris:'C4H11NO3', HEPES:'C8H18N2O4S', EDTA:'C10H16N2O8', SDS:'C12H25NaO4S',
  EtOH:'C2H5OH', NaOCl:'NaClO', 氯化钠:'NaCl', 氯化钾:'KCl', 葡萄糖:'C6H12O6', 蔗糖:'C12H22O11',
  乙醇:'C2H5OH', 磷酸二氢钾:'KH2PO4', 磷酸氢二钠:'Na2HPO4', 硫酸铜:'CuSO4',
}));
export function resolveReagent(name: string) { return aliases.get(name) ?? name; }

interface PadLine {
  raw:string;
  name?:string;
  expression:string;
  result?:EvaluationResult;
  error?:string;
  formula?:string;
  reagents:string[];
  step?:{type:'weigh'|'dilute'; inputs: Record<string,string|number>};
}
const identifier = /[A-Za-z_]\w*/g;
const chemCall = /\b(MW|weigh|dilute|pKa)\s*\(/i;
const normal = (s:string) => s.replace(/[μµ]/g,'u').trim();
function as(q:EvaluationResult, to:string) {
  if (q.unit == null) fail('incompatibleUnits');
  return convert(q.value,q.unit,normal(to));
}
function quantity(value:number, unit:string):EvaluationResult {
  if (!Number.isFinite(value)) fail('expressionNotFinite');
  const dimension = UNITS[unit]?.dim;
  if (!dimension || !EXPONENTS[dimension]) fail('unknownUnit');
  return {value,unit,dimension,exponents:EXPONENTS[dimension]!,dimensionless:false};
}
function argumentsAt(src:string,start:number) {
  let depth = 0, from = start;
  const args:string[] = [];
  for (let i=start; i<src.length; i++) {
    const c=src[i];
    if (c==='(') depth++;
    else if (c===')' && depth>0) depth--;
    else if (depth===0 && (c===')'||c===','||c==='，')) {
      args.push(src.slice(from,i).trim());
      if (c===')') return {args,end:i+1};
      from=i+1;
    }
  }
  return fail('expressionSyntax');
}

/** Lazy DFS resolves forward references once and isolates invalid subgraphs. */
export function evaluatePad(source:string):PadLine[] {
  if (typeof source!=='string' || source.length>24000 || source.split('\n').length>256)
    return [{raw:'',expression:'',error:'padSize',reagents:[]}];
  const lines:PadLine[] = source.split(/\r?\n/).map(raw=>{
    const body = normal(raw.split('#')[0]!);
    const match = /^([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(body);
    return {raw,name:match?.[1],expression:match?.[2] ?? body,reagents:[]};
  });
  const named = new Map<string,PadLine>();
  const active = new Set<PadLine>();
  for (const row of lines) {
    if (!row.name) continue;
    const other=named.get(row.name);
    if (other) row.error=other.error='duplicate';
    if (/^__|^(?:MW|pKa|weigh|dilute|to|in)$/i.test(row.name)) row.error='reserved';
    named.set(row.name,row);
  }
  function resolve(row:PadLine):EvaluationResult {
    if (row.result) return row.result;
    if (row.error) fail(row.error);
    if (active.has(row)) fail('cycle');
    active.add(row);
    const vars:Record<string,EvaluationResult> = Object.create(null);
    let count=0;
    function read(expr:string,top=false):EvaluationResult {
      let body=expr.trim();
      const target=/\s+(?:to|in|转为|换算为)\s+([^\s]+)$/i.exec(body);
      if (target) body=body.slice(0,target.index);
      while (true) {
        const fn=chemCall.exec(body);
        if (!fn) break;
        if (++count>48) fail('padSize');
        const {args,end}=argumentsAt(body,fn.index+fn[0].length);
        const [first='',second='',third='']=args;
        const kind=fn[1]!.toLowerCase();
        const key='__chem'+count;
        if (kind==='mw' && args.length===1) {
          row.formula=resolveReagent(first);
          vars[key]=quantity(molarMass(row.formula),'g/mol');
        } else if (kind==='weigh' && args.length===3) {
          const formula=resolveReagent(first);
          row.formula=formula;
          row.reagents.push(formula);
          const inputs={formula,molarity:as(read(second),'M'),volumeMl:as(read(third),'mL')};
          vars[key]=quantity(massForMolarity(inputs).massG,'g');
          if (top && fn.index===0 && end===body.length) row.step={type:'weigh',inputs};
        } else if (kind==='dilute' && args.length===2) {
          const parts=first.split(/->|→/);
          if (parts.length!==2) fail('expressionSyntax');
          const inputs={stockConc:as(read(parts[0]!),'M'),targetConc:as(read(parts[1]!),'M'),targetVolumeMl:as(read(second),'mL')};
          vars[key]=quantity(dilution(inputs).stockVolumeMl,'mL');
          if (top && fn.index===0 && end===body.length) row.step={type:'dilute',inputs};
        } else if (kind==='pka' && args.length===2) {
          const preset=bufferPreset(first.toLowerCase());
          if (!preset) fail('unknownBuffer');
          const temp=/^(.+?)\s*(°?[CF]|K)$/.exec(second);
          const value=read(temp?.[1]??second);
          if (!value.dimensionless) fail('incompatibleUnits');
          const tempC=convert(value.value,temp?.[2]?.replace('°','')??'C','C','temperature');
          vars[key]=evaluate(String(pKaAt({...preset,tempC})));
        } else fail('expressionSyntax');
        body=body.slice(0,fn.index)+key+body.slice(end);
      }
      for (const name of body.match(identifier)??[]) {
        const dependency=named.get(name);
        if (dependency) vars[name]=resolve(dependency);
      }
      const q=evaluate(body,vars);
      return target ? quantity(as(q,target[1]!),target[1]!) : q;
    }
    try {
      row.result=read(row.expression,true);
      return row.result;
    } catch(error) {
      row.error=error instanceof CalcError ? error.code : 'expressionSyntax';
      return fail(row.error);
    } finally {active.delete(row);}
  }
  for (const row of lines) {
    if (row.expression || row.name) try {resolve(row);} catch { /* diagnostic stored on this line */ }
  }
  return lines;
}
