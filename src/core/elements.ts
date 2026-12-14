/**
 * Periodic table data, elemental physical properties, discovery metadata,
 * ground-state electron configurations, and HRMS monoisotopic / fine isotope
 * distribution engine.
 *
 * Pure calculation module: zero DOM, React, Node, or storage dependencies.
 */

import { fail, requireFinite, requireNonNegative, requirePositive } from './errors';

export type MassSource = 'iupac' | 'library';

export type ElementCategory =
  | 'alkali'
  | 'alkaline'
  | 'transition'
  | 'postTransition'
  | 'metalloid'
  | 'nonmetal'
  | 'halogen'
  | 'noble'
  | 'lanthanide'
  | 'actinide';

export type ElementBlock = 's' | 'p' | 'd' | 'f';

export interface ElementData {
  readonly number: number;
  readonly symbol: string;
  readonly name: string;
  readonly zh: string;
  readonly mass: number;
  readonly group: number;
  readonly period: number;
  readonly rcow: number;
  readonly rvdw: number;
  readonly color: string;
  readonly color2: string;
  readonly massSource: MassSource;
}

export interface ElementProperties {
  readonly number: number;
  readonly electronegativity: number | null;
  readonly oxidationStates: readonly number[];
  readonly melt: number | null;
  readonly boil: number | null;
  readonly density: number | null;
  readonly ionization: number | null;
  readonly yearDiscovered: number | null;
}

export type EraKind = 'bce' | 'bceBefore' | 'ceCirca';

export interface DiscoveryEra {
  readonly years: number;
  readonly kind: EraKind;
}

export interface ElementDiscovery {
  readonly number: number;
  readonly year: number | null;
  readonly by: string;
  readonly era?: DiscoveryEra;
}

export interface ElectronShell {
  readonly n: number;
  readonly l: 's' | 'p' | 'd' | 'f';
  readonly count: number;
}

export interface ElectronConfigResult {
  readonly z: number;
  readonly full: string;
  readonly shorthand: string;
  readonly core: string | null;
  readonly valence: number;
  readonly shells: readonly ElectronShell[];
}

export interface IsotopeNuclide {
  readonly massNumber: number;
  readonly mass: number;
  readonly abundance: number;
}

export interface IsotopePeak {
  readonly mass: number;
  readonly intensity: number;
  readonly probability: number;
}

export interface IsotopeDistributionOptions {
  readonly threshold?: number;
  readonly resolution?: number;
  readonly maxPeaks?: number;
}

export interface IsotopeDistributionResult {
  readonly monoisotopic: number;
  readonly averageMass: number;
  readonly basePeakMass: number;
  readonly peaks: readonly IsotopePeak[];
}

export type AdductName =
  | '[M+H]+'
  | '[M+Na]+'
  | '[M+K]+'
  | '[M+NH4]+'
  | '[M-H]-'
  | '[M+Cl]-'
  | '[M+HCOO]-'
  | '[M+2H]2+';

export type AdductMassMap = Readonly<Record<AdductName, number>>;

export const ELEMENT_COUNT = 118;

