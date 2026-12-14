/**
 * Conservative pair screen inspired by NOAA CAMEO's reactive-group model.
 * No negative inference: absent rules, concentrations, pH, phases and ternary
 * interactions all require review of the actual product SDS (sections 7, 10).
 */
import { molarMass } from './formula';

const families = {
  acid: 'HCl H2SO4 HF HBr HI H3PO4 HNO3 HClO4 HCOOH CH3COOH C6H8O7 H2C2O4 盐酸 硫酸 硝酸 磷酸 醋酸',
  oxidizingAcid: 'HNO3 HClO4 H2CrO4 硝酸 高氯酸',
  bleach: 'NaClO NaOCl KOCl KClO Ca(ClO)2 Ca(OCl)2 bleach 次氯酸钠 漂白水',
  base: 'NaOH KOH LiOH Ba(OH)2 Ca(OH)2 氢氧化钠 氢氧化钾',
  ammonia: 'NH3 NH4OH NH3·H2O 氨水 ammonia',
  ammonium: 'NH4Cl NH4NO3 (NH4)2SO4 NH4HCO3 NH4F NH4Br NH4I NH4H2PO4 (NH4)2HPO4',
  cyanide: 'NaCN KCN Ca(CN)2 氰化钠 氰化钾',
  sulfide: 'Na2S NaHS K2S FeS ZnS (NH4)2S 硫化钠',
  azide: 'NaN3 KN3 LiN3 叠氮化钠',
  metal: 'Cu Pb Ag Hg CuSO4 CuCl2 AgNO3 HgCl2 Pb(NO3)2 Hg(NO3)2 Ag2O 铜 银 铅',
  reactive: 'K Na Li Ca NaH KH LiAlH4 CaC2',
  water: 'H2O water 水',
  peroxide: 'H2O2 Na2O2 K2O2 过氧化氢 双氧水',
  oxidant: 'KMnO4 K2Cr2O7 KClO3 NaClO3 KClO4 KIO3 K2S2O8 Na2S2O8 CrO3 H2O2 HNO3 HClO4 NaClO NaOCl',
  reducer: 'NaBH4 LiAlH4 Na2S2O3 Na2SO3 NaHSO3 Na2S2O4 Zn Al Fe SnCl2',
  combustible: 'EtOH MeOH IPA Et2O C2H5OH C2H6O CH3OH C3H8O C6H6 C7H8 C6H14 CH3CN C2H3N THF DMSO C2H6OS DMF CH3COCH3 C3H6O ethanol methanol acetone 乙醇 甲醇 乙醚 丙酮 酒精',
  halogenated: 'CHCl3 CH2Cl2 CCl4 DCM 氯仿 chloroform 二氯甲烷',
  ketone: 'CH3COCH3 C3H6O acetone 丙酮',
  amine: 'C5H5N C6H5NH2 Et3N C6H15N CH3NH2 Tris C4H11NO3 苯胺',
  carbonate: 'NaHCO3 Na2CO3 KHCO3 K2CO3 CaCO3 MgCO3 NH4HCO3',
  nitrite: 'NaNO2 KNO2 亚硝酸钠',
  sulfite: 'Na2SO3 K2SO3 Na2S2O5 NaHSO3 Na2S2O3',
  monomer: 'styrene 苯乙烯 MMA 甲基丙烯酸甲酯 acrylicacid 丙烯酸',
  chloride: 'HCl NaCl KCl NH4Cl 盐酸 氯化钠',
};
type Group = keyof typeof families;
type Risk = 'gas' | 'chlorine' | 'hcn' | 'h2s' | 'nox' | 'heat' | 'pressure' | 'fire' | 'explosion' | 'polymerization';
const rules: [Group, Group, Risk][] = [
  ['bleach','acid','chlorine'], ['bleach','ammonia','gas'], ['bleach','amine','gas'], ['bleach','ammonium','gas'],
  ['acid','cyanide','hcn'], ['acid','sulfide','h2s'], ['acid','nitrite','nox'], ['acid','sulfite','gas'],
  ['acid','azide','gas'], ['metal','azide','explosion'], ['acid','base','heat'], ['acid','carbonate','pressure'],
  ['ammonium','base','gas'], ['reactive','water','fire'], ['reactive','acid','fire'], ['reactive','combustible','fire'],
  ['halogenated','base','heat'], ['halogenated','ketone','heat'], ['halogenated','reactive','explosion'],
  ['oxidizingAcid','combustible','fire'], ['oxidizingAcid','chloride','gas'], ['oxidizingAcid','amine','fire'],
  ['oxidant','reducer','fire'], ['oxidant','combustible','fire'], ['oxidant','monomer','polymerization'],
  ['peroxide','ketone','explosion'], ['peroxide','metal','pressure'], ['acid','monomer','polymerization'],
];
const groups = new Map<string, Group[]>();
for (const key of Object.keys(families) as Group[]) {
  for (const name of families[key].split(' ')) groups.set(name, [...groups.get(name) ?? [], key]);
}
const symbols = {
  gas:'GHS06', chlorine:'GHS06', hcn:'GHS06', h2s:'GHS06', nox:'GHS06', heat:'GHS05',
  pressure:'GHS07', fire:'GHS02', explosion:'GHS01', polymerization:'GHS07',
} as const;
function family(name: string) {
  const key = name.normalize('NFKC').trim().replace(/\s+/g, '').replace(/[·.]\d*H2O$/u, '');
  return groups.get(key) ?? groups.get(key.toLowerCase()) ?? [];
}
export function assessMixtureSafety(reagents: readonly string[]) {
  const byGroup = new Map<Group, Set<string>>();
  for (const reagent of reagents) {
    if (typeof reagent !== 'string' || reagent.length > 160) continue;
    for (const group of family(reagent)) {
      if (!byGroup.has(group)) byGroup.set(group, new Set());
      byGroup.get(group)!.add(reagent.trim());
    }
  }
  const warnings = new Map<string,{pair:string[]; risk:Risk; ghs:string; severity:'danger'|'caution'}>();
  for (const [a,b,risk] of rules) {
    for (const left of byGroup.get(a) ?? []) for (const right of byGroup.get(b) ?? []) {
      if (left === right) continue;
      const pair = [left,right].sort();
      warnings.set(JSON.stringify([pair,risk]), {pair,risk,ghs:symbols[risk],severity:risk === 'pressure' ? 'caution' : 'danger'});
      if (warnings.size >= 100) return [...warnings.values()];
    }
  }
  return [...warnings.values()].sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b),'en'));
}

