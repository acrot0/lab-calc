import { STANDARD_RECIPES } from './aqueous';
import type { LabPackPayload, PlateTemplate, WorkflowDraft } from './labpack';
import type { RecipeComponent, SavedBenchRecipe } from './recipes';

const labRecipe = (id: string, name: string, components: RecipeComponent[]): SavedBenchRecipe =>
  ({ id, type: 'mixture', name, components });
const stock = (name: string, source: number, target: number): RecipeComponent => ({ name, basis: 'stock', stock: source, value: target });
const molar = (name: string, formula: string, value: number): RecipeComponent => ({ name, basis: 'molar', formula, value });
const liquid = (name: string, value: number): RecipeComponent => ({ name, basis: 'vv', value });
function standard(id: string, name: string): SavedBenchRecipe {
  const source = STANDARD_RECIPES.find((recipe) => recipe.id === id);
  if (!source) throw new Error('Missing standard recipe: ' + id);
  return labRecipe('official-' + id, name, source.ingredients.map(({ name: label, amountPerL, unit }) =>
    unit === 'g' ? { name: label, basis: 'mass', value: amountPerL } : liquid(label, amountPerL / 10)));
}

const plate = (id: string, name: string, factor: number, steps: number): PlateTemplate => ({
  id, name, type: 'plate-template', format: 96, direction: 'across', stockConc: 1,
  wellVolumeUl: 100, factor, steps, replicates: 3, blankWells: 1, overagePct: 10,
});
const dilution = (id: string, name: string, factor: number): WorkflowDraft => ({
  id, name, scaleFactor: 1, steps: [
    { id: 'standards', type: 'series', inputs: { startConc: 1, factor, steps: 6, stepVolumeMl: 1 } },
  ],
});
const pack = (fields: Omit<LabPackPayload, 'schema' | 'author' | 'createdAt'>): LabPackPayload => ({
  ...fields, schema: 'lab-calc-pack/v1', author: 'Lab Calc', createdAt: '2026-12-10T00:00:00.000Z',
});

export const OFFICIAL_PACKS = [
  pack({
    id: 'official-qpcr', name: 'qPCR / RT-qPCR standards',
    description: 'Commercial mix dilution and a tenfold plate layout for synthetic, non-infectious calibration standards.',
    recipes: [
      labRecipe('official-qpcr-sybr', 'SYBR commercial mix 2× to 1×', [stock('Commercial SYBR 2× mix', 2, 1)]),
      labRecipe('official-qpcr-probe', 'Probe commercial mix 2× to 1×', [stock('Commercial probe 2× mix', 2, 1)]),
    ],
    workflows: [dilution('official-qpcr-standard', 'Synthetic qPCR standard dilution', 10)],
    plateTemplates: [plate('official-qpcr-96', 'qPCR 10× standards and blanks', 10, 6)],
    references: ['MIQE guidelines · https://doi.org/10.1373/clinchem.2008.112797'],
  }),
  pack({
    id: 'official-western', name: 'Western Blot buffers',
    description: 'Electrophoresis, transfer and wash buffer calculations for routine purified protein analysis.',
    recipes: [
      standard('sds_page_10x', '10× Tris-Glycine-SDS'),
      standard('ripa_1x', 'RIPA 1×'),
      labRecipe('official-western-transfer', 'Tris-Glycine transfer buffer', [
        molar('Tris base', 'C4H11NO3', 0.025), molar('Glycine', 'C2H5NO2', 0.192), liquid('Methanol', 20),
      ]),
      labRecipe('official-western-tbst', 'TBS with Tween 20', [
        stock('10× TBS', 10, 1), liquid('Tween 20', 0.1),
      ]),
    ],
    workflows: [{ id: 'official-western-gel', name: 'SDS-PAGE gel volume planning', scaleFactor: 1, steps: [
      { id: 'gel', type: 'gel', inputs: { resolvingPct: 10, resolvingVolumeMl: 5, stackingPct: 4, stackingVolumeMl: 2, gelCount: 1, acrylamideStockPct: 30 } },
    ] }],
    references: ['Laemmli, Nature (1970) · https://doi.org/10.1038/227680a0'],
  }),
  pack({
    id: 'official-elisa', name: 'ELISA standards and buffers',
    description: 'A 96-well layout for 4PL calibration and reusable generic buffer calculations for commercial standards.',
    recipes: [
      labRecipe('official-elisa-coating', 'Carbonate-bicarbonate coating buffer', [
        molar('Sodium carbonate', 'Na2CO3', 0.015), molar('Sodium bicarbonate', 'NaHCO3', 0.035),
      ]),
      labRecipe('official-elisa-wash', 'PBS with Tween 20', [stock('10× PBS', 10, 1), liquid('Tween 20', 0.05)]),
      labRecipe('official-elisa-block', 'PBS with 1% BSA', [stock('10× PBS', 10, 1), { name: 'BSA', basis: 'wv', value: 1 }]),
    ],
    workflows: [dilution('official-elisa-standard', 'ELISA calibration standard series', 2)],
    plateTemplates: [plate('official-elisa-96', 'ELISA 4PL standards and blanks', 2, 8)],
  }),
  pack({
    id: 'official-hplc', name: 'HPLC mobile phases',
    description: 'Aqueous mobile-phase salt preparations and a neutral solvent dilution calculation.',
    recipes: [
      labRecipe('official-hplc-acetate', '10 mM ammonium acetate in water', [molar('Ammonium acetate', 'C2H7NO2', 0.01)]),
      labRecipe('official-hplc-phosphate', '25 mM sodium phosphate in water', [molar('Sodium dihydrogen phosphate (anhydrous)', 'NaH2PO4', 0.025)]),
      labRecipe('official-hplc-solvent', '20% acetonitrile in water', [liquid('Acetonitrile', 20)]),
    ],
    workflows: [{ id: 'official-hplc-prep', name: 'Acetate stock and dilution', scaleFactor: 1, steps: [
      { id: 'stock', type: 'weigh', inputs: { formula: 'C2H7NO2', molarity: 0.1, volumeMl: 100, retargetMode: 'lock-volume' } },
      { id: 'working', type: 'dilute', inputs: { stockConc: 0.1, targetConc: 0.01, targetVolumeMl: 500 },
        links: [{ sourceStepId: 'stock', sourceField: 'molarity', targetField: 'stockConc', autoUnits: true }] },
    ] }],
  }),
  pack({
    id: 'official-cck8', name: 'Cell-work records / CCK-8',
    description: 'PBS inventory and a plate worksheet for blanks and optical controls using non-infectious calibration solutions.',
    recipes: [standard('pbs_1x', 'PBS 1×')],
    workflows: [dilution('official-cck8-controls', 'CCK-8 optical control series', 2)],
    plateTemplates: [plate('official-cck8-96', 'CCK-8 96-well optical controls and blanks', 2, 8)],
  }),
] as const;