/** IUPAC 2021 standard atomic weights (83 elements) + library values (35 elements). */
export const ELEMENTS: readonly ElementData[] = [
  { number: 1, symbol: 'H', name: 'Hydrogen', zh: '氢', mass: 1.008, group: 1, period: 1, rcow: 0.37, rvdw: 1.2, color: '#FFFFFF', color2: '#808080', massSource: 'iupac' },
  { number: 2, symbol: 'He', name: 'Helium', zh: '氦', mass: 4.0026, group: 18, period: 1, rcow: 0.32, rvdw: 1.4, color: '#D9FFFF', color2: '#849B9B', massSource: 'iupac' },
  { number: 3, symbol: 'Li', name: 'Lithium', zh: '锂', mass: 6.94, group: 1, period: 2, rcow: 1.34, rvdw: 2.2, color: '#CC80FF', color2: '#C87EFA', massSource: 'iupac' },
  { number: 4, symbol: 'Be', name: 'Beryllium', zh: '铍', mass: 9.0122, group: 2, period: 2, rcow: 0.9, rvdw: 1.9, color: '#C2FF00', color2: '#82AB00', massSource: 'iupac' },
  { number: 5, symbol: 'B', name: 'Boron', zh: '硼', mass: 10.81, group: 13, period: 2, rcow: 0.82, rvdw: 1.8, color: '#FFB5B5', color2: '#F090A0', massSource: 'iupac' },
  { number: 6, symbol: 'C', name: 'Carbon', zh: '碳', mass: 12.011, group: 14, period: 2, rcow: 0.77, rvdw: 1.7, color: '#909090', color2: '#000000', massSource: 'iupac' },
  { number: 7, symbol: 'N', name: 'Nitrogen', zh: '氮', mass: 14.007, group: 15, period: 2, rcow: 0.75, rvdw: 1.6, color: '#3050F8', color2: '#304FF7', massSource: 'iupac' },
  { number: 8, symbol: 'O', name: 'Oxygen', zh: '氧', mass: 15.999, group: 16, period: 2, rcow: 0.73, rvdw: 1.55, color: '#FF0D0D', color2: '#FF0D0D', massSource: 'iupac' },
  { number: 9, symbol: 'F', name: 'Fluorine', zh: '氟', mass: 18.998, group: 17, period: 2, rcow: 0.71, rvdw: 1.5, color: '#90E050', color2: '#228B22', massSource: 'iupac' },
  { number: 10, symbol: 'Ne', name: 'Neon', zh: '氖', mass: 20.18, group: 18, period: 2, rcow: 0.69, rvdw: 1.54, color: '#B3E3F5', color2: '#7B9CA8', massSource: 'iupac' },
  { number: 11, symbol: 'Na', name: 'Sodium', zh: '钠', mass: 22.99, group: 1, period: 3, rcow: 1.54, rvdw: 2.4, color: '#AB5CF2', color2: '#AB5CF2', massSource: 'iupac' },
  { number: 12, symbol: 'Mg', name: 'Magnesium', zh: '镁', mass: 24.305, group: 2, period: 3, rcow: 1.3, rvdw: 2.2, color: '#8AFF00', color2: '#61B400', massSource: 'iupac' },
  { number: 13, symbol: 'Al', name: 'Aluminium', zh: '铝', mass: 26.982, group: 13, period: 3, rcow: 1.18, rvdw: 2.1, color: '#BFA6A6', color2: '#A79191', massSource: 'iupac' },
  { number: 14, symbol: 'Si', name: 'Silicon', zh: '硅', mass: 28.085, group: 14, period: 3, rcow: 1.11, rvdw: 2.1, color: '#F0C8A0', color2: '#B09276', massSource: 'iupac' },
  { number: 15, symbol: 'P', name: 'Phosphorus', zh: '磷', mass: 30.974, group: 15, period: 3, rcow: 1.06, rvdw: 1.95, color: '#FF8000', color2: '#FF8000', massSource: 'iupac' },
  { number: 16, symbol: 'S', name: 'Sulfur', zh: '硫', mass: 32.06, group: 16, period: 3, rcow: 1.02, rvdw: 1.8, color: '#FFFF30', color2: '#FFC832', massSource: 'iupac' },
  { number: 17, symbol: 'Cl', name: 'Chlorine', zh: '氯', mass: 35.45, group: 17, period: 3, rcow: 0.99, rvdw: 1.8, color: '#1FF01F', color2: '#1DC51D', massSource: 'iupac' },
  { number: 18, symbol: 'Ar', name: 'Argon', zh: '氩', mass: 39.948, group: 18, period: 3, rcow: 0.97, rvdw: 1.88, color: '#80D1E3', color2: '#63A2B0', massSource: 'iupac' },
  { number: 19, symbol: 'K', name: 'Potassium', zh: '钾', mass: 39.098, group: 1, period: 4, rcow: 1.96, rvdw: 2.8, color: '#8F40D4', color2: '#8F40D4', massSource: 'iupac' },
  { number: 20, symbol: 'Ca', name: 'Calcium', zh: '钙', mass: 40.078, group: 2, period: 4, rcow: 1.74, rvdw: 2.4, color: '#3DFF00', color2: '#2FC300', massSource: 'iupac' },
  { number: 21, symbol: 'Sc', name: 'Scandium', zh: '钪', mass: 44.956, group: 3, period: 4, rcow: 1.44, rvdw: 2.3, color: '#E6E6E6', color2: '#969696', massSource: 'iupac' },
  { number: 22, symbol: 'Ti', name: 'Titanium', zh: '钛', mass: 47.867, group: 4, period: 4, rcow: 1.36, rvdw: 2.15, color: '#BFC2C7', color2: '#94969A', massSource: 'iupac' },
  { number: 23, symbol: 'V', name: 'Vanadium', zh: '钒', mass: 50.942, group: 5, period: 4, rcow: 1.25, rvdw: 2.05, color: '#A6A6AB', color2: '#96969A', massSource: 'iupac' },
  { number: 24, symbol: 'Cr', name: 'Chromium', zh: '铬', mass: 51.996, group: 6, period: 4, rcow: 1.27, rvdw: 2.05, color: '#8A99C7', color2: '#8796C3', massSource: 'iupac' },
  { number: 25, symbol: 'Mn', name: 'Manganese', zh: '锰', mass: 54.938, group: 7, period: 4, rcow: 1.39, rvdw: 2.05, color: '#9C7AC7', color2: '#9C7AC7', massSource: 'iupac' },
  { number: 26, symbol: 'Fe', name: 'Iron', zh: '铁', mass: 55.845, group: 8, period: 4, rcow: 1.25, rvdw: 2.05, color: '#E06633', color2: '#E06633', massSource: 'iupac' },
  { number: 27, symbol: 'Co', name: 'Cobalt', zh: '钴', mass: 58.933, group: 9, period: 4, rcow: 1.26, rvdw: 2, color: '#F090A0', color2: '#DB8293', massSource: 'iupac' },
  { number: 28, symbol: 'Ni', name: 'Nickel', zh: '镍', mass: 58.693, group: 10, period: 4, rcow: 1.21, rvdw: 2, color: '#50D050', color2: '#45B645', massSource: 'iupac' },
  { number: 29, symbol: 'Cu', name: 'Copper', zh: '铜', mass: 63.546, group: 11, period: 4, rcow: 1.38, rvdw: 2, color: '#C88033', color2: '#C78033', massSource: 'iupac' },
  { number: 30, symbol: 'Zn', name: 'Zinc', zh: '锌', mass: 65.38, group: 12, period: 4, rcow: 1.31, rvdw: 2.1, color: '#7D80B0', color2: '#7D80B0', massSource: 'iupac' },
  { number: 31, symbol: 'Ga', name: 'Gallium', zh: '镓', mass: 69.723, group: 13, period: 4, rcow: 1.26, rvdw: 2.1, color: '#C28F8F', color2: '#BD8C8C', massSource: 'iupac' },
  { number: 32, symbol: 'Ge', name: 'Germanium', zh: '锗', mass: 72.63, group: 14, period: 4, rcow: 1.22, rvdw: 2.1, color: '#668F8F', color2: '#668F8F', massSource: 'iupac' },
  { number: 33, symbol: 'As', name: 'Arsenic', zh: '砷', mass: 74.922, group: 15, period: 4, rcow: 1.19, rvdw: 2.05, color: '#BD80E3', color2: '#BD80E3', massSource: 'iupac' },
  { number: 34, symbol: 'Se', name: 'Selenium', zh: '硒', mass: 78.971, group: 16, period: 4, rcow: 1.16, rvdw: 1.9, color: '#FFA100', color2: '#E28F00', massSource: 'iupac' },
  { number: 35, symbol: 'Br', name: 'Bromine', zh: '溴', mass: 79.904, group: 17, period: 4, rcow: 1.14, rvdw: 1.9, color: '#A62929', color2: '#A62929', massSource: 'iupac' },
  { number: 36, symbol: 'Kr', name: 'Krypton', zh: '氪', mass: 83.798, group: 18, period: 4, rcow: 1.1, rvdw: 2.02, color: '#5CB8D1', color2: '#53A6BC', massSource: 'iupac' },
  { number: 37, symbol: 'Rb', name: 'Rubidium', zh: '铷', mass: 85.468, group: 1, period: 5, rcow: 2.11, rvdw: 2.9, color: '#702EB0', color2: '#702EB0', massSource: 'iupac' },
  { number: 38, symbol: 'Sr', name: 'Strontium', zh: '锶', mass: 87.62, group: 2, period: 5, rcow: 1.92, rvdw: 2.55, color: '#00FF00', color2: '#00D000', massSource: 'iupac' },
  { number: 39, symbol: 'Y', name: 'Yttrium', zh: '钇', mass: 88.906, group: 3, period: 5, rcow: 1.62, rvdw: 2.4, color: '#94FFFF', color2: '#5FA4A4', massSource: 'iupac' },
  { number: 40, symbol: 'Zr', name: 'Zirconium', zh: '锆', mass: 91.224, group: 4, period: 5, rcow: 1.48, rvdw: 2.3, color: '#94E0E0', color2: '#6BA2A2', massSource: 'iupac' },
  { number: 41, symbol: 'Nb', name: 'Niobium', zh: '铌', mass: 92.906, group: 5, period: 5, rcow: 1.37, rvdw: 2.15, color: '#73C2C9', color2: '#61A4A9', massSource: 'iupac' },
  { number: 42, symbol: 'Mo', name: 'Molybdenum', zh: '钼', mass: 95.95, group: 6, period: 5, rcow: 1.45, rvdw: 2.1, color: '#54B5B5', color2: '#4EA9A9', massSource: 'iupac' },
  { number: 43, symbol: 'Tc', name: 'Technetium', zh: '锝', mass: 98, group: 7, period: 5, rcow: 1.56, rvdw: 2.05, color: '#3B9E9E', color2: '#4EA9A9', massSource: 'library' },
  { number: 44, symbol: 'Ru', name: 'Ruthenium', zh: '钌', mass: 101.07, group: 8, period: 5, rcow: 1.26, rvdw: 2.05, color: '#248F8F', color2: '#248F8F', massSource: 'iupac' },
  { number: 45, symbol: 'Rh', name: 'Rhodium', zh: '铑', mass: 102.91, group: 9, period: 5, rcow: 1.35, rvdw: 2, color: '#0A7D8C', color2: '#0A7D8C', massSource: 'iupac' },
  { number: 46, symbol: 'Pd', name: 'Palladium', zh: '钯', mass: 106.42, group: 10, period: 5, rcow: 1.31, rvdw: 2.05, color: '#006985', color2: '#006985', massSource: 'iupac' },
  { number: 47, symbol: 'Ag', name: 'Silver', zh: '银', mass: 107.87, group: 11, period: 5, rcow: 1.53, rvdw: 2.1, color: '#C0C0C0', color2: '#969696', massSource: 'iupac' },
  { number: 48, symbol: 'Cd', name: 'Cadmium', zh: '镉', mass: 112.41, group: 12, period: 5, rcow: 1.48, rvdw: 2.2, color: '#FFD98F', color2: '#AE9462', massSource: 'iupac' },
  { number: 49, symbol: 'In', name: 'Indium', zh: '铟', mass: 114.82, group: 13, period: 5, rcow: 1.44, rvdw: 2.2, color: '#A67573', color2: '#A67573', massSource: 'iupac' },
  { number: 50, symbol: 'Sn', name: 'Tin', zh: '锡', mass: 118.71, group: 14, period: 5, rcow: 1.41, rvdw: 2.25, color: '#668080', color2: '#668080', massSource: 'iupac' },
  { number: 51, symbol: 'Sb', name: 'Antimony', zh: '锑', mass: 121.76, group: 15, period: 5, rcow: 1.38, rvdw: 2.2, color: '#9E63B5', color2: '#9E63B5', massSource: 'iupac' },
  { number: 52, symbol: 'Te', name: 'Tellurium', zh: '碲', mass: 127.6, group: 16, period: 5, rcow: 1.35, rvdw: 2.1, color: '#D47A00', color2: '#D47A00', massSource: 'iupac' },
  { number: 53, symbol: 'I', name: 'Iodine', zh: '碘', mass: 126.9, group: 17, period: 5, rcow: 1.33, rvdw: 2.1, color: '#940094', color2: '#940094', massSource: 'iupac' },
  { number: 54, symbol: 'Xe', name: 'Xenon', zh: '氙', mass: 131.29, group: 18, period: 5, rcow: 1.3, rvdw: 2.16, color: '#429EB0', color2: '#429EB0', massSource: 'iupac' },
  { number: 55, symbol: 'Cs', name: 'Cesium', zh: '铯', mass: 132.91, group: 1, period: 6, rcow: 2.25, rvdw: 3, color: '#57178F', color2: '#57178F', massSource: 'iupac' },
  { number: 56, symbol: 'Ba', name: 'Barium', zh: '钡', mass: 137.33, group: 2, period: 6, rcow: 1.98, rvdw: 2.7, color: '#00C900', color2: '#00C900', massSource: 'iupac' },
  { number: 57, symbol: 'La', name: 'Lanthanum', zh: '镧', mass: 138.91, group: 3, period: 9, rcow: 1.69, rvdw: 2.5, color: '#70D4FF', color2: '#57A4C5', massSource: 'iupac' },
  { number: 58, symbol: 'Ce', name: 'Cerium', zh: '铈', mass: 140.12, group: 4, period: 9, rcow: 1.6, rvdw: 2.48, color: '#FFFFC7', color2: '#989877', massSource: 'iupac' },
  { number: 59, symbol: 'Pr', name: 'Praseodymium', zh: '镨', mass: 140.91, group: 5, period: 9, rcow: 1.6, rvdw: 2.47, color: '#D9FFC7', color2: '#869D7B', massSource: 'iupac' },
  { number: 60, symbol: 'Nd', name: 'Neodymium', zh: '钕', mass: 144.24, group: 6, period: 9, rcow: 1.6, rvdw: 2.45, color: '#C7FFC7', color2: '#7DA07D', massSource: 'iupac' },
  { number: 61, symbol: 'Pm', name: 'Promethium', zh: '钷', mass: 145, group: 7, period: 9, rcow: 1.6, rvdw: 2.43, color: '#A3FFC7', color2: '#69A581', massSource: 'library' },
  { number: 62, symbol: 'Sm', name: 'Samarium', zh: '钐', mass: 150.36, group: 8, period: 9, rcow: 1.6, rvdw: 2.42, color: '#8FFFC7', color2: '#5EA883', massSource: 'iupac' },
  { number: 63, symbol: 'Eu', name: 'Europium', zh: '铕', mass: 151.96, group: 9, period: 9, rcow: 1.6, rvdw: 2.4, color: '#61FFC7', color2: '#43B089', massSource: 'iupac' },
  { number: 64, symbol: 'Gd', name: 'Gadolinium', zh: '钆', mass: 157.25, group: 10, period: 9, rcow: 1.6, rvdw: 2.38, color: '#45FFC7', color2: '#31B48D', massSource: 'iupac' },
  { number: 65, symbol: 'Tb', name: 'Terbium', zh: '铽', mass: 158.93, group: 11, period: 9, rcow: 1.6, rvdw: 2.37, color: '#30FFC7', color2: '#23B890', massSource: 'iupac' },
  { number: 66, symbol: 'Dy', name: 'Dysprosium', zh: '镝', mass: 162.5, group: 12, period: 9, rcow: 1.6, rvdw: 2.35, color: '#1FFFC7', color2: '#17BB92', massSource: 'iupac' },
  { number: 67, symbol: 'Ho', name: 'Holmium', zh: '钬', mass: 164.93, group: 13, period: 9, rcow: 1.6, rvdw: 2.33, color: '#00FF9C', color2: '#00C578', massSource: 'iupac' },
  { number: 68, symbol: 'Er', name: 'Erbium', zh: '铒', mass: 167.26, group: 14, period: 9, rcow: 1.6, rvdw: 2.32, color: '#00E675', color2: '#00C765', massSource: 'iupac' },
  { number: 69, symbol: 'Tm', name: 'Thulium', zh: '铥', mass: 168.93, group: 15, period: 9, rcow: 1.6, rvdw: 2.3, color: '#00D452', color2: '#00C94E', massSource: 'iupac' },
  { number: 70, symbol: 'Yb', name: 'Ytterbium', zh: '镱', mass: 173.05, group: 16, period: 9, rcow: 1.6, rvdw: 2.28, color: '#00BF38', color2: '#00BF38', massSource: 'iupac' },
  { number: 71, symbol: 'Lu', name: 'Lutetium', zh: '镥', mass: 174.97, group: 17, period: 9, rcow: 1.6, rvdw: 2.27, color: '#00AB24', color2: '#00AB24', massSource: 'iupac' },
  { number: 72, symbol: 'Hf', name: 'Hafnium', zh: '铪', mass: 178.49, group: 4, period: 6, rcow: 1.5, rvdw: 2.25, color: '#4DC2FF', color2: '#42A8DC', massSource: 'iupac' },
  { number: 73, symbol: 'Ta', name: 'Tantalum', zh: '钽', mass: 180.95, group: 5, period: 6, rcow: 1.38, rvdw: 2.2, color: '#4DA6FF', color2: '#4BA2F9', massSource: 'iupac' },
  { number: 74, symbol: 'W', name: 'Tungsten', zh: '钨', mass: 183.84, group: 6, period: 6, rcow: 1.46, rvdw: 2.1, color: '#2194D6', color2: '#2194D6', massSource: 'iupac' },
  { number: 75, symbol: 'Re', name: 'Rhenium', zh: '铼', mass: 186.21, group: 7, period: 6, rcow: 1.59, rvdw: 2.05, color: '#267DAB', color2: '#267DAB', massSource: 'iupac' },
  { number: 76, symbol: 'Os', name: 'Osmium', zh: '锇', mass: 190.23, group: 8, period: 6, rcow: 1.28, rvdw: 2, color: '#266696', color2: '#266696', massSource: 'iupac' },
  { number: 77, symbol: 'Ir', name: 'Iridium', zh: '铱', mass: 192.22, group: 9, period: 6, rcow: 1.37, rvdw: 2, color: '#175487', color2: '#175487', massSource: 'iupac' },
  { number: 78, symbol: 'Pt', name: 'Platinum', zh: '铂', mass: 195.08, group: 10, period: 6, rcow: 1.28, rvdw: 2.05, color: '#D0D0E0', color2: '#9595A0', massSource: 'iupac' },
  { number: 79, symbol: 'Au', name: 'Gold', zh: '金', mass: 196.97, group: 11, period: 6, rcow: 1.44, rvdw: 2.1, color: '#FFD123', color2: '#B9981A', massSource: 'iupac' },
  { number: 80, symbol: 'Hg', name: 'Mercury', zh: '汞', mass: 200.59, group: 12, period: 6, rcow: 1.49, rvdw: 2.05, color: '#B8B8D0', color2: '#9595A9', massSource: 'iupac' },
  { number: 81, symbol: 'Tl', name: 'Thallium', zh: '铊', mass: 204.38, group: 13, period: 6, rcow: 1.48, rvdw: 2.2, color: '#A6544D', color2: '#A6544D', massSource: 'iupac' },
  { number: 82, symbol: 'Pb', name: 'Lead', zh: '铅', mass: 207.2, group: 14, period: 6, rcow: 1.47, rvdw: 2.3, color: '#575961', color2: '#575961', massSource: 'iupac' },
  { number: 83, symbol: 'Bi', name: 'Bismuth', zh: '铋', mass: 208.98, group: 15, period: 6, rcow: 1.46, rvdw: 2.3, color: '#9E4FB5', color2: '#9E4FB5', massSource: 'iupac' },
  { number: 84, symbol: 'Po', name: 'Polonium', zh: '钋', mass: 209, group: 16, period: 6, rcow: 1.6, rvdw: 2, color: '#AB5C00', color2: '#AB5C00', massSource: 'library' },
  { number: 85, symbol: 'At', name: 'Astatine', zh: '砹', mass: 210, group: 17, period: 6, rcow: 1.6, rvdw: 2, color: '#754F45', color2: '#754F45', massSource: 'library' },
  { number: 86, symbol: 'Rn', name: 'Radon', zh: '氡', mass: 222, group: 18, period: 6, rcow: 1.45, rvdw: 2, color: '#428296', color2: '#428296', massSource: 'library' },
  { number: 87, symbol: 'Fr', name: 'Francium', zh: '钫', mass: 223, group: 1, period: 7, rcow: 1.6, rvdw: 2, color: '#420066', color2: '#420066', massSource: 'library' },
  { number: 88, symbol: 'Ra', name: 'Radium', zh: '镭', mass: 226, group: 2, period: 7, rcow: 1.6, rvdw: 2, color: '#007D00', color2: '#007D00', massSource: 'library' },
  { number: 89, symbol: 'Ac', name: 'Actinium', zh: '锕', mass: 227, group: 3, period: 10, rcow: 1.6, rvdw: 2, color: '#70ABFA', color2: '#669CE4', massSource: 'library' },
  { number: 90, symbol: 'Th', name: 'Thorium', zh: '钍', mass: 232.04, group: 4, period: 10, rcow: 1.6, rvdw: 2.4, color: '#00BAFF', color2: '#00B8FC', massSource: 'iupac' },
  { number: 91, symbol: 'Pa', name: 'Protactinium', zh: '镤', mass: 231.03588, group: 5, period: 10, rcow: 1.6, rvdw: 2, color: '#00A1FF', color2: '#00A1FF', massSource: 'library' },
  { number: 92, symbol: 'U', name: 'Uranium', zh: '铀', mass: 238.03, group: 6, period: 10, rcow: 1.6, rvdw: 2.3, color: '#008FFF', color2: '#008FFF', massSource: 'iupac' },
  { number: 93, symbol: 'Np', name: 'Neptunium', zh: '镎', mass: 237, group: 7, period: 10, rcow: 1.6, rvdw: 2, color: '#0080FF', color2: '#0080FF', massSource: 'library' },
  { number: 94, symbol: 'Pu', name: 'Plutonium', zh: '钚', mass: 244, group: 8, period: 10, rcow: 1.6, rvdw: 2, color: '#006BFF', color2: '#006BFF', massSource: 'library' },
  { number: 95, symbol: 'Am', name: 'Americium', zh: '镅', mass: 243, group: 9, period: 10, rcow: 1.6, rvdw: 2, color: '#545CF2', color2: '#545CF2', massSource: 'library' },
  { number: 96, symbol: 'Cm', name: 'Curium', zh: '锔', mass: 247, group: 10, period: 10, rcow: 1.6, rvdw: 2, color: '#785CE3', color2: '#785CE3', massSource: 'library' },
  { number: 97, symbol: 'Bk', name: 'Berkelium', zh: '锫', mass: 247, group: 11, period: 10, rcow: 1.6, rvdw: 2, color: '#8A4FE3', color2: '#8A4FE3', massSource: 'library' },
  { number: 98, symbol: 'Cf', name: 'Californium', zh: '锎', mass: 251, group: 12, period: 10, rcow: 1.6, rvdw: 2, color: '#A136D4', color2: '#A136D4', massSource: 'library' },
  { number: 99, symbol: 'Es', name: 'Einsteinium', zh: '锿', mass: 252, group: 13, period: 10, rcow: 1.6, rvdw: 2, color: '#B31FD4', color2: '#B31FD4', massSource: 'library' },
  { number: 100, symbol: 'Fm', name: 'Fermium', zh: '镄', mass: 257, group: 14, period: 10, rcow: 1.6, rvdw: 2, color: '#B31FBA', color2: '#B31FBA', massSource: 'library' },
  { number: 101, symbol: 'Md', name: 'Mendelevium', zh: '钔', mass: 258, group: 15, period: 10, rcow: 1.6, rvdw: 2, color: '#B30DA6', color2: '#B30DA6', massSource: 'library' },
  { number: 102, symbol: 'No', name: 'Nobelium', zh: '锘', mass: 259, group: 16, period: 10, rcow: 1.6, rvdw: 2, color: '#BD0D87', color2: '#BD0D87', massSource: 'library' },
  { number: 103, symbol: 'Lr', name: 'Lawrencium', zh: '铹', mass: 262, group: 17, period: 10, rcow: 1.6, rvdw: 2, color: '#C70066', color2: '#C70066', massSource: 'library' },
  { number: 104, symbol: 'Rf', name: 'Rutherfordium', zh: '𬬻', mass: 261, group: 4, period: 7, rcow: 1.6, rvdw: 2, color: '#CC0059', color2: '#42A8DC', massSource: 'library' },
  { number: 105, symbol: 'Db', name: 'Dubnium', zh: '𬭊', mass: 262, group: 5, period: 7, rcow: 1.6, rvdw: 2, color: '#D1004F', color2: '#4BA2F9', massSource: 'library' },
  { number: 106, symbol: 'Sg', name: 'Seaborgium', zh: '𬭳', mass: 266, group: 6, period: 7, rcow: 1.6, rvdw: 2, color: '#D90045', color2: '#2194D6', massSource: 'library' },
  { number: 107, symbol: 'Bh', name: 'Bohrium', zh: '𬭛', mass: 264, group: 7, period: 7, rcow: 1.6, rvdw: 2, color: '#E00038', color2: '#267DAB', massSource: 'library' },
  { number: 108, symbol: 'Hs', name: 'Hassium', zh: '𬭶', mass: 277, group: 8, period: 7, rcow: 1.6, rvdw: 2, color: '#E6002E', color2: '#266696', massSource: 'library' },
  { number: 109, symbol: 'Mt', name: 'Meitnerium', zh: '鿏', mass: 268, group: 9, period: 7, rcow: 1.6, rvdw: 2, color: '#EB0026', color2: '#175487', massSource: 'library' },
  { number: 110, symbol: 'Ds', name: 'Darmstadtium', zh: '𫟼', mass: 281, group: 10, period: 7, rcow: 1.6, rvdw: 2, color: '#FF1493', color2: '#9595A0', massSource: 'library' },
  { number: 111, symbol: 'Rg', name: 'Roentgenium', zh: '𬬭', mass: 272, group: 11, period: 7, rcow: 1.6, rvdw: 2, color: '#FF1494', color2: '#B9981A', massSource: 'library' },
  { number: 112, symbol: 'Cn', name: 'Copernicium', zh: '鿔', mass: 277, group: 12, period: 7, rcow: 1.6, rvdw: 2, color: '#FF1495', color2: '#9595A9', massSource: 'library' },
  { number: 113, symbol: 'Nh', name: 'Nihonium', zh: '鿭', mass: 286, group: 13, period: 7, rcow: 1.36, rvdw: 2, color: '#D90045', color2: '#9595A9', massSource: 'library' },
  { number: 114, symbol: 'Fl', name: 'Flerovium', zh: '𫓧', mass: 289, group: 14, period: 7, rcow: 1.43, rvdw: 2, color: '#D1004F', color2: '#9595A9', massSource: 'library' },
  { number: 115, symbol: 'Mc', name: 'Moscovium', zh: '镆', mass: 290, group: 15, period: 7, rcow: 1.62, rvdw: 2, color: '#CC0059', color2: '#9595A9', massSource: 'library' },
  { number: 116, symbol: 'Lv', name: 'Livermorium', zh: '𫟷', mass: 293, group: 16, period: 7, rcow: 1.75, rvdw: 2, color: '#C70066', color2: '#9595A9', massSource: 'library' },
  { number: 117, symbol: 'Ts', name: 'Tennessine', zh: '鿬', mass: 294, group: 17, period: 7, rcow: 1.65, rvdw: 2, color: '#BD0D87', color2: '#9595A9', massSource: 'library' },
  { number: 118, symbol: 'Og', name: 'Oganesson', zh: '鿫', mass: 294, group: 18, period: 7, rcow: 1.57, rvdw: 2, color: '#B30DA6', color2: '#9595A9', massSource: 'library' },
];