// 20 °C, 1 atm. Selected numeric observations from the 20 °C column of
// https://en.wikipedia.org/wiki/Solubility_table (g per 100 mL of WATER).
// Comparing with final volume gives a screening threshold, never proof of solubility.
const water20 = new Map(Object.entries({
  AlCl3:45.8, AlF3:0.67, 'Al(NO3)3':73.9, 'Al2(SO4)3':36.4,
  NH4C2H3O2:143, NH4HCO3:21.7, NH4Br:76.4, NH4Cl:37.2, NH4H2PO4:37.4, NH4F:80.8,
  '(NH4)2HPO4':68.9, NH4I:172, '(NH4)2SO4':75.4, NH4SCN:170,
  BaBr2:104, BaCl2:35.8, BaF2:0.16, H3BO3:4.95, CsCl:187,
  'Ca(C2H3O2)2':34.7, CaCl2:74.5, 'Ca(H2PO4)2':1.8, CaHPO4:0.004303, 'Ca(OH)2':0.173,
  'Ca(NO3)2':121.2, 'Ca3(PO4)2':0.002, C6H8O7:59.2, CoCl2:52.9, CoSO4:36.1,
  CuCl:0.0099, CuBr2:126, CuCl2:73, 'Cu(NO3)2':125, FeCl2:62.5, FeSO4:28.8,
  Li2CO3:1.33, LiCl:83.5, LiF:0.127, LiOH:12.8, LiNO3:70.1, Li2SO4:34.8,
  MgBr2:101, MgCO3:0.039, MgCl2:54.6, MgF2:0.007325, 'Mg(NO3)2':69.5, MgSO4:35.1,
  MnCl2:73.9, MnSO4:62.9, NiCl2:66.8, KC2H3O2:256, KBr:65.3, K2CO3:111, KCl:34.2,
  KH2PO4:22.6, KF:94.9, K2HPO4:150, KOH:112, KI:144, KNO3:31.6, K3PO4:92.3, K2SO4:11.1,
  AgNO3:216, NaC2H3O2:46.4, NaBr:90.8, Na2CO3:21.5, NaCl:35.89, NaF:4.06, NaHCO3:9.6,
  NaOH:109, NaI:178, NaNO3:87.6, NaH2PO4:86.9, Na2HPO4:7.7, Na3PO4:12.1,
  Na2SO4:19.5, Na2SO3:27, Na2S2O3:73, SrCl2:52.9, ZnCl2:395, ZnSO4:53.8,
}));

export function physicalGuards(formula: string, massMg: number, volumeMl: number) {
  const limit = water20.get(formula);
  const small = massMg > 0 && massMg < 5;
  const near = limit != null && volumeMl > 0 && massMg / volumeMl >= 9 * limit;
  let source = '';
  if (small && volumeMl > 0 && limit && !near && massMg / volumeMl < 0.9 * limit && Number.isFinite(volumeMl)) {
    try {
      const molarity = massMg / volumeMl / molarMass(formula);
      const batch = Math.max(1, Math.ceil(5 / massMg));
      if (Number.isFinite(batch * volumeMl) && molarity > 0)
        source = 'target = '+molarity+' M\nstock = target * 10\nweigh('+formula+', stock, '+(volumeMl * batch)+' mL) to mg\ndilute(stock -> target, '+volumeMl+' mL) to mL';
    } catch { /* unknown identity: no automated recommendation */ }
  }
  return {limit,small,near,source};
}
