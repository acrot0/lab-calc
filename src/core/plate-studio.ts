import type { PlateDirection } from './aqueous';
import { PIPETTES } from './bench';
import { fail, requireFinite, requireInteger, requireNonNegative, requirePositive, requireRange } from './errors';

export type PipetteId = 'P2' | 'P10' | 'P20' | 'P100' | 'P200' | 'P1000' | 'P5000';
export type PlateFormat = 96 | 384;
type Reagent = 'A' | 'B' | 'DMSO' | 'water' | 'stock' | 'diluent' | 'positive' | 'negative' | `stock-dilution-${number}`;
type Role = 'edge' | 'sample' | 'blank' | 'positive' | 'negative' | 'empty';
const DIAL_STEP: Readonly<Record<PipetteId, number>> = { P2: 0.02, P10: 0.1, P20: 0.2, P100: 0.1, P200: 1, P1000: 5, P5000: 5 };
const clean = (value: number) => Number(value.toFixed(9));

interface DialSetting {
  snappedUl: number | null;
  pipetteId: PipetteId | null;
  relativeErrorPct: number | null;
  outOfRange: boolean;
}

/** @internal Plate Studio's conservative dial steps, with the existing pipette rack limits. */
export function quantizePipetteVolume(targetUl: number, activePipettes: readonly string[]): DialSetting {
  requireNonNegative(targetUl, 'targetUl');
  if (targetUl === 0) return { snappedUl: 0, pipetteId: null, relativeErrorPct: 0, outOfRange: false };
  let best: { snappedUl: number; pipetteId: PipetteId; error: number } | undefined;
  for (const pipette of PIPETTES) {
    if (!activePipettes.includes(pipette.id) || targetUl < pipette.minUl || targetUl > pipette.maxUl) continue;
    const pipetteId = pipette.id as PipetteId;
    const step = DIAL_STEP[pipetteId];
    const snappedUl = clean(Math.round(targetUl / step) * step);
    const error = Math.abs(snappedUl - targetUl);
    if (snappedUl >= pipette.minUl && snappedUl <= pipette.maxUl && (!best || error < best.error - 1e-10)) {
      best = { snappedUl, pipetteId, error };
    }
  }
  return best
    ? { snappedUl: best.snappedUl, pipetteId: best.pipetteId, relativeErrorPct: (best.snappedUl - targetUl) / targetUl * 100, outOfRange: false }
    : { snappedUl: null, pipetteId: null, relativeErrorPct: null, outOfRange: true };
}

export interface SerialPlateSpec {
  readonly format: PlateFormat;
  readonly stockConc: number;
  readonly factor: number;
  readonly steps: number;
  readonly wellVolumeUl: number;
  readonly replicates: number;
  readonly blankWells?: number;
  readonly positiveWells?: number;
  readonly negativeWells?: number;
  readonly direction: PlateDirection;
  readonly overagePct: number;
  readonly activePipettes: readonly string[];
  readonly concentrationUnit?: 'M' | 'mM' | 'µM' | 'mg/mL';
}

interface Transfer {
  readonly sourceWell: string;
  readonly sourceDeck: 'reservoir' | 'dilution_rack';
  readonly destinationWell: string;
  readonly volumeUl: number;
  readonly reagent: Reagent;
  readonly concentration: number;
  readonly dial: ReturnType<typeof quantizePipetteVolume>;
}

interface PlannedWell {
  readonly id: string;
  readonly row: number;
  readonly col: number;
  readonly role: Role;
  readonly stepIndex: number | null;
  readonly conc: number | null;
  readonly concB?: number;
  readonly dmsoPct?: number;
  readonly stockUl: number;
  readonly diluentUl: number;
  readonly manualExact: boolean;
  readonly transfers: readonly Transfer[];
}

function dialPair(stockUl: number, diluentUl: number, active: readonly string[]) {
  const stock = quantizePipetteVolume(stockUl, active);
  const diluent = quantizePipetteVolume(diluentUl, active);
  const volume = stockUl + diluentUl;
  const fixedTotal = (s: typeof stock, d: typeof diluent) =>
    s.snappedUl !== null && d.snappedUl !== null && Math.abs(s.snappedUl + d.snappedUl - volume) < 1e-8;
  if (fixedTotal(stock, diluent)) return { stock, diluent, exact: true };
  const adjusted = (value: number | null, fallback: typeof stock) =>
    value === null || value <= 0 ? fallback : quantizePipetteVolume(clean(value), active);
  const second = adjusted(stock.snappedUl === null ? null : volume - stock.snappedUl, diluent);
  const first = adjusted(diluent.snappedUl === null ? null : volume - diluent.snappedUl, stock);
  if (stockUl > 0 && diluentUl > 0 && fixedTotal(stock, second)) {
    return { stock, diluent: { ...second, relativeErrorPct: (second.snappedUl! - diluentUl) / diluentUl * 100 }, exact: true };
  }
  if (stockUl > 0 && diluentUl > 0 && fixedTotal(first, diluent)) {
    return { stock: { ...first, relativeErrorPct: (first.snappedUl! - stockUl) / stockUl * 100 }, diluent, exact: true };
  }
  return { stock, diluent, exact: false };
}