const ELEMENT_BY_SYMBOL = new Map<string, ElementData>();
for (const el of ELEMENTS) ELEMENT_BY_SYMBOL.set(el.symbol, el);

const CATEGORY_MEMBERS: Readonly<Record<ElementCategory, readonly string[]>> = {
  alkali: ['Li', 'Na', 'K', 'Rb', 'Cs', 'Fr'],
  alkaline: ['Be', 'Mg', 'Ca', 'Sr', 'Ba', 'Ra'],
  transition: [
    'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn',
    'Y', 'Zr', 'Nb', 'Mo', 'Tc', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd',
    'Hf', 'Ta', 'W', 'Re', 'Os', 'Ir', 'Pt', 'Au', 'Hg',
    'Rf', 'Db', 'Sg', 'Bh', 'Hs', 'Mt', 'Ds', 'Rg', 'Cn',
  ],
  postTransition: ['Al', 'Ga', 'In', 'Sn', 'Tl', 'Pb', 'Bi', 'Po', 'Nh', 'Fl', 'Mc', 'Lv'],
  metalloid: ['B', 'Si', 'Ge', 'As', 'Sb', 'Te', 'At'],
  nonmetal: ['H', 'C', 'N', 'O', 'P', 'S', 'Se'],
  halogen: ['F', 'Cl', 'Br', 'I', 'Ts'],
  noble: ['He', 'Ne', 'Ar', 'Kr', 'Xe', 'Rn', 'Og'],
  lanthanide: [],
  actinide: [],
};

export const ELEMENT_CATEGORIES: readonly ElementCategory[] = Object.keys(
  CATEGORY_MEMBERS,
) as ElementCategory[];

const CATEGORY_BY_SYMBOL = new Map<string, ElementCategory>();
for (const cat of ELEMENT_CATEGORIES) {
  for (const sym of CATEGORY_MEMBERS[cat]) CATEGORY_BY_SYMBOL.set(sym, cat);
}
for (const el of ELEMENTS) {
  if (el.period === 9) CATEGORY_BY_SYMBOL.set(el.symbol, 'lanthanide');
  else if (el.period === 10) CATEGORY_BY_SYMBOL.set(el.symbol, 'actinide');
}

export function elementBySymbol(symbol: string): ElementData | null {
  if (typeof symbol !== 'string' || symbol.length === 0) return null;
  return ELEMENT_BY_SYMBOL.get(symbol) ?? null;
}

export function categoryOf(el: string | ElementData): ElementCategory {
  const symbol = typeof el === 'string' ? el : el?.symbol;
  const category = typeof symbol === 'string' ? CATEGORY_BY_SYMBOL.get(symbol) : undefined;
  if (category === undefined) {
    throw new Error(`elements: no category assigned for ${String(symbol)}`);
  }
  return category;
}

export function blockOf(el: string | ElementData): ElementBlock {
  const symbol = typeof el === 'string' ? el : el?.symbol;
  const found = typeof el === 'string' ? elementBySymbol(el) : el;
  if (!found) throw new Error(`elements: unknown element ${String(symbol)}`);
  if (found.period === 9 || found.period === 10) return 'f';
  if (symbol === 'He') return 's';
  const g = found.group;
  if (g <= 2) return 's';
  if (g >= 13) return 'p';
  return 'd';
}

export function periodOf(el: string | ElementData): number {
  const found = typeof el === 'string' ? elementBySymbol(el) : el;
  if (!found) throw new Error(`elements: unknown element ${String(el)}`);
  if (found.period === 9) return 6;
  if (found.period === 10) return 7;
  return found.period;
}

export function isFBlock(el: string | ElementData): boolean {
  const found = typeof el === 'string' ? elementBySymbol(el) : el;
  if (!found) throw new Error(`elements: unknown element ${String(el)}`);
  return found.period === 9 || found.period === 10;
}

export function gridPosition(symbol: string): { col: number; row: number } | null {
  const el = elementBySymbol(symbol);
  return el ? { col: el.group, row: el.period } : null;
}

/* ==========================================================================
   PubChem Element Properties (melt/boil in K, density in g/cm3, IE in eV)
   ========================================================================== */

