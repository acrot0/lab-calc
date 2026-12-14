import { useMemo, useRef, useState } from 'react';
import { perimeter, planStudio, plateSupplies } from '../../../core/plate-studio';
import { importPlateDocument } from '../../../core/plate-document';
import { n } from '../../format.mjs';

const defaultMatrix = {
  stockA:'10', stockB:'10', maxPctA:'11', maxPctB:'7',
  curveA:'linear', curveB:'linear', dmsoPct:'20',
};
const matrixNumbers = (matrix) => Object.fromEntries(Object.entries(matrix).map(([k,v])=>[k,k.startsWith('curve') ? v : n(v)]));
const firstWell = {anchor:'A1',cursor:'A1',ids:['A1']};

export function usePlateEditor(spec, initialFormat, onRestoreSpec) {
  const [editor,setEditor] = useState({
    format:initialFormat, unit:'mM', channels:8, partial:false, positive:'0', negative:'0',
    mode:'serial',matrix:defaultMatrix,heat:'role',palette:'viridis',overrides:{},dead:'0',
    selection:firstWell, tool:'box',stride:false,paint:'blank',rack:null,
  });
  const [issue,setIssue]=useState('');
  const past=useRef([]), future=useRef([]);
  const {format,unit,positive,negative,mode,matrix,overrides,channels,partial,dead,heat,palette,rack} = editor;
  const doc=useMemo(()=>({
    spec:{...spec,format,concentrationUnit:unit,positiveWells:n(positive),negativeWells:n(negative),activePipettes:rack??spec.activePipettes},
    matrix:mode==='matrix'?matrixNumbers(matrix):null,
    overrides,channels,partial,deadUl:n(dead),heat,palette,
  }),[spec,format,unit,positive,negative,mode,matrix,overrides,channels,partial,dead,heat,palette,rack]);
  const computed=useMemo(()=>{
    try {
      const plate=planStudio(doc.spec,doc.matrix,overrides);
      return {plate,supplies:plateSupplies(plate,doc.deadUl)};
    } catch(error) { return {error}; }
  },[doc,overrides]);
  const snapshot=()=>({editor,spec});
  function record() {
    past.current=[...past.current.slice(-79),snapshot()];
    future.current=[];
    setIssue('');
  }
  function edit(patch) {
    record();
    setEditor(prev=>({...prev,...patch}));
  }
  function undo(redo=false) {
    const from=redo?future:past, to=redo?past:future;
    const frame=from.current.at(-1);
    if (!frame) return;
    from.current=from.current.slice(0,-1);
    to.current=[...to.current,snapshot()];
    setEditor(frame.editor);
    onRestoreSpec(frame.spec);
    setIssue('');
  }
  function apply(ids,action) {
    const next={...editor.overrides};
    for(const id of ids) {
      if(action==='reset') delete next[id]; else next[id]=action;
    }
    edit({overrides:next});
  }
  const select=(selection)=>setEditor(prev=>({...prev,selection}));
  function fillRing(){apply(perimeter(format),'edge');}
  async function load(file,warning) {
    try {
      if (!file || file.size>1_000_000) throw new Error();
      const data=importPlateDocument(await file.text());
      const source=data.spec;
      edit({
        format:source.format,unit:source.concentrationUnit??'mM',positive:String(source.positiveWells??0),negative:String(source.negativeWells??0),
        channels:data.channels,partial:data.partial,overrides:data.overrides,dead:String(data.deadUl),
        heat:data.heat,palette:data.palette,mode:data.matrix?'matrix':'serial',matrix:data.matrix??defaultMatrix,
        rack:source.activePipettes,selection:firstWell,
      });
      onRestoreSpec(source);
    } catch { setIssue(warning); }
  }
  return { ...computed,editor,doc,edit,select,undo,fillRing,apply,load,issue,setIssue,
    formatChange:format=>edit({format,overrides:{},selection:firstWell}),
    canUndo:past.current.length>0, canRedo:future.current.length>0 };
}