/**
 * Direct-to-well ladder. Very dilute targets use declared, pre-diluted sources
 * so every well keeps its final volume without serial carryover or discards.
 */
/** @internal */
export function generateSerialPlatePlan(spec: SerialPlateSpec) {
  const { format, stockConc, factor, steps, wellVolumeUl, replicates, blankWells = 0,
    positiveWells = 0, negativeWells = 0, direction, overagePct, activePipettes, concentrationUnit = 'mM' } = spec;
  if (format !== 96 && format !== 384) fail('equalizerInvalidPlateFormat', { plateFormat: format });
  if (direction !== 'across' && direction !== 'down') fail('unknownKind', { kind: direction, allowed: 'across, down' });
  if (!['M', 'mM', 'µM', 'mg/mL'].includes(concentrationUnit)) fail('unknownKind', { kind: concentrationUnit, allowed: 'M, mM, µM, mg/mL' });
  const rows = format === 96 ? 8 : 16, cols = format === 96 ? 12 : 24;
  requirePositive(stockConc, 'stockConc');
  requireRange(factor, 'factor', 1, Infinity, { minInclusive: false });
  requireRange(wellVolumeUl, 'wellVolumeUl', 0, format === 96 ? 300 : 80, { minInclusive: false });
  requireNonNegative(overagePct, 'overagePct');
  for (const [key, value] of Object.entries({ steps, replicates, blankWells, positiveWells, negativeWells })) {
    requireInteger(value, key);
    requireNonNegative(value, key);
  }
  requireRange(replicates, 'replicates', 1, 6);
  requirePositive(steps, 'steps');
  const lastPosition = steps + blankWells + positiveWells + negativeWells;
  if (lastPosition > (direction === 'across' ? cols : rows)) {
    fail('plateStudioCapacity', { count: lastPosition, max: direction === 'across' ? cols : rows });
  }

  const activeRanges = PIPETTES.filter(({ id }) => activePipettes.includes(id));
  const minDial = activeRanges.length ? activeRanges.reduce((min, { minUl }) => Math.min(min, minUl), Infinity) : 1;
  const levels = Array.from({ length: steps }, (_, i) => {
    const conc = stockConc / (factor ** i);
    requirePositive(conc, 'stockConc');
    const idealStock = wellVolumeUl / (factor ** i);
    // Prepared sources keep tiny transfers away from handheld and OT-2 lower limits.
    const useDiluted = idealStock < Math.max(1, minDial) && i > 0 && wellVolumeUl >= 2;
    const stockUl = useDiluted ? wellVolumeUl / 2 : idealStock;
    return { conc, stockUl, useDiluted };
  });
  const wells: PlannedWell[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const id = String.fromCharCode(65 + row) + (col + 1);
      const step = direction === 'across' ? col : row;
      const lane = direction === 'across' ? row : col;
      const role: Role = lane >= replicates || step >= lastPosition ? 'empty' : step < steps ? 'sample'
        : step < steps + blankWells ? 'blank' : step < steps + blankWells + positiveWells ? 'positive' : 'negative';
      const level = role === 'sample' ? levels[step]! : null;
      const stockUl = level?.stockUl ?? (role === 'positive' || role === 'negative' ? wellVolumeUl : 0);
      const diluentUl = role === 'empty' ? 0 : wellVolumeUl - stockUl;
      const conc = level?.conc ?? (role === 'positive' ? stockConc : role === 'empty' ? null : 0);
      const dial = dialPair(stockUl, diluentUl, activePipettes);
      const transfers: Transfer[] = [];
      if (stockUl > 0) {
        const staged = Boolean(level?.useDiluted);
        const reagent: Reagent = role === 'positive' || role === 'negative' ? role : staged ? `stock-dilution-${step + 1}` : 'stock';
        const well = staged ? String.fromCharCode(65 + Math.floor(step / 6)) + (step % 6 + 1)
          : role === 'positive' ? 'A3' : role === 'negative' ? 'A4' : 'A1';
        transfers.push({ sourceWell: well, sourceDeck: staged ? 'dilution_rack' : 'reservoir', destinationWell: id,
          volumeUl: stockUl, reagent, concentration: staged ? level!.conc * 2 : role === 'negative' ? 0 : stockConc, dial: dial.stock });
      }
      if (diluentUl > 0) transfers.push({ sourceWell: 'A2', sourceDeck: 'reservoir', destinationWell: id,
        volumeUl: diluentUl, reagent: 'diluent', concentration: 0, dial: dial.diluent });
      wells.push({ id, row, col, role, stepIndex: level ? step : null, conc, stockUl, diluentUl, manualExact: dial.exact, transfers });
    }
  }
  return finalize({ format, rows, cols, steps, direction, replicates, wellVolumeUl, overagePct, concentrationUnit }, wells);
}