export const ELEMENT_PROPERTIES: readonly ElementProperties[] = [
  { number: 1, electronegativity: 2.2, oxidationStates: [1, -1], melt: 13.81, boil: 20.28, density: 0.00008988, ionization: 13.598, yearDiscovered: 1766 },
  { number: 2, electronegativity: null, oxidationStates: [0], melt: 0.95, boil: 4.22, density: 0.0001785, ionization: 24.587, yearDiscovered: 1868 },
  { number: 3, electronegativity: 0.98, oxidationStates: [1], melt: 453.65, boil: 1615, density: 0.534, ionization: 5.392, yearDiscovered: 1817 },
  { number: 4, electronegativity: 1.57, oxidationStates: [2], melt: 1560, boil: 2744, density: 1.85, ionization: 9.323, yearDiscovered: 1798 },
  { number: 5, electronegativity: 2.04, oxidationStates: [3], melt: 2348, boil: 4273, density: 2.37, ionization: 8.298, yearDiscovered: 1808 },
  { number: 6, electronegativity: 2.55, oxidationStates: [4, 2, -4], melt: 3823, boil: 4098, density: 2.267, ionization: 11.26, yearDiscovered: null },
  { number: 7, electronegativity: 3.04, oxidationStates: [5, 4, 3, 2, 1, -1, -2, -3], melt: 63.15, boil: 77.36, density: 0.0012506, ionization: 14.534, yearDiscovered: 1772 },
  { number: 8, electronegativity: 3.44, oxidationStates: [-2], melt: 54.36, boil: 90.2, density: 0.001429, ionization: 13.618, yearDiscovered: 1774 },
  { number: 9, electronegativity: 3.98, oxidationStates: [-1], melt: 53.53, boil: 85.03, density: 0.001696, ionization: 17.423, yearDiscovered: 1886 },
  { number: 10, electronegativity: null, oxidationStates: [0], melt: 24.56, boil: 27.07, density: 0.0008999, ionization: 21.565, yearDiscovered: 1898 },
  { number: 11, electronegativity: 0.93, oxidationStates: [1], melt: 370.95, boil: 1156, density: 0.97, ionization: 5.139, yearDiscovered: 1807 },
  { number: 12, electronegativity: 1.31, oxidationStates: [2], melt: 923, boil: 1363, density: 1.74, ionization: 7.646, yearDiscovered: 1808 },
  { number: 13, electronegativity: 1.61, oxidationStates: [3], melt: 933.437, boil: 2792, density: 2.7, ionization: 5.986, yearDiscovered: 1825 },
  { number: 14, electronegativity: 1.9, oxidationStates: [4, 2, -4], melt: 1687, boil: 3538, density: 2.3296, ionization: 8.152, yearDiscovered: 1823 },
  { number: 15, electronegativity: 2.19, oxidationStates: [5, 3, -3], melt: 317.3, boil: 553.65, density: 1.82, ionization: 10.487, yearDiscovered: 1669 },
  { number: 16, electronegativity: 2.58, oxidationStates: [6, 4, -2], melt: 388.36, boil: 717.75, density: 2.067, ionization: 10.36, yearDiscovered: null },
  { number: 17, electronegativity: 3.16, oxidationStates: [7, 5, 1, -1], melt: 171.65, boil: 239.11, density: 0.003214, ionization: 12.968, yearDiscovered: 1774 },
  { number: 18, electronegativity: null, oxidationStates: [0], melt: 83.8, boil: 87.3, density: 0.0017837, ionization: 15.76, yearDiscovered: 1894 },
  { number: 19, electronegativity: 0.82, oxidationStates: [1], melt: 336.53, boil: 1032, density: 0.89, ionization: 4.341, yearDiscovered: 1807 },
  { number: 20, electronegativity: 1, oxidationStates: [2], melt: 1115, boil: 1757, density: 1.54, ionization: 6.113, yearDiscovered: 1808 },
  { number: 21, electronegativity: 1.36, oxidationStates: [3], melt: 1814, boil: 3109, density: 2.99, ionization: 6.561, yearDiscovered: 1879 },
  { number: 22, electronegativity: 1.54, oxidationStates: [4, 3, 2], melt: 1941, boil: 3560, density: 4.5, ionization: 6.828, yearDiscovered: 1791 },
  { number: 23, electronegativity: 1.63, oxidationStates: [5, 4, 3, 2], melt: 2183, boil: 3680, density: 6, ionization: 6.746, yearDiscovered: 1801 },
  { number: 24, electronegativity: 1.66, oxidationStates: [6, 3, 2], melt: 2180, boil: 2944, density: 7.15, ionization: 6.767, yearDiscovered: 1797 },
  { number: 25, electronegativity: 1.55, oxidationStates: [7, 4, 3, 2], melt: 1519, boil: 2334, density: 7.3, ionization: 7.434, yearDiscovered: 1774 },
  { number: 26, electronegativity: 1.83, oxidationStates: [3, 2], melt: 1811, boil: 3134, density: 7.874, ionization: 7.902, yearDiscovered: null },
  { number: 27, electronegativity: 1.88, oxidationStates: [3, 2], melt: 1768, boil: 3200, density: 8.86, ionization: 7.881, yearDiscovered: 1735 },
  { number: 28, electronegativity: 1.91, oxidationStates: [3, 2], melt: 1728, boil: 3186, density: 8.912, ionization: 7.64, yearDiscovered: 1751 },
  { number: 29, electronegativity: 1.9, oxidationStates: [2, 1], melt: 1357.77, boil: 2835, density: 8.933, ionization: 7.726, yearDiscovered: null },
  { number: 30, electronegativity: 1.65, oxidationStates: [2], melt: 692.68, boil: 1180, density: 7.134, ionization: 9.394, yearDiscovered: 1746 },
  { number: 31, electronegativity: 1.81, oxidationStates: [3], melt: 302.91, boil: 2477, density: 5.91, ionization: 5.999, yearDiscovered: 1875 },
  { number: 32, electronegativity: 2.01, oxidationStates: [4, 2], melt: 1211.4, boil: 3106, density: 5.323, ionization: 7.9, yearDiscovered: 1886 },
  { number: 33, electronegativity: 2.18, oxidationStates: [5, 3, -3], melt: 1090, boil: 887, density: 5.776, ionization: 9.815, yearDiscovered: null },
  { number: 34, electronegativity: 2.55, oxidationStates: [6, 4, -2], melt: 493.65, boil: 958, density: 4.809, ionization: 9.752, yearDiscovered: 1817 },
  { number: 35, electronegativity: 2.96, oxidationStates: [5, 1, -1], melt: 265.95, boil: 331.95, density: 3.11, ionization: 11.814, yearDiscovered: 1826 },
  { number: 36, electronegativity: 3, oxidationStates: [0], melt: 115.79, boil: 119.93, density: 0.003733, ionization: 14, yearDiscovered: 1898 },
  { number: 37, electronegativity: 0.82, oxidationStates: [1], melt: 312.46, boil: 961, density: 1.53, ionization: 4.177, yearDiscovered: 1861 },
  { number: 38, electronegativity: 0.95, oxidationStates: [2], melt: 1050, boil: 1655, density: 2.64, ionization: 5.695, yearDiscovered: 1790 },
  { number: 39, electronegativity: 1.22, oxidationStates: [3], melt: 1795, boil: 3618, density: 4.47, ionization: 6.217, yearDiscovered: 1794 },
  { number: 40, electronegativity: 1.33, oxidationStates: [4], melt: 2128, boil: 4682, density: 6.52, ionization: 6.634, yearDiscovered: 1789 },
  { number: 41, electronegativity: 1.6, oxidationStates: [5, 3], melt: 2750, boil: 5017, density: 8.57, ionization: 6.759, yearDiscovered: 1801 },
  { number: 42, electronegativity: 2.16, oxidationStates: [6], melt: 2896, boil: 4912, density: 10.2, ionization: 7.092, yearDiscovered: 1778 },
  { number: 43, electronegativity: 1.9, oxidationStates: [7, 6, 4], melt: 2430, boil: 4538, density: 11, ionization: 7.28, yearDiscovered: 1937 },
  { number: 44, electronegativity: 2.2, oxidationStates: [3], melt: 2607, boil: 4423, density: 12.1, ionization: 7.361, yearDiscovered: 1844 },
  { number: 45, electronegativity: 2.28, oxidationStates: [3], melt: 2237, boil: 3968, density: 12.4, ionization: 7.459, yearDiscovered: 1803 },
  { number: 46, electronegativity: 2.2, oxidationStates: [3, 2], melt: 1828.05, boil: 3236, density: 12, ionization: 8.337, yearDiscovered: 1803 },
  { number: 47, electronegativity: 1.93, oxidationStates: [1], melt: 1234.93, boil: 2435, density: 10.501, ionization: 7.576, yearDiscovered: null },
  { number: 48, electronegativity: 1.69, oxidationStates: [2], melt: 594.22, boil: 1040, density: 8.69, ionization: 8.994, yearDiscovered: 1817 },
  { number: 49, electronegativity: 1.78, oxidationStates: [3], melt: 429.75, boil: 2345, density: 7.31, ionization: 5.786, yearDiscovered: 1863 },
  { number: 50, electronegativity: 1.96, oxidationStates: [4, 2], melt: 505.08, boil: 2875, density: 7.287, ionization: 7.344, yearDiscovered: null },
  { number: 51, electronegativity: 2.05, oxidationStates: [5, 3, -3], melt: 903.78, boil: 1860, density: 6.685, ionization: 8.64, yearDiscovered: null },
  { number: 52, electronegativity: 2.1, oxidationStates: [6, 4, -2], melt: 722.66, boil: 1261, density: 6.232, ionization: 9.01, yearDiscovered: 1782 },
  { number: 53, electronegativity: 2.66, oxidationStates: [7, 5, 1, -1], melt: 386.85, boil: 457.55, density: 4.93, ionization: 10.451, yearDiscovered: 1811 },
  { number: 54, electronegativity: 2.6, oxidationStates: [0], melt: 161.36, boil: 165.03, density: 0.005887, ionization: 12.13, yearDiscovered: 1898 },
  { number: 55, electronegativity: 0.79, oxidationStates: [1], melt: 301.59, boil: 944, density: 1.93, ionization: 3.894, yearDiscovered: 1860 },
  { number: 56, electronegativity: 0.89, oxidationStates: [2], melt: 1000, boil: 2170, density: 3.62, ionization: 5.212, yearDiscovered: 1808 },
  { number: 57, electronegativity: 1.1, oxidationStates: [3], melt: 1191, boil: 3737, density: 6.15, ionization: 5.577, yearDiscovered: 1839 },
  { number: 58, electronegativity: 1.12, oxidationStates: [4, 3], melt: 1071, boil: 3697, density: 6.77, ionization: 5.539, yearDiscovered: 1803 },
  { number: 59, electronegativity: 1.13, oxidationStates: [3], melt: 1204, boil: 3793, density: 6.77, ionization: 5.464, yearDiscovered: 1885 },
  { number: 60, electronegativity: 1.14, oxidationStates: [3], melt: 1294, boil: 3347, density: 7.01, ionization: 5.525, yearDiscovered: 1885 },
  { number: 61, electronegativity: null, oxidationStates: [3], melt: 1315, boil: 3273, density: 7.26, ionization: 5.55, yearDiscovered: 1945 },
  { number: 62, electronegativity: 1.17, oxidationStates: [3, 2], melt: 1347, boil: 2067, density: 7.52, ionization: 5.644, yearDiscovered: 1879 },
  { number: 63, electronegativity: null, oxidationStates: [3, 2], melt: 1095, boil: 1802, density: 5.24, ionization: 5.67, yearDiscovered: 1901 },
  { number: 64, electronegativity: 1.2, oxidationStates: [3], melt: 1586, boil: 3546, density: 7.9, ionization: 6.15, yearDiscovered: 1880 },
  { number: 65, electronegativity: null, oxidationStates: [3], melt: 1629, boil: 3503, density: 8.23, ionization: 5.864, yearDiscovered: 1843 },
  { number: 66, electronegativity: 1.22, oxidationStates: [3], melt: 1685, boil: 2840, density: 8.55, ionization: 5.939, yearDiscovered: 1886 },
  { number: 67, electronegativity: 1.23, oxidationStates: [3], melt: 1747, boil: 2973, density: 8.8, ionization: 6.022, yearDiscovered: 1878 },
  { number: 68, electronegativity: 1.24, oxidationStates: [3], melt: 1802, boil: 3141, density: 9.07, ionization: 6.108, yearDiscovered: 1843 },
  { number: 69, electronegativity: 1.25, oxidationStates: [3], melt: 1818, boil: 2223, density: 9.32, ionization: 6.184, yearDiscovered: 1879 },
  { number: 70, electronegativity: null, oxidationStates: [3, 2], melt: 1092, boil: 1469, density: 6.9, ionization: 6.254, yearDiscovered: 1878 },
  { number: 71, electronegativity: 1.27, oxidationStates: [3], melt: 1936, boil: 3675, density: 9.84, ionization: 5.426, yearDiscovered: 1907 },
  { number: 72, electronegativity: 1.3, oxidationStates: [4], melt: 2506, boil: 4876, density: 13.3, ionization: 6.825, yearDiscovered: 1923 },
  { number: 73, electronegativity: 1.5, oxidationStates: [5], melt: 3290, boil: 5731, density: 16.4, ionization: 7.89, yearDiscovered: 1802 },
  { number: 74, electronegativity: 2.36, oxidationStates: [6], melt: 3695, boil: 5828, density: 19.3, ionization: 7.98, yearDiscovered: 1783 },
  { number: 75, electronegativity: 1.9, oxidationStates: [7, 6, 4], melt: 3459, boil: 5869, density: 20.8, ionization: 7.88, yearDiscovered: 1925 },
  { number: 76, electronegativity: 2.2, oxidationStates: [4, 3], melt: 3306, boil: 5285, density: 22.57, ionization: 8.7, yearDiscovered: 1803 },
  { number: 77, electronegativity: 2.2, oxidationStates: [4, 3], melt: 2719, boil: 4701, density: 22.42, ionization: 9.1, yearDiscovered: 1803 },
  { number: 78, electronegativity: 2.28, oxidationStates: [4, 2], melt: 2041.55, boil: 4098, density: 21.46, ionization: 9, yearDiscovered: 1735 },
  { number: 79, electronegativity: 2.54, oxidationStates: [3, 1], melt: 1337.33, boil: 3129, density: 19.282, ionization: 9.226, yearDiscovered: null },
  { number: 80, electronegativity: 2, oxidationStates: [2, 1], melt: 234.32, boil: 629.88, density: 13.5336, ionization: 10.438, yearDiscovered: null },
  { number: 81, electronegativity: 1.62, oxidationStates: [3, 1], melt: 577, boil: 1746, density: 11.8, ionization: 6.108, yearDiscovered: 1861 },
  { number: 82, electronegativity: 2.33, oxidationStates: [4, 2], melt: 600.61, boil: 2022, density: 11.342, ionization: 7.417, yearDiscovered: null },
  { number: 83, electronegativity: 2.02, oxidationStates: [5, 3], melt: 544.55, boil: 1837, density: 9.807, ionization: 7.289, yearDiscovered: 1753 },
  { number: 84, electronegativity: 2, oxidationStates: [4, 2], melt: 527, boil: 1235, density: 9.32, ionization: 8.417, yearDiscovered: 1898 },
  { number: 85, electronegativity: 2.2, oxidationStates: [7, 5, 3, 1, -1], melt: 575, boil: null, density: 7, ionization: 9.5, yearDiscovered: 1940 },
  { number: 86, electronegativity: null, oxidationStates: [0], melt: 202, boil: 211.45, density: 0.00973, ionization: 10.745, yearDiscovered: 1900 },
  { number: 87, electronegativity: 0.7, oxidationStates: [1], melt: 300, boil: null, density: null, ionization: 3.9, yearDiscovered: 1939 },
  { number: 88, electronegativity: 0.9, oxidationStates: [2], melt: 973, boil: 1413, density: 5, ionization: 5.279, yearDiscovered: 1898 },
  { number: 89, electronegativity: 1.1, oxidationStates: [3], melt: 1324, boil: 3471, density: 10.07, ionization: 5.17, yearDiscovered: 1899 },
  { number: 90, electronegativity: 1.3, oxidationStates: [4], melt: 2023, boil: 5061, density: 11.72, ionization: 6.08, yearDiscovered: 1828 },
  { number: 91, electronegativity: 1.5, oxidationStates: [5, 4], melt: 1845, boil: null, density: 15.37, ionization: 5.89, yearDiscovered: 1913 },
  { number: 92, electronegativity: 1.38, oxidationStates: [6, 5, 4, 3], melt: 1408, boil: 4404, density: 18.95, ionization: 6.194, yearDiscovered: 1789 },
  { number: 93, electronegativity: 1.36, oxidationStates: [6, 5, 4, 3], melt: 917, boil: 4175, density: 20.25, ionization: 6.266, yearDiscovered: 1940 },
  { number: 94, electronegativity: 1.28, oxidationStates: [6, 5, 4, 3], melt: 913, boil: 3501, density: 19.84, ionization: 6.06, yearDiscovered: 1940 },
  { number: 95, electronegativity: 1.3, oxidationStates: [6, 5, 4, 3], melt: 1449, boil: 2284, density: 13.69, ionization: 5.993, yearDiscovered: 1944 },
  { number: 96, electronegativity: 1.3, oxidationStates: [3], melt: 1618, boil: 3400, density: 13.51, ionization: 6.02, yearDiscovered: 1944 },
  { number: 97, electronegativity: 1.3, oxidationStates: [4, 3], melt: 1323, boil: null, density: 14, ionization: 6.23, yearDiscovered: 1949 },
  { number: 98, electronegativity: 1.3, oxidationStates: [3], melt: 1173, boil: null, density: null, ionization: 6.3, yearDiscovered: 1950 },
  { number: 99, electronegativity: 1.3, oxidationStates: [3], melt: 1133, boil: null, density: null, ionization: 6.42, yearDiscovered: 1952 },
  { number: 100, electronegativity: 1.3, oxidationStates: [3], melt: 1800, boil: null, density: null, ionization: 6.5, yearDiscovered: 1952 },
  { number: 101, electronegativity: 1.3, oxidationStates: [3, 2], melt: 1100, boil: null, density: null, ionization: 6.58, yearDiscovered: 1955 },
  { number: 102, electronegativity: 1.3, oxidationStates: [3, 2], melt: 1100, boil: null, density: null, ionization: 6.65, yearDiscovered: 1957 },
  { number: 103, electronegativity: 1.3, oxidationStates: [3], melt: 1900, boil: null, density: null, ionization: null, yearDiscovered: 1961 },
  { number: 104, electronegativity: null, oxidationStates: [4], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 1964 },
  { number: 105, electronegativity: null, oxidationStates: [5, 4, 3], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 1967 },
  { number: 106, electronegativity: null, oxidationStates: [6, 5, 4, 3, 0], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 1974 },
  { number: 107, electronegativity: null, oxidationStates: [7, 5, 4, 3], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 1976 },
  { number: 108, electronegativity: null, oxidationStates: [8, 6, 5, 4, 3, 2], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 1984 },
  { number: 109, electronegativity: null, oxidationStates: [9, 8, 6, 4, 3, 1], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 1982 },
  { number: 110, electronegativity: null, oxidationStates: [8, 6, 4, 2, 0], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 1994 },
  { number: 111, electronegativity: null, oxidationStates: [5, 3, 1, -1], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 1994 },
  { number: 112, electronegativity: null, oxidationStates: [2, 1, 0], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 1996 },
  { number: 113, electronegativity: null, oxidationStates: [], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 2004 },
  { number: 114, electronegativity: null, oxidationStates: [6, 4, 2, 1, 0], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 1998 },
  { number: 115, electronegativity: null, oxidationStates: [3, 1], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 2003 },
  { number: 116, electronegativity: null, oxidationStates: [4, 2, -2], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 2000 },
  { number: 117, electronegativity: null, oxidationStates: [5, 3, 1, -1], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 2010 },
  { number: 118, electronegativity: null, oxidationStates: [6, 4, 2, 1, 0, -1], melt: null, boil: null, density: null, ionization: null, yearDiscovered: 2006 },
];

