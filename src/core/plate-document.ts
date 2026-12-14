import { PIPETTES } from './bench';
import { planStudio, type SerialPlateSpec, type MatrixSpec, type WellOverrides } from './plate-studio';

interface PlateDocument {
  spec: SerialPlateSpec;
  matrix: MatrixSpec | null;
  overrides: WellOverrides;
  channels: 8 | 12;
  partial: boolean;
  deadUl: number;
  heat: 'role'|'A'|'B'|'volume'|'DMSO'|'channel';
  palette: 'viridis'|'cividis';
}
const schema = 'lab-calc/plate/v1';
const fields = 'well,role,concentration_A,concentration_B,unit,volume_ul,DMSO_pct,override,design';
const invalid = ():never => { throw new Error('Invalid plate document'); };

function validated(doc: PlateDocument) {
  const {spec,matrix,overrides,channels,partial,deadUl,heat,palette} = doc;
  if (!spec || ![96,384].includes(spec.format) || !['down','across'].includes(spec.direction) ||
      typeof partial !== 'boolean' || ![8,12].includes(channels) || !Number.isFinite(deadUl) || deadUl<0 ||
      !['role','A','B','volume','DMSO','channel'].includes(heat) || !['viridis','cividis'].includes(palette) ||
      !Array.isArray(spec.activePipettes) || spec.activePipettes.length>PIPETTES.length ||
      !spec.activePipettes.every(id=>PIPETTES.some(p=>p.id===id)) ||
      ![spec.stockConc,spec.steps,spec.factor,spec.replicates,spec.blankWells??0,spec.positiveWells??0,spec.negativeWells??0].every(Number.isFinite) ||
      !overrides || typeof overrides!=='object' || Array.isArray(overrides) ||
      (matrix!==null && (!matrix || typeof matrix !== 'object' || Array.isArray(matrix)))) invalid();
  const plate = planStudio(spec,matrix,overrides);
  const ids = new Set(plate.wells.map(w=>w.id));
  for (const [well,action] of Object.entries(overrides)) {
    if (!ids.has(well) || !['edge','blank','empty'].includes(action)) invalid();
  }
  return plate;
}

/** CSV keeps human-readable well rows. The final column holds a quoted design
 * in row one only, so re-import can validate every derived value before use. */
export function exportPlateDocument(doc:PlateDocument, kind:'csv'|'json') {
  const plate=validated(doc);
  const json=JSON.stringify({schema,doc});
  if (kind==='json') return json;
  const design = '"' + json.replaceAll('"','""') + '"';
  const lines=plate.wells.map((well,i)=>[
    well.id,well.role,well.conc??'',well.concB??'',plate.concentrationUnit,
    well.transfers.reduce((s,t)=>s+t.volumeUl,0),well.dmsoPct??'',doc.overrides[well.id]??'',i?'':design,
  ].join(','));
  return [fields,...lines].join('\r\n')+'\r\n';
}

export function importPlateDocument(source:string):PlateDocument {
  if (source.length>1_000_000) invalid();
  const normalized=source.trim().replace(/\r\n?/g,'\n');
  const csv=normalized.startsWith(fields+'\n');
  const row=normalized.split('\n',2)[1]??'';
  const quote=row.indexOf(',"');
  if (csv && (quote<0 || !row.endsWith('"'))) invalid();
  const json=csv ? row.slice(quote+2,-1).replaceAll('""','"') : normalized;
  const value=JSON.parse(json);
  if (value?.schema!==schema || !value.doc) invalid();
  if (csv) {
    if (exportPlateDocument(value.doc,'csv').trim().replaceAll('\r\n','\n')!==normalized) invalid();
  } else validated(value.doc);
  return value.doc;
}
