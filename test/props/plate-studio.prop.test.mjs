import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PIPETTES } from '../../src/core/bench';
import { exportPlateDocument, importPlateDocument } from '../../src/core/plate-document';
import { perimeter, planStudio, plateSupplies, buildMultichannelGuide, exportOpentronsPythonProtocol, exportOpentronsTransferCsv, generateSerialPlatePlan, quantizePipetteVolume } from '../../src/core/plate-studio';

const activePipettes = ['P2', 'P10', 'P20', 'P200', 'P1000'];
const spec = { format: 96, stockConc: 1000, factor: 10, steps: 5, replicates: 3, direction: 'across', wellVolumeUl: 100, blankWells: 1, overagePct: 10, activePipettes };
const steps = { P2: 0.02, P10: 0.1, P20: 0.2, P200: 1, P1000: 5 };

describe('plate studio properties', () => {
  it('conserves final volumes, dilution concentrations and source consumption in 500 layouts', () => {
    fc.assert(fc.property(fc.record({
      format: fc.constantFrom(96, 384), direction: fc.constantFrom('across', 'down'),
      factor: fc.integer({ min: 2, max: 20 }), wantedSteps: fc.nat(),
      replicates: fc.integer({ min: 1, max: 6 }), volume: fc.nat(), overagePct: fc.integer({ min: 0, max: 65 }),
    }), ({ format, direction, factor, wantedSteps, replicates, volume, overagePct }) => {
      const limit = format === 96 ? 300 : 80;
      const dimension = format === 96 ? (direction === 'across' ? 12 : 8) : (direction === 'across' ? 24 : 16);
      const wellVolumeUl = 1 + volume % limit;
      const count = 1 + wantedSteps % (dimension - 3);
      const plan = generateSerialPlatePlan({ ...spec, format, direction, factor, steps: count, replicates, wellVolumeUl, overagePct, positiveWells: 1, negativeWells: 1 });
      expect(plan.wells).toHaveLength(format);
      expect(new Set(plan.wells.map((well) => well.id)).size).toBe(format);
      expect(plan.wells.filter((well) => well.role !== 'empty')).toHaveLength((count + 3) * replicates);
      let net = 0;
      for (const well of plan.wells) {
        const nominal = well.stockUl + well.diluentUl;
        expect(nominal).toBe(well.role === 'empty' ? 0 : wellVolumeUl);
        expect(nominal).toBeLessThanOrEqual(limit);
        net += nominal;
        for (const step of well.transfers) {
          if (step.dial.outOfRange) continue;
          const range = PIPETTES.find((p) => p.id === step.dial.pipetteId);
          expect(step.dial.snappedUl).toBeGreaterThanOrEqual(range.minUl);
          expect(step.dial.snappedUl).toBeLessThanOrEqual(range.maxUl);
          const ticks = step.dial.snappedUl / steps[range.id];
          expect(Math.abs(ticks - Math.round(ticks))).toBeLessThan(1e-8);
        }
        if (well.role === 'sample') {
          const solute = well.transfers.reduce((sum, step) => sum + step.volumeUl * step.concentration, 0);
          expect(Math.abs(solute / nominal - well.conc)).toBeLessThan(1e-9);
        }
        if (well.manualExact) {
          expect(Math.abs(well.transfers.reduce((sum, step) => sum + step.dial.snappedUl, 0) - nominal)).toBeLessThan(1e-8);
        }
      }
      expect(Math.abs(plan.totalConsumptionUl - net * (1 + overagePct / 100))).toBeLessThan(1e-9);
      const csv = exportOpentronsTransferCsv(plan).trimEnd().split('\r\n');
      expect(csv.shift()).toBe('source_well,destination_well,transfer_volume_ul,reagent,concentration,unit');
      expect(csv).toHaveLength(plan.transfers.length);
      expect(csv.every((row) => Number(row.split(',')[2]) > 0)).toBe(true);
    }), { numRuns: 500 });
  }, 30_000);

  it('quantizes hand settings without crossing the instrument range', () => {
    expect(quantizePipetteVolume(18.37, activePipettes)).toMatchObject({ snappedUl: 18.4, pipetteId: 'P20', outOfRange: false });
    expect(quantizePipetteVolume(0.01, activePipettes)).toMatchObject({ snappedUl: null, outOfRange: true });
    expect(quantizePipetteVolume(0, [])).toMatchObject({ snappedUl: 0, outOfRange: false });
    expect(() => quantizePipetteVolume(NaN, activePipettes)).toThrow();
  });

  it('exports a bounded OT-2 script with declared source labware and validates invalid configurations', () => {
    const plan = generateSerialPlatePlan({ ...spec, format: 384, wellVolumeUl: 80, concentrationUnit: 'µM' });
    const python = exportOpentronsPythonProtocol(plan);
    expect(python).toContain('"apiLevel": "2.15"');
    expect(python).toContain('corning_384_wellplate_112ul_flat');
    expect(python).toContain('dilution_rack');
    expect(python).toContain('reset_tipracks()');
    expect(python).toContain('µM');
    expect(() => generateSerialPlatePlan({ ...spec, format: 384, wellVolumeUl: 80.01 })).toThrow('mustBeInRange');
    expect(() => generateSerialPlatePlan({ ...spec, steps: 12 })).toThrow('plateStudioCapacity');
    expect(() => generateSerialPlatePlan({ ...spec, factor: 1 })).toThrow('mustBeInRange');
    expect(() => exportOpentronsPythonProtocol(generateSerialPlatePlan({ ...spec, wellVolumeUl: 0.8 }))).toThrow('plateStudioRobotRange');
    expect(() => exportOpentronsPythonProtocol(generateSerialPlatePlan({ ...spec, overagePct: 10000 }))).toThrow('plateStudioRobotSource');
  });

  it('uses single channels for partial lanes and preserves every deliverable well', () => {
    const plan = generateSerialPlatePlan({ ...spec, format: 384, wellVolumeUl: 80, direction: 'down' });
    for (const channels of [8, 12]) {
      const guide = buildMultichannelGuide(plan, channels);
      expect(guide.every((group) => group.mode === 'single' && group.wells.length === 1)).toBe(true);
      expect(guide.flatMap((group) => group.wells).sort()).toEqual(plan.transfers.map((step) => step.destinationWell).sort());
    }
    const calibrated = buildMultichannelGuide(plan, 12, true);
    expect(calibrated[0]).toMatchObject({ mode: 'multi', wells: ['A1', 'A3'], nozzles: [1, 2] });
    expect(calibrated.flatMap((group) => group.wells).sort()).toEqual(plan.transfers.map((step) => step.destinationWell).sort());
  });
});