export function propertiesOf(atomicNumber: number): ElementProperties | null {
  return ELEMENT_PROPERTIES[atomicNumber - 1] ?? null;
}

/* ==========================================================================
   Element Discovery Metadata
   ========================================================================== */

export const ERA_KINDS: readonly EraKind[] = ['bce', 'bceBefore', 'ceCirca'];

export const DISCOVERY: readonly ElementDiscovery[] = [
  { number: 1, year: 1766, by: 'H. Cavendish' },
  { number: 2, year: 1868, by: 'N. Lockyer' },
  { number: 3, year: 1817, by: 'A. Arfwedson' },
  { number: 4, year: 1798, by: 'N. Vauquelin' },
  { number: 5, year: 1808, by: 'H. Davy' },
  { number: 6, year: null, by: 'Earliest humans', era: { years: 26000, kind: 'bce' } },
  { number: 7, year: 1772, by: 'D. Rutherford' },
  { number: 8, year: 1774, by: 'J. Priestley' },
  { number: 9, year: 1886, by: 'H. Moissan' },
  { number: 10, year: 1898, by: 'W. Ramsay and W. Travers' },
  { number: 11, year: 1807, by: 'H. Davy' },
  { number: 12, year: 1808, by: 'H. Davy' },
  { number: 13, year: 1825, by: 'H. C. Ørsted' },
  { number: 14, year: 1823, by: 'J. Berzelius' },
  { number: 15, year: 1669, by: 'H. Brand' },
  { number: 16, year: null, by: 'Middle East', era: { years: 2000, kind: 'bceBefore' } },
  { number: 17, year: 1774, by: 'W. Scheele' },
  { number: 18, year: 1894, by: 'Lord Rayleigh and W. Ramsay' },
  { number: 19, year: 1807, by: 'H. Davy' },
  { number: 20, year: 1808, by: 'H. Davy' },
  { number: 21, year: 1879, by: 'F. Nilson' },
  { number: 22, year: 1791, by: 'W. Gregor' },
  { number: 23, year: 1801, by: 'A. M. del Río' },
  { number: 24, year: 1797, by: 'N. Vauquelin' },
  { number: 25, year: 1774, by: 'J. G. Gahn' },
  { number: 26, year: null, by: 'Middle East', era: { years: 5000, kind: 'bceBefore' } },
  { number: 27, year: 1735, by: 'G. Brandt' },
  { number: 28, year: 1751, by: 'F. Cronstedt' },
  { number: 29, year: null, by: 'Middle East', era: { years: 9000, kind: 'bce' } },
  { number: 30, year: 1746, by: 'A. S. Marggraf' },
  { number: 31, year: 1875, by: 'P. E. L. de Boisbaudran' },
  { number: 32, year: 1886, by: 'C. A. Winkler' },
  { number: 33, year: null, by: 'Egyptians', era: { years: 300, kind: 'ceCirca' } },
  { number: 34, year: 1817, by: 'J. Berzelius and G. Gahn' },
  { number: 35, year: 1826, by: 'A. J. Balard' },
  { number: 36, year: 1898, by: 'W. Ramsay and W. Travers' },
  { number: 37, year: 1861, by: 'G. R. Kirchhoff and R. Bunsen' },
  { number: 38, year: 1790, by: 'A. Crawford' },
  { number: 39, year: 1794, by: 'J. Gadolin' },
  { number: 40, year: 1789, by: 'H. Klaproth' },
  { number: 41, year: 1801, by: 'C. Hatchett' },
  { number: 42, year: 1778, by: 'W. Scheele' },
  { number: 43, year: 1937, by: 'C. Perrier and E. Segrè' },
  { number: 44, year: 1844, by: 'K. Claus' },
  { number: 45, year: 1803, by: 'W. H. Wollaston' },
  { number: 46, year: 1803, by: 'W. H. Wollaston' },
  { number: 47, year: null, by: 'Asia Minor', era: { years: 5000, kind: 'bceBefore' } },
  { number: 48, year: 1817, by: 'S. L Hermann, F. Stromeyer, and J.C.H. Roloff' },
  { number: 49, year: 1863, by: 'F. Reich and T. Richter' },
  { number: 50, year: null, by: 'Asia Minor', era: { years: 3500, kind: 'bce' } },
  { number: 51, year: null, by: 'Sumerians', era: { years: 3000, kind: 'bce' } },
  { number: 52, year: 1782, by: 'F.-J.M. von Reichenstein' },
  { number: 53, year: 1811, by: 'B. Courtois' },
  { number: 54, year: 1898, by: 'W. Ramsay and W. Travers' },
  { number: 55, year: 1860, by: 'G. R. Kirchhoff and R. Bunsen' },
  { number: 56, year: 1808, by: 'H. Davy' },
  { number: 57, year: 1839, by: 'G. Mosander' },
  { number: 58, year: 1803, by: 'H. Klaproth, W. Hisinger, and J. Berzelius' },
  { number: 59, year: 1885, by: 'C. A. von Welsbach' },
  { number: 60, year: 1885, by: 'C. A. von Welsbach' },
  { number: 61, year: 1945, by: 'Jacob A. Marinsky, Lawrence E. Glendenin, and Charles D. Coryell' },
  { number: 62, year: 1879, by: 'P.E.L. de Boisbaudran' },
  { number: 63, year: 1901, by: 'E.-A. Demarçay' },
  { number: 64, year: 1880, by: 'J. C. G. de Marignac' },
  { number: 65, year: 1843, by: 'G. Mosander' },
  { number: 66, year: 1886, by: 'P.E.L. de Boisbaudran' },
  { number: 67, year: 1878, by: 'J.-L. Soret and M. Delafontaine' },
  { number: 68, year: 1843, by: 'G. Mosander' },
  { number: 69, year: 1879, by: 'T. Cleve' },
  { number: 70, year: 1878, by: 'J.C.G. de Marignac' },
  { number: 71, year: 1907, by: 'G. Urbain' },
  { number: 72, year: 1923, by: 'D. Coster and G. von Hevesy' },
  { number: 73, year: 1802, by: 'G. Ekeberg' },
  { number: 74, year: 1783, by: 'J. and F. Elhuyar' },
  { number: 75, year: 1925, by: 'W. Noddack, I. Tacke and O. Berg' },
  { number: 76, year: 1803, by: 'S. Tennant' },
  { number: 77, year: 1803, by: 'S. Tennant and H.-V. Collet-Descotils' },
  { number: 78, year: 1735, by: 'A. de Ulloa' },
  { number: 79, year: null, by: 'Earliest humans', era: { years: 40000, kind: 'bce' } },
  { number: 80, year: null, by: 'Egyptians', era: { years: 1500, kind: 'bce' } },
  { number: 81, year: 1861, by: 'W. Crookes' },
  { number: 82, year: null, by: 'Asia Minor', era: { years: 7000, kind: 'bce' } },
  { number: 83, year: 1753, by: 'C. J. Geoffroy' },
  { number: 84, year: 1898, by: 'P. and M. Curie' },
  { number: 85, year: 1940, by: 'D. R. Corson, K. R. MacKenzie and E. Segrè' },
  { number: 86, year: 1900, by: 'F. E. Dorn' },
  { number: 87, year: 1939, by: 'M. Perey' },
  { number: 88, year: 1898, by: 'P. and M. Curie' },
  { number: 89, year: 1899, by: 'A. Debierne' },
  { number: 90, year: 1828, by: 'J. Berzelius' },
  { number: 91, year: 1913, by: 'K. Fajans and O. H. Göhring' },
  { number: 92, year: 1789, by: 'H. Klaproth' },
  { number: 93, year: 1940, by: 'E.M. McMillan and H. Abelson' },
  { number: 94, year: 1940, by: 'G. T. Seaborg et al.' },
  { number: 95, year: 1944, by: 'G. T. Seaborg, R. A. James, O. Morgan and A. Ghiorso' },
  { number: 96, year: 1944, by: 'Glenn T. Seaborg, Ralph A. James and Albert Ghiorso' },
  { number: 97, year: 1949, by: 'G. Thompson, A. Ghiorso and G. T. Seaborg' },
  { number: 98, year: 1950, by: 'S. G. Thompson, K. Street, Jr., A. Ghiorso and G. T. Seaborg' },
  { number: 99, year: 1952, by: 'A. Ghiorso et al.' },
  { number: 100, year: 1952, by: 'A. Ghiorso et al.' },
  { number: 101, year: 1955, by: 'A. Ghiorso, G. Harvey, G. R. Choppin, S. G. Thompson and G. T. Seaborg' },
  { number: 102, year: 1957, by: 'Nobel Institute, Stockholm' },
  { number: 103, year: 1961, by: 'A. Ghiorso, T. Sikkeland, E. Larsh and M. Latimer' },
  { number: 104, year: 1964, by: 'A. Ghiorso et al. and I. Zvara et al.' },
  { number: 105, year: 1967, by: 'V. A. Druin et al. and A. Ghiorso et al.' },
  { number: 106, year: 1974, by: 'A. Ghiorso et al.' },
  { number: 107, year: 1976, by: 'Y. Oganessian et al.' },
  { number: 108, year: 1984, by: 'G. Münzenberg, P. Armbruster et al.' },
  { number: 109, year: 1982, by: 'G. Münzenberg, P. Armbruster et al.' },
  { number: 110, year: 1994, by: 'S. Hofmann et al.' },
  { number: 111, year: 1994, by: 'S. Hofmann et al.' },
  { number: 112, year: 1996, by: 'S. Hofmann et al.' },
  { number: 113, year: 2004, by: 'K. Morita et al.' },
  { number: 114, year: 1998, by: 'Y. Oganessian et al.' },
  { number: 115, year: 2003, by: 'Y. Oganessian et al.' },
  { number: 116, year: 2000, by: 'Y. Oganessian et al.' },
  { number: 117, year: 2010, by: 'Y. Oganessian et al.' },
  { number: 118, year: 2006, by: 'Y. Oganessian et al.' },
];