interface PlateHeader {
  format: PlateFormat;
  rows: number;
  cols: number;
  steps: number;
  direction: PlateDirection;
  replicates: number;
  wellVolumeUl: number;
  overagePct: number;
  concentrationUnit: NonNullable<SerialPlateSpec['concentrationUnit']>;
}

function finalize(header: PlateHeader,wells: PlannedWell[]) {
  const reserve = 1 + header.overagePct/100;
  const transfers = wells.flatMap((well) => well.transfers);
  const budget = new Map<Reagent, { sourceWell: string; sourceDeck: Transfer['sourceDeck']; concentration: number; volumeUl: number }>();
  for (const { sourceWell, sourceDeck, reagent, concentration, volumeUl } of transfers) {
    const source = budget.get(reagent);
    if (source) source.volumeUl += volumeUl;
    else budget.set(reagent, { sourceWell, sourceDeck, concentration, volumeUl });
  }
  const sources = [...budget].map(([reagent, source]) => ({ ...source, reagent, volumeUl: source.volumeUl * reserve }));
  const totalConsumptionUl = sources.reduce((sum, item) => sum + item.volumeUl, 0);
  requireFinite(totalConsumptionUl, 'wellVolumeUl');
  return { ...header, wells, transfers, sources, totalConsumptionUl };
}

type PlatePlan = ReturnType<typeof generateSerialPlatePlan>;

export function exportOpentronsTransferCsv(plan: PlatePlan): string {
  const rows = plan.transfers.map((step) => [
    step.sourceWell, step.destinationWell, step.volumeUl, step.reagent, step.concentration, plan.concentrationUnit,
  ].join(','));
  return ['source_well,destination_well,transfer_volume_ul,reagent,concentration,unit', ...rows].join('\r\n') + '\r\n';
}

