import { fmtSci } from './format.mjs';

export function gravimetricAuditLines(audit, locale) {
  if (!audit || !['lock-concentration', 'lock-volume'].includes(audit.retargetMode)) return [];
  const { planned, actual, massDeltaPct } = audit;
  const values = [...[planned, actual].flatMap((row) => [row?.massG, row?.molarity, row?.volumeMl]), massDeltaPct];
  if (!values.every(Number.isFinite)) return [];
  const row = (data) => `${fmtSci(data.massG, 6)} g · ${fmtSci(data.molarity, 6)} mol/L · ${fmtSci(data.volumeMl, 6)} mL`;
  const delta = `${massDeltaPct > 0 ? '+' : ''}${fmtSci(massDeltaPct, 4)}%`;
  const fixedConcentration = audit.retargetMode === 'lock-concentration';
  return locale === 'zh'
    ? [`计划 · ${row(planned)}`, `实称配液 · ${row(actual)}`, `质量偏差 ${delta} · ${fixedConcentration ? '锁定浓度' : '锁定体积'}`]
    : [`Planned · ${row(planned)}`, `From actual mass · ${row(actual)}`, `Mass deviation ${delta} · ${fixedConcentration ? 'fixed concentration' : 'fixed volume'}`];
}