export function discoveryOf(atomicNumber: number): ElementDiscovery | null {
  return DISCOVERY[atomicNumber - 1] ?? null;
}

/* ==========================================================================
   Ground-State Electron Configurations (NIST ASD)
   ========================================================================== */

const CONFIG_EXCEPTIONS: Readonly<Record<number, string>> = {
  24: '[Ar] 3d5 4s1',
  29: '[Ar] 3d10 4s1',
  41: '[Kr] 4d4 5s1',
  42: '[Kr] 4d5 5s1',
  44: '[Kr] 4d7 5s1',
  45: '[Kr] 4d8 5s1',
  46: '[Kr] 4d10',
  47: '[Kr] 4d10 5s1',
  57: '[Xe] 5d1 6s2',
  58: '[Xe] 4f1 5d1 6s2',
  64: '[Xe] 4f7 5d1 6s2',
  78: '[Xe] 4f14 5d9 6s1',
  79: '[Xe] 4f14 5d10 6s1',
  89: '[Rn] 6d1 7s2',
  90: '[Rn] 6d2 7s2',
  91: '[Rn] 5f2 6d1 7s2',
  92: '[Rn] 5f3 6d1 7s2',
  93: '[Rn] 5f4 6d1 7s2',
  96: '[Rn] 5f7 6d1 7s2',
  103: '[Rn] 5f14 7s2 7p1',
};

const NOBLE_CORES: readonly { z: number; symbol: string }[] = [
  { z: 86, symbol: 'Rn' },
  { z: 54, symbol: 'Xe' },
  { z: 36, symbol: 'Kr' },
  { z: 18, symbol: 'Ar' },
  { z: 10, symbol: 'Ne' },
  { z: 2, symbol: 'He' },
];

const FILL_ORDER: readonly (readonly [number, 's' | 'p' | 'd' | 'f'])[] = [
  [1, 's'], [2, 's'], [2, 'p'], [3, 's'], [3, 'p'], [4, 's'],
  [3, 'd'], [4, 'p'], [5, 's'], [4, 'd'], [5, 'p'], [6, 's'],
  [4, 'f'], [5, 'd'], [6, 'p'], [7, 's'], [5, 'f'], [6, 'd'],
  [7, 'p'],
];

const SUBSHELL_CAPACITY: Readonly<Record<'s' | 'p' | 'd' | 'f', number>> = {
  s: 2,
  p: 6,
  d: 10,
  f: 14,
};

const SUBSHELL_ORDER: Readonly<Record<string, number>> = { s: 0, p: 1, d: 2, f: 3 };

function fullConfig(z: number): Map<string, number> {
  let left = z;
  const shells = new Map<string, number>();
  for (const [n, l] of FILL_ORDER) {
    if (left <= 0) break;
    const take = Math.min(left, SUBSHELL_CAPACITY[l]);
    shells.set(`${n}${l}`, take);
    left -= take;
  }
  return shells;
}

function sortedShellKeys(keys: Iterable<string>): string[] {
  return [...keys].sort((a, b) => {
    const an = Number(a.slice(0, -1));
    const bn = Number(b.slice(0, -1));
    const al = SUBSHELL_ORDER[a.slice(-1)] ?? 0;
    const bl = SUBSHELL_ORDER[b.slice(-1)] ?? 0;
    return an - bn || al - bl;
  });
}

function parseShorthandConfig(text: string): { core: string | null; shells: Map<string, number> } {
  const core = text.match(/^\[(\w+)\]/)?.[1] ?? null;
  const rest = text.replace(/^\[\w+\]\s*/, '');
  const shells = new Map<string, number>();
  for (const m of rest.matchAll(/(\d)([spdf])(\d+)/g)) {
    shells.set(`${m[1]}${m[2]}`, Number(m[3]));
  }
  return { core, shells };
}

export function electronConfig(z: number): ElectronConfigResult {
  if (!Number.isInteger(z) || z < 1 || z > 118) {
    throw new Error(`config: atomic number must be an integer 1-118, got ${String(z)}`);
  }

  const exception = Object.hasOwn(CONFIG_EXCEPTIONS, z) ? CONFIG_EXCEPTIONS[z] : undefined;
  const parsedExc = exception ? parseShorthandConfig(exception) : null;

  const shells = parsedExc
    ? (() => {
        const coreZ = NOBLE_CORES.find((c) => c.symbol === parsedExc.core)?.z ?? 0;
        const base = fullConfig(coreZ);
        for (const [key, count] of parsedExc.shells) base.set(key, count);
        return base;
      })()
    : fullConfig(z);

  const ordered = sortedShellKeys(shells.keys());
  const full = ordered.map((k) => `${k}${shells.get(k)!}`).join(' ');
  const shellList: ElectronShell[] = ordered.map((k) => ({
    n: Number(k.slice(0, -1)),
    l: k.slice(-1) as 's' | 'p' | 'd' | 'f',
    count: shells.get(k)!,
  }));

  const core = parsedExc
    ? NOBLE_CORES.find((c) => c.symbol === parsedExc.core)
    : NOBLE_CORES.find((c) => c.z < z);

  let shorthand = full;
  if (exception) {
    shorthand = exception;
  } else if (core) {
    const coreConfig = fullConfig(core.z);
    const rest = ordered
      .filter((k) => shells.get(k)! !== (coreConfig.get(k) ?? 0))
      .map((k) => `${k}${shells.get(k)!}`);
    shorthand = rest.length > 0 ? `[${core.symbol}] ${rest.join(' ')}` : `[${core.symbol}]`;
  }

  const coreConfig = core ? fullConfig(core.z) : new Map<string, number>();
  let valenceCount = 0;
  for (const k of ordered) {
    valenceCount += (shells.get(k) ?? 0) - (coreConfig.get(k) ?? 0);
  }

  return {
    z,
    full,
    shorthand,
    core: core?.symbol ?? null,
    valence: valenceCount,
    shells: shellList,
  };
}

/* ==========================================================================
   HRMS Monoisotopic Mass, Adducts & Fine Isotope Distribution (IUPAC 2021 / AME2020)
   ========================================================================== */

export const ELECTRON_MASS = 0.000548579909;