export function exportOpentronsPythonProtocol(plan: PlatePlan, robot: 'OT-2' | 'Flex' = 'OT-2'): string {
  if (!plan.transfers.length) fail('mustBePositive', {name:'steps'});
  const flex = robot === 'Flex';
  const incompatible = plan.transfers.find(({ volumeUl }) => volumeUl < 1 || volumeUl > 300);
  if (incompatible) fail('plateStudioRobotRange', { well: incompatible.destinationWell, volume: incompatible.volumeUl });
  const crowded = plan.sources.find(({ sourceDeck, volumeUl }) => volumeUl > (sourceDeck === 'reservoir' ? 14_000 : 1_800));
  if (crowded) fail('plateStudioRobotSource', { well: crowded.sourceWell });
  const plate = plan.format === 96 ? 'corning_96_wellplate_360ul_flat' : 'corning_384_wellplate_112ul_flat';
  const protocolSteps = plan.transfers.map((step) => JSON.stringify([
    step.sourceDeck, step.sourceWell, step.destinationWell, step.volumeUl,
  ]));
  const deckNotes = plan.sources.map((source) => JSON.stringify(
    `${source.sourceDeck} ${source.sourceWell}: ${source.reagent}, ${source.concentration} ${plan.concentrationUnit}, load ${Math.ceil(source.volumeUl)} uL plus labware dead volume.`,
  ));
  return `from opentrons import protocol_api

metadata = {"protocolName": "Lab Calc plate transfer map"}
requirements = {"robotType": "${robot}", "apiLevel": "${flex ? '2.16' : '2.15'}"}
TRANSFERS = [
    ${protocolSteps.join(',\n    ')},
]
SOURCES = [
    ${deckNotes.join(',\n    ')},
]


def run(protocol: protocol_api.ProtocolContext):
    reservoir = protocol.load_labware("nest_12_reservoir_15ml", "${flex ? 'D1' : '1'}")
    dilution_rack = protocol.load_labware("opentrons_24_tuberack_nest_2ml_snapcap", "${flex ? 'D2' : '2'}")
    destination = protocol.load_labware("${plate}", "${flex ? 'D3' : '3'}")
    ${flex ? 'protocol.load_trash_bin("A3")\n    ' : ''}tips20 = protocol.load_labware("${flex ? 'opentrons_flex_96_tiprack_50ul' : 'opentrons_96_tiprack_20ul'}", "${flex ? 'C1' : '4'}")
    tips300 = protocol.load_labware("${flex ? 'opentrons_flex_96_tiprack_1000ul' : 'opentrons_96_tiprack_300ul'}", "${flex ? 'C2' : '5'}")
    p20 = protocol.load_instrument("${flex ? 'flex_1channel_50' : 'p20_single_gen2'}", "left", tip_racks=[tips20])
    p300 = protocol.load_instrument("${flex ? 'flex_1channel_1000' : 'p300_single_gen2'}", "right", tip_racks=[tips300])
    sources = {"reservoir": reservoir, "dilution_rack": dilution_rack}
    used = {"${flex ? 50 : 20}": 0, "${flex ? 1000 : 300}": 0}
    for instruction in SOURCES:
        protocol.comment(instruction)
    protocol.pause("Verify labware, source concentrations, dead volume and loaded tips.")
    for deck, start, end, volume in TRANSFERS:
        size = "${flex ? 50 : 20}" if volume <= ${flex ? 50 : 20} else "${flex ? 1000 : 300}"
        pipette = p20 if size == "${flex ? 50 : 20}" else p300
        if used[size] == 96:
            protocol.pause("Replace the " + size + " uL tip rack.")
            pipette.reset_tipracks()
            used[size] = 0
        pipette.transfer(volume, sources[deck][start], destination[end], new_tip="always")
        used[size] += 1
`;
}

export function buildMultichannelGuide(plan: PlatePlan, channels: 8 | 12, allowPartial = false) {
  type Group = { wells: string[]; nozzles: number[]; volumeUl: number; reagent: Reagent; sourceWell: string; sourceDeck: Transfer['sourceDeck']; mode: 'single' | 'multi' };
  const groups = new Map<string, Group>();
  const stride = plan.format === 384 ? 2 : 1;
  for (const well of plan.wells) {
    if (!well.manualExact) continue;
    const axis = channels === 8 ? well.col : well.row;
    const position = channels === 8 ? well.row : well.col;
    const segment = `${Math.floor(position / (channels * stride))}:${position % stride}`;
    for (const step of well.transfers) {
      if (!step.dial.snappedUl) continue;
      const key = JSON.stringify([axis, segment, step.reagent, step.dial.snappedUl]);
      const group: Group = groups.get(key) ?? { wells: [], nozzles: [], volumeUl: step.dial.snappedUl, reagent: step.reagent, sourceWell: step.sourceWell, sourceDeck: step.sourceDeck, mode: 'single' };
      group.wells.push(well.id);
      group.nozzles.push(Math.floor(position / stride) % channels + 1);
      if (group.wells.length === channels || (allowPartial && group.wells.length > 1)) group.mode = 'multi';
      groups.set(key, group);
    }
  }
  return [...groups.values()].flatMap((group) => group.mode === 'multi' ? [group] : group.wells.map((id) => ({ ...group, wells: [id], nozzles: [1] })));
}

type Curve = 'linear' | 'twofold' | 'log';
export interface MatrixSpec {
  stockA: number;
  stockB: number;
  maxPctA: number;
  maxPctB: number;
  curveA: Curve;
  curveB: Curve;
  dmsoPct: number;
}
export type WellOverrides = Record<string,'empty'|'edge'|'blank'>;

export function perimeter(format: PlateFormat) {
  const rows = format === 96 ? 8 : 16;
  const cols = format / rows;
  return Array.from({length:format},(_,i)=>{
    const r = Math.floor(i/cols), c = i%cols;
    return !r || !c || r===rows-1 || c===cols-1 ? String.fromCharCode(65+r)+(c+1) : null;
  }).filter((id):id is string => id!==null);
}