const axes = fc.constantFrom('linear','twofold','log');
const matrix = { stockA:10, stockB:10, maxPctA:11, maxPctB:7, dmsoPct:20, curveA:'linear',curveB:'linear' };

describe('orthogonal plate designs',()=>{
  it('conserves total volume and solvent, separates every edge and round-trips 500 designs', {timeout:30_000},()=>{
    fc.assert(fc.property(
      fc.constantFrom(96,384),fc.integer({min:1,max:80}),axes,axes,
      fc.integer({min:1,max:25}),fc.integer({min:1,max:25}),fc.integer({min:0,max:50}),fc.boolean(),
      (format,wellVolumeUl,curveA,curveB,maxPctA,maxPctB,extra,edge)=>{
        const dmsoPct=maxPctA+maxPctB+extra;
        const design={...matrix,curveA,curveB,maxPctA,maxPctB,dmsoPct};
        const serial={...spec,format,wellVolumeUl};
        const ids=perimeter(format);
        const overrides=edge?Object.fromEntries(ids.map(id=>[id,'edge'])):{};
        const plate=planStudio(serial,design,overrides);
        expect(new Set(ids).size).toBe(2*(plate.rows+plate.cols)-4);
        let mismatch=0,wrongRole=0;
        for(const w of plate.wells) {
          const outside=edge && (!w.row||!w.col||w.row===plate.rows-1||w.col===plate.cols-1);
          if(w.role!==(outside?'edge':'sample')) wrongRole++;
          let total=0,organic=0;
          for(const step of w.transfers) {
            total+=step.volumeUl;
            if(['A','B','DMSO'].includes(step.reagent)) organic+=step.volumeUl;
          }
          mismatch=Math.max(mismatch,Math.abs(total-wellVolumeUl),Math.abs(organic-(outside?0:dmsoPct*wellVolumeUl/100)));
        }
        expect(wrongRole).toBe(0);
        expect(mismatch).toBeLessThan(1e-9);
        expect(plateSupplies(plate,0).samples).toBe(format-(edge?ids.length:0));
        const doc={spec:serial,matrix:design,overrides,channels:8,partial:false,deadUl:7,heat:'A',palette:'viridis'};
        expect(importPlateDocument(exportPlateDocument(doc,'csv'))).toEqual(doc);
        expect(importPlateDocument(exportPlateDocument(doc,'json'))).toEqual(doc);
      }),{numRuns:500});
  });
  it('rejects impossible solvent budgets, damaged exports and out-of-bounds wells',()=>{
    expect(()=>planStudio(spec,{...matrix,dmsoPct:10})).toThrow();
    const doc={spec,matrix:null,overrides:{A2:'blank'},channels:12,partial:true,deadUl:7,heat:'role',palette:'cividis'};
    const text=exportPlateDocument(doc,'csv');
    expect(importPlateDocument(text)).toEqual(doc);
    expect(()=>importPlateDocument(text.replace('A1,sample','A1,blank'))).toThrow();
    expect(()=>exportPlateDocument({...doc,overrides:{A20:'blank'}},'csv')).toThrow();
  });
  it('exports Flex deck declarations and includes one tip per calibrated transfer',()=>{
    const plate=planStudio(spec,matrix);
    const supplies=plateSupplies(plate,20);
    expect(supplies.unavailable).toBe(0);
    expect(supplies.tips.reduce((n,row)=>n+row.count,0)).toBe(plate.transfers.length);
    const protocol=exportOpentronsPythonProtocol(plate,'Flex');
    expect(protocol).toContain('"robotType": "Flex"');
    expect(protocol).toContain('load_trash_bin');
    expect(protocol).toContain('flex_1channel_1000');
  });
});