/** IUPAC 2021 / AME2020 stable nuclide exact masses (Da) and mole-fraction abundances. */
export const STABLE_ISOTOPES: Readonly<Record<string, readonly IsotopeNuclide[]>> = {
  H: [
    { massNumber: 1, mass: 1.00782503223, abundance: 0.999885 },
    { massNumber: 2, mass: 2.01410177812, abundance: 0.000115 },
  ],
  D: [{ massNumber: 2, mass: 2.01410177812, abundance: 1 }],
  T: [{ massNumber: 3, mass: 3.0160492779, abundance: 1 }],
  Li: [
    { massNumber: 6, mass: 6.0151228874, abundance: 0.0759 },
    { massNumber: 7, mass: 7.0160034366, abundance: 0.9241 },
  ],
  B: [
    { massNumber: 10, mass: 10.01293695, abundance: 0.199 },
    { massNumber: 11, mass: 11.00930536, abundance: 0.801 },
  ],
  C: [
    { massNumber: 12, mass: 12.0, abundance: 0.9893 },
    { massNumber: 13, mass: 13.00335483507, abundance: 0.0107 },
  ],
  '13C': [{ massNumber: 13, mass: 13.00335483507, abundance: 1 }],
  N: [
    { massNumber: 14, mass: 14.00307400443, abundance: 0.99636 },
    { massNumber: 15, mass: 15.00010889888, abundance: 0.00364 },
  ],
  '15N': [{ massNumber: 15, mass: 15.00010889888, abundance: 1 }],
  O: [
    { massNumber: 16, mass: 15.99491461957, abundance: 0.99757 },
    { massNumber: 17, mass: 16.9991317565, abundance: 0.00038 },
    { massNumber: 18, mass: 17.99915961286, abundance: 0.00205 },
  ],
  F: [{ massNumber: 19, mass: 18.99840316273, abundance: 1 }],
  Na: [{ massNumber: 23, mass: 22.989769282, abundance: 1 }],
  Mg: [
    { massNumber: 24, mass: 23.985041697, abundance: 0.7899 },
    { massNumber: 25, mass: 24.985836976, abundance: 0.1 },
    { massNumber: 26, mass: 25.982592968, abundance: 0.1101 },
  ],
  Al: [{ massNumber: 27, mass: 26.98153853, abundance: 1 }],
  Si: [
    { massNumber: 28, mass: 27.97692653465, abundance: 0.92223 },
    { massNumber: 29, mass: 28.9764946649, abundance: 0.04685 },
    { massNumber: 30, mass: 29.973770136, abundance: 0.03092 },
  ],
  P: [{ massNumber: 31, mass: 30.97376199842, abundance: 1 }],
  S: [
    { massNumber: 32, mass: 31.9720711744, abundance: 0.9499 },
    { massNumber: 33, mass: 32.9714589098, abundance: 0.0075 },
    { massNumber: 34, mass: 33.967867004, abundance: 0.0425 },
    { massNumber: 36, mass: 35.96708071, abundance: 0.0001 },
  ],
  Cl: [
    { massNumber: 35, mass: 34.968852682, abundance: 0.7576 },
    { massNumber: 37, mass: 36.965902602, abundance: 0.2424 },
  ],
  K: [
    { massNumber: 39, mass: 38.9637064864, abundance: 0.932581 },
    { massNumber: 40, mass: 39.963998166, abundance: 0.000117 },
    { massNumber: 41, mass: 40.9618252579, abundance: 0.067302 },
  ],
  Ca: [
    { massNumber: 40, mass: 39.962590863, abundance: 0.96941 },
    { massNumber: 42, mass: 41.95861783, abundance: 0.00647 },
    { massNumber: 43, mass: 42.95876644, abundance: 0.00135 },
    { massNumber: 44, mass: 43.95548156, abundance: 0.02086 },
    { massNumber: 46, mass: 45.953689, abundance: 0.00004 },
    { massNumber: 48, mass: 47.95252276, abundance: 0.00187 },
  ],
  Ti: [
    { massNumber: 46, mass: 45.95262772, abundance: 0.0825 },
    { massNumber: 47, mass: 46.95175879, abundance: 0.0744 },
    { massNumber: 48, mass: 47.94794198, abundance: 0.7372 },
    { massNumber: 49, mass: 48.94786568, abundance: 0.0541 },
    { massNumber: 50, mass: 49.94478689, abundance: 0.0518 },
  ],
  Cr: [
    { massNumber: 50, mass: 49.94604183, abundance: 0.04345 },
    { massNumber: 52, mass: 51.94050623, abundance: 0.83789 },
    { massNumber: 53, mass: 52.94064815, abundance: 0.09501 },
    { massNumber: 54, mass: 53.93887916, abundance: 0.02365 },
  ],
  Mn: [{ massNumber: 55, mass: 54.93804391, abundance: 1 }],
  Fe: [
    { massNumber: 54, mass: 53.93960899, abundance: 0.05845 },
    { massNumber: 56, mass: 55.93493633, abundance: 0.91754 },
    { massNumber: 57, mass: 56.93539284, abundance: 0.02119 },
    { massNumber: 58, mass: 57.93327443, abundance: 0.00282 },
  ],
  Co: [{ massNumber: 59, mass: 58.93319429, abundance: 1 }],
  Ni: [
    { massNumber: 58, mass: 57.93534241, abundance: 0.68077 },
    { massNumber: 60, mass: 59.93078588, abundance: 0.26223 },
    { massNumber: 61, mass: 60.93105557, abundance: 0.011399 },
    { massNumber: 62, mass: 61.92834537, abundance: 0.036346 },
    { massNumber: 64, mass: 63.92796682, abundance: 0.009255 },
  ],
  Cu: [
    { massNumber: 63, mass: 62.92959772, abundance: 0.6915 },
    { massNumber: 65, mass: 64.9277897, abundance: 0.3085 },
  ],
  Zn: [
    { massNumber: 64, mass: 63.92914201, abundance: 0.4917 },
    { massNumber: 66, mass: 65.92603381, abundance: 0.2773 },
    { massNumber: 67, mass: 66.92712775, abundance: 0.0404 },
    { massNumber: 68, mass: 67.92484455, abundance: 0.1845 },
    { massNumber: 70, mass: 69.9253192, abundance: 0.0061 },
  ],
  Se: [
    { massNumber: 74, mass: 73.922475934, abundance: 0.0086 },
    { massNumber: 76, mass: 75.919213704, abundance: 0.0923 },
    { massNumber: 77, mass: 76.919914154, abundance: 0.076 },
    { massNumber: 78, mass: 77.91730928, abundance: 0.2369 },
    { massNumber: 80, mass: 79.9165218, abundance: 0.498 },
    { massNumber: 82, mass: 81.9166995, abundance: 0.0882 },
  ],
  Br: [
    { massNumber: 79, mass: 78.9183376, abundance: 0.5069 },
    { massNumber: 81, mass: 80.9162897, abundance: 0.4931 },
  ],
  Sr: [
    { massNumber: 84, mass: 83.9134191, abundance: 0.0056 },
    { massNumber: 86, mass: 85.9092606, abundance: 0.0986 },
    { massNumber: 87, mass: 86.9088775, abundance: 0.07 },
    { massNumber: 88, mass: 87.9056125, abundance: 0.8258 },
  ],
  Mo: [
    { massNumber: 92, mass: 91.90680796, abundance: 0.14649 },
    { massNumber: 94, mass: 93.9050849, abundance: 0.09187 },
    { massNumber: 95, mass: 94.90583877, abundance: 0.15873 },
    { massNumber: 96, mass: 95.90467612, abundance: 0.16673 },
    { massNumber: 97, mass: 96.90601812, abundance: 0.09582 },
    { massNumber: 98, mass: 97.90540482, abundance: 0.24292 },
    { massNumber: 100, mass: 99.9074718, abundance: 0.09744 },
  ],
  Ru: [
    { massNumber: 96, mass: 95.90759025, abundance: 0.0554 },
    { massNumber: 98, mass: 97.9052868, abundance: 0.0187 },
    { massNumber: 99, mass: 98.9059341, abundance: 0.1276 },
    { massNumber: 100, mass: 99.9042143, abundance: 0.126 },
    { massNumber: 101, mass: 100.9055769, abundance: 0.1706 },
    { massNumber: 102, mass: 101.9043441, abundance: 0.3155 },
    { massNumber: 104, mass: 103.9054275, abundance: 0.1862 },
  ],
  Rh: [{ massNumber: 103, mass: 102.905498, abundance: 1 }],
  Pd: [
    { massNumber: 102, mass: 101.9056022, abundance: 0.0102 },
    { massNumber: 104, mass: 103.9040305, abundance: 0.1114 },
    { massNumber: 105, mass: 104.9050796, abundance: 0.2233 },
    { massNumber: 106, mass: 105.9034804, abundance: 0.2733 },
    { massNumber: 108, mass: 107.9038916, abundance: 0.2646 },
    { massNumber: 110, mass: 109.9051722, abundance: 0.1172 },
  ],
  Ag: [
    { massNumber: 107, mass: 106.9050916, abundance: 0.51839 },
    { massNumber: 109, mass: 108.9047553, abundance: 0.48161 },
  ],
  Sn: [
    { massNumber: 112, mass: 111.90482387, abundance: 0.0097 },
    { massNumber: 114, mass: 113.9027827, abundance: 0.0066 },
    { massNumber: 115, mass: 114.903344699, abundance: 0.0034 },
    { massNumber: 116, mass: 115.9017428, abundance: 0.1454 },
    { massNumber: 117, mass: 116.90295398, abundance: 0.0768 },
    { massNumber: 118, mass: 117.90160657, abundance: 0.2422 },
    { massNumber: 119, mass: 118.90331117, abundance: 0.0859 },
    { massNumber: 120, mass: 119.90220163, abundance: 0.3258 },
    { massNumber: 122, mass: 121.9034438, abundance: 0.0463 },
    { massNumber: 124, mass: 123.9052766, abundance: 0.0579 },
  ],
  I: [{ massNumber: 127, mass: 126.9044719, abundance: 1 }],
  Ba: [
    { massNumber: 130, mass: 129.9063207, abundance: 0.00106 },
    { massNumber: 132, mass: 131.9050611, abundance: 0.00101 },
    { massNumber: 134, mass: 133.90450818, abundance: 0.02417 },
    { massNumber: 135, mass: 134.90568838, abundance: 0.06592 },
    { massNumber: 136, mass: 135.90457573, abundance: 0.07854 },
    { massNumber: 137, mass: 136.90582714, abundance: 0.11232 },
    { massNumber: 138, mass: 137.905247, abundance: 0.71698 },
  ],
  W: [
    { massNumber: 180, mass: 179.9467108, abundance: 0.0012 },
    { massNumber: 182, mass: 181.94820394, abundance: 0.265 },
    { massNumber: 183, mass: 182.95022275, abundance: 0.1431 },
    { massNumber: 184, mass: 183.95093092, abundance: 0.3064 },
    { massNumber: 186, mass: 185.9543628, abundance: 0.2843 },
  ],
  Pt: [
    { massNumber: 190, mass: 189.9599297, abundance: 0.00012 },
    { massNumber: 192, mass: 191.9610387, abundance: 0.00782 },
    { massNumber: 194, mass: 193.9626809, abundance: 0.3286 },
    { massNumber: 195, mass: 194.9647917, abundance: 0.3378 },
    { massNumber: 196, mass: 195.96495209, abundance: 0.2521 },
    { massNumber: 198, mass: 197.9678949, abundance: 0.07356 },
  ],
  Au: [{ massNumber: 197, mass: 196.96656879, abundance: 1 }],
  Hg: [
    { massNumber: 196, mass: 195.9658326, abundance: 0.0015 },
    { massNumber: 198, mass: 197.9667686, abundance: 0.1004 },
    { massNumber: 199, mass: 198.96828064, abundance: 0.1694 },
    { massNumber: 200, mass: 199.96832659, abundance: 0.2314 },
    { massNumber: 201, mass: 200.97030284, abundance: 0.1317 },
    { massNumber: 202, mass: 201.9706434, abundance: 0.2974 },
    { massNumber: 204, mass: 203.97349398, abundance: 0.0682 },
  ],
  Pb: [
    { massNumber: 204, mass: 203.973044, abundance: 0.014 },
    { massNumber: 206, mass: 205.9744657, abundance: 0.241 },
    { massNumber: 207, mass: 206.9758973, abundance: 0.221 },
    { massNumber: 208, mass: 207.9766525, abundance: 0.524 },
  ],
  // Additional natural compositions and relative atomic masses from NIST.
  // https://physics.nist.gov/cgi-bin/Compositions/stand_alone.pl?ele=&ascii=ascii2&isotype=all
  He: [
    { massNumber: 3, mass: 3.0160293201, abundance: 0.00000134 },
    { massNumber: 4, mass: 4.00260325413, abundance: 0.99999866 },
  ],
  Be: [
    { massNumber: 9, mass: 9.012183065, abundance: 1 },
  ],
  Ne: [
    { massNumber: 20, mass: 19.9924401762, abundance: 0.9048 },
    { massNumber: 21, mass: 20.993846685, abundance: 0.0027 },
    { massNumber: 22, mass: 21.991385114, abundance: 0.0925 },
  ],
  Ar: [
    { massNumber: 36, mass: 35.967545105, abundance: 0.003336 },
    { massNumber: 38, mass: 37.96273211, abundance: 0.000629 },
    { massNumber: 40, mass: 39.9623831237, abundance: 0.996035 },
  ],
  Sc: [
    { massNumber: 45, mass: 44.95590828, abundance: 1 },
  ],
  V: [
    { massNumber: 50, mass: 49.94715601, abundance: 0.00250 },
    { massNumber: 51, mass: 50.94395704, abundance: 0.99750 },
  ],
  Ga: [
    { massNumber: 69, mass: 68.9255735, abundance: 0.60108 },
    { massNumber: 71, mass: 70.92470258, abundance: 0.39892 },
  ],
  Ge: [
    { massNumber: 70, mass: 69.92424875, abundance: 0.2057 },
    { massNumber: 72, mass: 71.922075826, abundance: 0.2745 },
    { massNumber: 73, mass: 72.923458956, abundance: 0.0775 },
    { massNumber: 74, mass: 73.921177761, abundance: 0.3650 },
    { massNumber: 76, mass: 75.921402726, abundance: 0.0773 },
  ],
  As: [
    { massNumber: 75, mass: 74.92159457, abundance: 1 },
  ],
  Kr: [
    { massNumber: 78, mass: 77.92036494, abundance: 0.00355 },
    { massNumber: 80, mass: 79.91637808, abundance: 0.02286 },
    { massNumber: 82, mass: 81.91348273, abundance: 0.11593 },
    { massNumber: 83, mass: 82.91412716, abundance: 0.11500 },
    { massNumber: 84, mass: 83.9114977282, abundance: 0.56987 },
    { massNumber: 86, mass: 85.9106106269, abundance: 0.17279 },
  ],
  Rb: [
    { massNumber: 85, mass: 84.9117897379, abundance: 0.7217 },
    { massNumber: 87, mass: 86.9091805310, abundance: 0.2783 },
  ],
  Y: [
    { massNumber: 89, mass: 88.9058403, abundance: 1 },
  ],
  Zr: [
    { massNumber: 90, mass: 89.9046977, abundance: 0.5145 },
    { massNumber: 91, mass: 90.9056396, abundance: 0.1122 },
    { massNumber: 92, mass: 91.9050347, abundance: 0.1715 },
    { massNumber: 94, mass: 93.9063108, abundance: 0.1738 },
    { massNumber: 96, mass: 95.9082714, abundance: 0.0280 },
  ],
  Nb: [
    { massNumber: 93, mass: 92.9063730, abundance: 1 },
  ],
  Cd: [
    { massNumber: 106, mass: 105.9064599, abundance: 0.0125 },
    { massNumber: 108, mass: 107.9041834, abundance: 0.0089 },
    { massNumber: 110, mass: 109.90300661, abundance: 0.1249 },
    { massNumber: 111, mass: 110.90418287, abundance: 0.1280 },
    { massNumber: 112, mass: 111.90276287, abundance: 0.2413 },
    { massNumber: 113, mass: 112.90440813, abundance: 0.1222 },
    { massNumber: 114, mass: 113.90336509, abundance: 0.2873 },
    { massNumber: 116, mass: 115.90476315, abundance: 0.0749 },
  ],
  In: [
    { massNumber: 113, mass: 112.90406184, abundance: 0.0429 },
    { massNumber: 115, mass: 114.903878776, abundance: 0.9571 },
  ],
  Sb: [
    { massNumber: 121, mass: 120.9038120, abundance: 0.5721 },
    { massNumber: 123, mass: 122.9042132, abundance: 0.4279 },
  ],
  Te: [
    { massNumber: 120, mass: 119.9040593, abundance: 0.0009 },
    { massNumber: 122, mass: 121.9030435, abundance: 0.0255 },
    { massNumber: 123, mass: 122.9042698, abundance: 0.0089 },
    { massNumber: 124, mass: 123.9028171, abundance: 0.0474 },
    { massNumber: 125, mass: 124.9044299, abundance: 0.0707 },
    { massNumber: 126, mass: 125.9033109, abundance: 0.1884 },
    { massNumber: 128, mass: 127.90446128, abundance: 0.3174 },
    { massNumber: 130, mass: 129.906222748, abundance: 0.3408 },
  ],
  Xe: [
    { massNumber: 124, mass: 123.9058920, abundance: 0.000952 },
    { massNumber: 126, mass: 125.9042983, abundance: 0.000890 },
    { massNumber: 128, mass: 127.9035310, abundance: 0.019102 },
    { massNumber: 129, mass: 128.9047808611, abundance: 0.264006 },
    { massNumber: 130, mass: 129.903509349, abundance: 0.040710 },
    { massNumber: 131, mass: 130.90508406, abundance: 0.212324 },
    { massNumber: 132, mass: 131.9041550856, abundance: 0.269086 },
    { massNumber: 134, mass: 133.90539466, abundance: 0.104357 },
    { massNumber: 136, mass: 135.907214484, abundance: 0.088573 },
  ],
  Cs: [
    { massNumber: 133, mass: 132.9054519610, abundance: 1 },
  ],
  La: [
    { massNumber: 138, mass: 137.9071149, abundance: 0.0008881 },
    { massNumber: 139, mass: 138.9063563, abundance: 0.9991119 },
  ],
  Ce: [
    { massNumber: 136, mass: 135.90712921, abundance: 0.00185 },
    { massNumber: 138, mass: 137.905991, abundance: 0.00251 },
    { massNumber: 140, mass: 139.9054431, abundance: 0.88450 },
    { massNumber: 142, mass: 141.9092504, abundance: 0.11114 },
  ],
  Pr: [
    { massNumber: 141, mass: 140.9076576, abundance: 1 },
  ],
  Nd: [
    { massNumber: 142, mass: 141.9077290, abundance: 0.27152 },
    { massNumber: 143, mass: 142.9098200, abundance: 0.12174 },
    { massNumber: 144, mass: 143.9100930, abundance: 0.23798 },
    { massNumber: 145, mass: 144.9125793, abundance: 0.08293 },
    { massNumber: 146, mass: 145.9131226, abundance: 0.17189 },
    { massNumber: 148, mass: 147.9168993, abundance: 0.05756 },
    { massNumber: 150, mass: 149.9209022, abundance: 0.05638 },
  ],
  Sm: [
    { massNumber: 144, mass: 143.9120065, abundance: 0.0307 },
    { massNumber: 147, mass: 146.9149044, abundance: 0.1499 },
    { massNumber: 148, mass: 147.9148292, abundance: 0.1124 },
    { massNumber: 149, mass: 148.9171921, abundance: 0.1382 },
    { massNumber: 150, mass: 149.9172829, abundance: 0.0738 },
    { massNumber: 152, mass: 151.9197397, abundance: 0.2675 },
    { massNumber: 154, mass: 153.9222169, abundance: 0.2275 },
  ],
  Eu: [
    { massNumber: 151, mass: 150.9198578, abundance: 0.4781 },
    { massNumber: 153, mass: 152.9212380, abundance: 0.5219 },
  ],
  Gd: [
    { massNumber: 152, mass: 151.9197995, abundance: 0.0020 },
    { massNumber: 154, mass: 153.9208741, abundance: 0.0218 },
    { massNumber: 155, mass: 154.9226305, abundance: 0.1480 },
    { massNumber: 156, mass: 155.9221312, abundance: 0.2047 },
    { massNumber: 157, mass: 156.9239686, abundance: 0.1565 },
    { massNumber: 158, mass: 157.9241123, abundance: 0.2484 },
    { massNumber: 160, mass: 159.9270624, abundance: 0.2186 },
  ],
  Tb: [
    { massNumber: 159, mass: 158.9253547, abundance: 1 },
  ],
  Dy: [
    { massNumber: 156, mass: 155.9242847, abundance: 0.00056 },
    { massNumber: 158, mass: 157.9244159, abundance: 0.00095 },
    { massNumber: 160, mass: 159.9252046, abundance: 0.02329 },
    { massNumber: 161, mass: 160.9269405, abundance: 0.18889 },
    { massNumber: 162, mass: 161.9268056, abundance: 0.25475 },
    { massNumber: 163, mass: 162.9287383, abundance: 0.24896 },
    { massNumber: 164, mass: 163.9291819, abundance: 0.28260 },
  ],
  Ho: [
    { massNumber: 165, mass: 164.9303288, abundance: 1 },
  ],
  Er: [
    { massNumber: 162, mass: 161.9287884, abundance: 0.00139 },
    { massNumber: 164, mass: 163.9292088, abundance: 0.01601 },
    { massNumber: 166, mass: 165.9302995, abundance: 0.33503 },
    { massNumber: 167, mass: 166.9320546, abundance: 0.22869 },
    { massNumber: 168, mass: 167.9323767, abundance: 0.26978 },
    { massNumber: 170, mass: 169.9354702, abundance: 0.14910 },
  ],
  Tm: [
    { massNumber: 169, mass: 168.9342179, abundance: 1 },
  ],
  Yb: [
    { massNumber: 168, mass: 167.9338896, abundance: 0.00123 },
    { massNumber: 170, mass: 169.9347664, abundance: 0.02982 },
    { massNumber: 171, mass: 170.9363302, abundance: 0.1409 },
    { massNumber: 172, mass: 171.9363859, abundance: 0.2168 },
    { massNumber: 173, mass: 172.9382151, abundance: 0.16103 },
    { massNumber: 174, mass: 173.9388664, abundance: 0.32026 },
    { massNumber: 176, mass: 175.9425764, abundance: 0.12996 },
  ],
  Lu: [
    { massNumber: 175, mass: 174.9407752, abundance: 0.97401 },
    { massNumber: 176, mass: 175.9426897, abundance: 0.02599 },
  ],
  Hf: [
    { massNumber: 174, mass: 173.9400461, abundance: 0.0016 },
    { massNumber: 176, mass: 175.9414076, abundance: 0.0526 },
    { massNumber: 177, mass: 176.9432277, abundance: 0.1860 },
    { massNumber: 178, mass: 177.9437058, abundance: 0.2728 },
    { massNumber: 179, mass: 178.9458232, abundance: 0.1362 },
    { massNumber: 180, mass: 179.9465570, abundance: 0.3508 },
  ],
  Ta: [
    { massNumber: 180, mass: 179.9474648, abundance: 0.0001201 },
    { massNumber: 181, mass: 180.9479958, abundance: 0.9998799 },
  ],
  Re: [
    { massNumber: 185, mass: 184.9529545, abundance: 0.3740 },
    { massNumber: 187, mass: 186.9557501, abundance: 0.6260 },
  ],
  Os: [
    { massNumber: 184, mass: 183.9524885, abundance: 0.0002 },
    { massNumber: 186, mass: 185.9538350, abundance: 0.0159 },
    { massNumber: 187, mass: 186.9557474, abundance: 0.0196 },
    { massNumber: 188, mass: 187.9558352, abundance: 0.1324 },
    { massNumber: 189, mass: 188.9581442, abundance: 0.1615 },
    { massNumber: 190, mass: 189.9584437, abundance: 0.2626 },
    { massNumber: 192, mass: 191.9614770, abundance: 0.4078 },
  ],
  Ir: [
    { massNumber: 191, mass: 190.9605893, abundance: 0.373 },
    { massNumber: 193, mass: 192.9629216, abundance: 0.627 },
  ],
  Tl: [
    { massNumber: 203, mass: 202.9723446, abundance: 0.2952 },
    { massNumber: 205, mass: 204.9744278, abundance: 0.7048 },
  ],
  Bi: [
    { massNumber: 209, mass: 208.9803991, abundance: 1 },
  ],
  Th: [
    { massNumber: 232, mass: 232.0380558, abundance: 1 },
  ],
  Pa: [
    { massNumber: 231, mass: 231.0358842, abundance: 1 },
  ],
  U: [
    { massNumber: 234, mass: 234.0409523, abundance: 0.000054 },
    { massNumber: 235, mass: 235.0439301, abundance: 0.007204 },
    { massNumber: 238, mass: 238.0507884, abundance: 0.992742 },
  ],
};

