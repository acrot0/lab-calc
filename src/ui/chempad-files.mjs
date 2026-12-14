import { canonicalizeJcs, sha256Hex } from '../core/canonical-json';
import { sealLabPack,verifyLabPack } from '../core/labpack';
import { saveFile, SAVE_FAILED } from '../runtime/save-file';

async function notebookPack(source,rows,title) {
  const id='pad-'+(globalThis.crypto?.randomUUID?.()??Date.now().toString(36));
  const steps=rows.flatMap((row,i)=>row.step && !row.error ? [{...row.step,id:'row-'+i}] : []);
  const createdAt=new Date().toISOString();
  const chunks=JSON.stringify(source).match(/[\s\S]{1,300}/gu);
  if (steps.length>0 && steps.length<=32 && chunks.length<=32 && !/[\u202a-\u202e\u2066-\u2069]/u.test(source)) {
    // A normal v1 workflow can be imported into the existing pack manager.
    // References preserve the editable sheet and comments for ChemPad.
    return sealLabPack({
      schema:'lab-calc-pack/v1',id,createdAt,name:title,
      description:'ChemPad · weigh / dilute',
      workflows:[{id,name:title,steps,scaleFactor:1}],
      references:chunks.map(chunk=>'chempad:'+chunk),
    });
  }
  // Free-form notes have no executable procedure. Keep separate from workflow packs.
  const payload={schema:'lab-calc-notebook/v1',id,createdAt,source};
  return {payload,integrity:{algorithm:'SHA-256',digest:await sha256Hex(canonicalizeJcs(payload))}};
}

export async function loadNotebook(file) {
  if (!file || file.size>512*1024) throw new Error('size');
  const data=JSON.parse(await file.text());
  if (data?.payload?.schema==='lab-calc-notebook/v1') {
    if (typeof data.payload.source==='string' && data.integrity?.algorithm==='SHA-256'
      && await sha256Hex(canonicalizeJcs(data.payload))===data.integrity.digest) return data.payload.source;
  } else {
    const result=await verifyLabPack(data);
    const refs=result.valid && result.pack.payload.references;
    if (refs?.length && refs.every(x=>x.startsWith('chempad:'))) {
      const source=JSON.parse(refs.map(x=>x.slice(8)).join(''));
      if (typeof source==='string') return source;
    }
  }
  throw new Error('format');
}

const cell=value=>'"'+String(value).replace(/^[\s]*[=+@-]/,head=>"'"+head).replaceAll('"','""')+'"';
export async function saveNotebook(type,source,rows,title,format) {
  const table=rows.map(row=>[row.raw,format(row)]);
  let content,mime,ext=type;
  if (type==='csv') {
    content='\ufeffExpression,Result\r\n'+table.map(row=>row.map(cell).join(',')).join('\r\n');
    mime='text/csv;charset=utf-8';
  } else if (type==='md') {
    content='# ChemPad\n\n'+table.map(([input,answer])=>'    '+input+(answer?'    = '+answer:'')).join('\n');
    mime='text/markdown;charset=utf-8';
  } else {
    content=JSON.stringify(await notebookPack(source,rows,title),null,2);
    mime='application/json';
    ext='labpack.json';
  }
  if(await saveFile({content,mime,filename:'ChemPad.'+ext})===SAVE_FAILED) throw new Error('save');
}
