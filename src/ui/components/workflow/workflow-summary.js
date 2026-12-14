import { fmt, fmtSci } from '../../format.mjs';

export function formatStepSummary(stepEval, t) {
  const { type, output } = stepEval;
  if (!output) return [];
  switch (type) {
    case 'weigh':
      return [
        [t('workflow.out.massG'), `${fmtSci(output.massG, 3)} g`],
        ...(output.gravimetricAudit ? [[t('workflow.field.molarity'), fmtSci(output.molarity, 5) + ' mol/L']] : []),
        [t('workflow.out.molarMass'), `${fmt(output.molarMass, 2)} g/mol`],
        [t('workflow.out.moles'), `${fmtSci(output.moles, 3)} mol`],
        [t('workflow.out.finalVolumeMl'), `${fmtSci(output.finalVolumeMl, 3)} mL`],
      ];
    case 'dilute':
      return [
        [t('workflow.out.stockVolumeMl'), `${fmtSci(output.stockVolumeMl, 3)} mL`],
        [t('workflow.out.diluentVolumeMl'), `${fmtSci(output.diluentVolumeMl, 3)} mL`],
        [t('workflow.out.foldDilution'), `${fmt(output.foldDilution, 2)}×`],
      ];
    case 'buffer': {
      const items = [
        [t('workflow.out.ratio'), fmtSci(output.ratio, 3)],
      ];
      if (output.acidConc != null) {
        items.push([t('workflow.out.acidConc'), `${fmtSci(output.acidConc, 3)} mol/L`]);
        items.push([t('workflow.out.baseConc'), `${fmtSci(output.baseConc, 3)} mol/L`]);
      }
      if (output.volumeMl != null) {
        items.push([t('workflow.out.finalVolumeMl'), `${fmtSci(output.volumeMl, 3)} mL`]);
      }
      return items;
    }
    case 'series':
      return [
        [t('workflow.out.finalConc'), fmtSci(output.finalConc, 3)],
        [t('workflow.out.stepVolumeMl'), `${fmtSci(output.stepVolumeMl, 3)} mL`],
        [t('workflow.field.steps'), String(output.steps ?? '—')],
      ];
    case 'plate':
      return [
        [t('workflow.out.totalStockUl'), `${fmtSci(output.totalStockUl, 3)} µL`],
        [t('workflow.out.totalDiluentUl'), `${fmtSci(output.totalDiluentUl, 3)} µL`],
        [t('workflow.out.transferUl'), `${fmtSci(output.transferUl, 3)} µL`],
      ];
    case 'gel':
      return [
        [t('workflow.out.totalResolvingMl'), `${fmtSci(output.totalResolvingMl, 3)} mL`],
        [t('workflow.out.totalStackingMl'), `${fmtSci(output.totalStackingMl, 3)} mL`],
        [
          t('workflow.out.separationRange'),
          `${output.separationRange?.minKda ?? '—'}–${output.separationRange?.maxKda ?? '—'} kDa`,
        ],
      ];
    case 'gibson':
      return [
        [t('workflow.out.masterMixUl'), `${fmtSci(output.masterMixUl, 3)} µL`],
        [t('workflow.out.vectorVolUl'), `${fmtSci(output.vector?.volumeUl, 3)} µL`],
        [t('workflow.out.waterUl'), `${fmtSci(output.waterUl, 3)} µL`],
        [t('workflow.out.assembledLengthBp'), `${output.assembledLengthBp} bp`],
        [t('workflow.out.incubation'), `${output.incubationTempC} °C / ${output.incubationMin} min`],
      ];
    default:
      return [];
  }
}