function isotopesFor(symbol: string): readonly IsotopeNuclide[] {
  if (Object.hasOwn(STABLE_ISOTOPES, symbol)) {
    return STABLE_ISOTOPES[symbol]!;
  }
  const el = elementBySymbol(symbol);
  if (el) {
    return [{ massNumber: Math.round(el.mass), mass: el.mass, abundance: 1 }];
  }
  fail('unknownElement', { symbol });
}

function mostAbundantMass(symbol: string): number {
  const iso = isotopesFor(symbol);
  let best = iso[0]!;
  for (let i = 1; i < iso.length; i++) {
    const cur = iso[i]!;
    if (cur.abundance > best.abundance) best = cur;
  }
  return best.mass;
}

/** Exact monoisotopic mass (Da) using the most abundant stable isotope of each element. */
export function monoisotopicMass(counts: Readonly<Record<string, number>>): number {
  let total = 0;
  for (const sym of Object.keys(counts)) {
    const n = counts[sym]!;
    requireNonNegative(n, sym);
    if (n === 0) continue;
    total += mostAbundantMass(sym) * n;
  }
  return total;
}

/** Standard ESI/MALDI HRMS adduct m/z values accounting for electron mass. */
export function adductMasses(counts: Readonly<Record<string, number>>): AdductMassMap {
  const m = monoisotopicMass(counts);
  const mH = STABLE_ISOTOPES['H']![0]!.mass;
  const mC = STABLE_ISOTOPES['C']![0]!.mass;
  const mN = STABLE_ISOTOPES['N']![0]!.mass;
  const mO = STABLE_ISOTOPES['O']![0]!.mass;
  const mNa = STABLE_ISOTOPES['Na']![0]!.mass;
  const mCl = STABLE_ISOTOPES['Cl']![0]!.mass;
  const mK = STABLE_ISOTOPES['K']![0]!.mass;
  const me = ELECTRON_MASS;

  return {
    '[M+H]+': m + mH - me,
    '[M+Na]+': m + mNa - me,
    '[M+K]+': m + mK - me,
    '[M+NH4]+': m + mN + 4 * mH - me,
    '[M-H]-': m - mH + me,
    '[M+Cl]-': m + mCl + me,
    '[M+HCOO]-': m + mH + mC + 2 * mO + me,
    '[M+2H]2+': (m + 2 * mH - 2 * me) / 2,
  };
}

interface RawPeak {
  mass: number;
  prob: number;
}

function mergeAndPrune(
  raw: RawPeak[],
  resolution: number,
  pruneRatio: number,
): RawPeak[] {
  if (raw.length === 0) return [];
  raw.sort((a, b) => a.mass - b.mass);

  const merged: RawPeak[] = [];
  let curMassWeighted = raw[0]!.mass * raw[0]!.prob;
  let curProb = raw[0]!.prob;
  let curRefMass = raw[0]!.mass;

  for (let i = 1; i < raw.length; i++) {
    const p = raw[i]!;
    if (p.mass - curRefMass <= resolution) {
      curMassWeighted += p.mass * p.prob;
      curProb += p.prob;
    } else {
      merged.push({ mass: curMassWeighted / curProb, prob: curProb });
      curMassWeighted = p.mass * p.prob;
      curProb = p.prob;
      curRefMass = p.mass;
    }
  }
  merged.push({ mass: curMassWeighted / curProb, prob: curProb });

  let maxProb = 0;
  for (let i = 0; i < merged.length; i++) {
    const p = merged[i]!.prob;
    if (p > maxProb) maxProb = p;
  }
  const cutoff = maxProb * pruneRatio;
  const kept: RawPeak[] = [];
  for (let i = 0; i < merged.length; i++) {
    if (merged[i]!.prob >= cutoff) kept.push(merged[i]!);
  }
  return kept;
}

function convolve(
  a: readonly RawPeak[],
  b: readonly RawPeak[],
  resolution: number,
  pruneRatio: number,
): RawPeak[] {
  // Bound intermediate allocation before a combinatorial expansion can freeze the UI.
  if (a.length * b.length > 600_000) throw new RangeError('isotopeExpansion');
  const out: RawPeak[] = [];
  let maxA = 0;
  for (let i = 0; i < a.length; i++) if (a[i]!.prob > maxA) maxA = a[i]!.prob;
  let maxB = 0;
  for (let j = 0; j < b.length; j++) if (b[j]!.prob > maxB) maxB = b[j]!.prob;
  const pairCutoff = maxA * maxB * pruneRatio * 0.1;

  for (let i = 0; i < a.length; i++) {
    const ai = a[i]!;
    for (let j = 0; j < b.length; j++) {
      const bj = b[j]!;
      const prob = ai.prob * bj.prob;
      if (prob >= pairCutoff) {
        out.push({ mass: ai.mass + bj.mass, prob });
      }
    }
  }
  return mergeAndPrune(out, resolution, pruneRatio);
}

function polyPower(
  base: readonly RawPeak[],
  exp: number,
  resolution: number,
  pruneRatio: number,
): RawPeak[] {
  let result: RawPeak[] = [{ mass: 0, prob: 1 }];
  let power: RawPeak[] = base.map((p) => ({ mass: p.mass, prob: p.prob }));
  let e = exp;
  while (e > 0) {
    if ((e & 1) === 1) {
      result = convolve(result, power, resolution, pruneRatio);
    }
    e >>>= 1;
    if (e > 0) {
      power = convolve(power, power, resolution, pruneRatio);
    }
  }
  return result;
}

/**
 * Compute HRMS fine isotope distribution via pruned polynomial convolution
 * (binary exponentiation per element, peaks within `resolution` Da merged,
 * intensities normalized to base peak = 100%).
 */
export function isotopeDistribution(
  counts: Readonly<Record<string, number>>,
  options: IsotopeDistributionOptions = {},
): IsotopeDistributionResult {
  const threshold = options.threshold ?? 1e-4;
  const resolution = options.resolution ?? 0.001;
  const maxPeaks = options.maxPeaks ?? 64;

  requireFinite(threshold, 'threshold');
  requirePositive(resolution, 'resolution');
  if (!Number.isInteger(maxPeaks) || maxPeaks < 1) {
    fail('mustBePositive', { name: 'maxPeaks', value: maxPeaks });
  }

  const pruneRatio = Math.max(1e-12, threshold * 1e-2);
  let dist: RawPeak[] = [{ mass: 0, prob: 1 }];
  let mono = 0;
  let avg = 0;

  for (const sym of Object.keys(counts)) {
    const n = counts[sym]!;
    requireNonNegative(n, sym);
    if (!Number.isInteger(n)) {
      fail('mustBeInteger', { name: sym, value: n });
    }
    if (n === 0) continue;

    const nuclides = isotopesFor(sym);
    mono += mostAbundantMass(sym) * n;
    let elemAvg = 0;
    const base: RawPeak[] = [];
    for (let i = 0; i < nuclides.length; i++) {
      const nuc = nuclides[i]!;
      elemAvg += nuc.mass * nuc.abundance;
      base.push({ mass: nuc.mass, prob: nuc.abundance });
    }
    avg += elemAvg * n;

    if (base.length === 1) {
      const shift = base[0]!.mass * n;
      for (let i = 0; i < dist.length; i++) {
        dist[i]!.mass += shift;
      }
    } else {
      const elemDist = polyPower(base, n, resolution, pruneRatio);
      dist = convolve(dist, elemDist, resolution, pruneRatio);
    }
  }

  let maxProb = 0;
  let basePeakMass = mono;
  for (let i = 0; i < dist.length; i++) {
    const p = dist[i]!;
    if (p.prob > maxProb) {
      maxProb = p.prob;
      basePeakMass = p.mass;
    }
  }

  const filtered = dist.filter((p) => maxProb > 0 && p.prob / maxProb >= threshold);
  let selected = filtered;
  if (selected.length > maxPeaks) {
    selected = [...selected].sort((a, b) => b.prob - a.prob).slice(0, maxPeaks);
    selected.sort((a, b) => a.mass - b.mass);
  }

  const peaks: IsotopePeak[] = selected.map((p) => ({
    mass: p.mass,
    intensity: maxProb > 0 ? (p.prob / maxProb) * 100 : 100,
    probability: p.prob,
  }));

  return {
    monoisotopic: mono,
    averageMass: avg,
    basePeakMass,
    peaks,
  };
}