function fraction(curve:Curve, index:number, n:number) {
  switch(curve) {
    case 'linear': return (n-1-index)/(n-1);
    case 'twofold': return 2 ** -index;
    case 'log': return 10 ** (-2*index/(n-1));
    default: fail('unknownKind',{kind:curve,allowed:'linear, twofold, log'});
  }
}

/**
 * A and B are both dissolved in neat DMSO. The liquid balance uses additive
 * nominal volumes. An edge well is water-only and outside the sample budget.
 * All amounts are derived from the design, never executed from imported rows.
 */
export function planStudio(spec: SerialPlateSpec, matrix: MatrixSpec | null, overrides: WellOverrides = {}) {
  const base = generateSerialPlatePlan(matrix
    ? {...spec, stockConc:1, factor:2, steps:1, direction:'across', replicates:1, positiveWells:0, negativeWells:0, blankWells:0}
    : spec);
  if (!matrix && !Object.keys(overrides).length) return base;
  const {format,rows,cols,wellVolumeUl:V,overagePct,concentrationUnit} = base;
  const {stockA,stockB,maxPctA,maxPctB,curveA,curveB,dmsoPct} = matrix ?? {
    stockA:0,stockB:0,maxPctA:0,maxPctB:0,curveA:'linear',curveB:'linear',dmsoPct:0,
  };
  if (matrix) {
    requirePositive(stockA,'stockConc'); requirePositive(stockB,'stockConc');
    requireRange(maxPctA,'concentration',0,100); requireRange(maxPctB,'concentration',0,100-maxPctA);
    requireRange(dmsoPct,'concentration',maxPctA+maxPctB,100);
  }
  const wells = base.wells.map((original):PlannedWell=>{
    const {id,row,col} = original;
    const edit = overrides[id];
    if (!matrix && !edit) return original;
    const role = edit ?? 'sample';
    const transfers:Transfer[]=[];
    const add = (reagent:Reagent, sourceWell:string, volumeUl:number, concentration=0) => {
      if (volumeUl>0) transfers.push({sourceWell,sourceDeck:'reservoir',destinationWell:id,volumeUl,
        reagent,concentration,dial:quantizePipetteVolume(volumeUl,spec.activePipettes)});
    };
    const sample = role === 'sample';
    const a = sample ? V*(maxPctA/100)*fraction(curveA,col,cols) : 0;
    const b = sample ? V*(maxPctB/100)*fraction(curveB,row,rows) : 0;
    const solvent = sample || role==='blank' ? V*(dmsoPct/100) : 0;
    const diluentUl = role==='empty' ? 0 : V-solvent;
    add('A','A1',a,stockA);
    add('B','A3',b,stockB);
    const balance = solvent-(a+b);
    if (balance>1e-12) add('DMSO','A4',balance);
    add(role==='edge'?'water':'diluent',role==='edge'?'A5':'A2',diluentUl);
    const manualExact = transfers.every(s=>s.dial.snappedUl!=null && Math.abs(s.dial.snappedUl-s.volumeUl)<1e-10);
    return {id,row,col,role,stepIndex:null,conc:sample ? stockA*(a/V) : role==='blank' ? 0 : null,
      concB:stockB*(b/V),dmsoPct:solvent/V*100,stockUl:a+b,diluentUl,manualExact,transfers};
  });
  return finalize({format,rows,cols,wellVolumeUl:V,overagePct,concentrationUnit,
    direction:base.direction,steps:matrix?cols:base.steps,replicates:matrix?rows:base.replicates},wells);
}

export function plateSupplies(plan:PlatePlan, deadUl:number) {
  requireNonNegative(deadUl,'wellVolumeUl');
  const tips = new Map<string,number>();
  let unavailable=0, maxError=0;
  for (const {dial} of plan.transfers) {
    if (dial.pipetteId) {
      tips.set(dial.pipetteId,(tips.get(dial.pipetteId) ?? 0)+1);
      maxError=Math.max(maxError,Math.abs(dial.relativeErrorPct ?? 0));
    } else unavailable++;
  }
  return {
    tips:[...tips].map(([pipette,count])=>({pipette,count,boxes:Math.ceil(count/96),left:(96-count%96)%96})),
    sources:plan.sources.map(source=>{
      const loadUl = source.volumeUl+(source.sourceDeck==='reservoir'?deadUl:0);
      return {...source,loadUl,over:loadUl>(source.sourceDeck==='reservoir'?15000:2000)};
    }),
    samples:plan.wells.filter(w=>w.role==='sample').length,
    unavailable,maxError,
  };
}
