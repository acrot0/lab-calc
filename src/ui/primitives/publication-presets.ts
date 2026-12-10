interface PublicationPresetSpec {
  readonly widthMm: number;
  readonly heightMm: number;
  readonly label: string;
  readonly textPt: readonly [tick: number, axis: number, title: number];
  readonly font: string;
}

const SANS = 'Arial, Helvetica, sans-serif';

export const PUBLICATION_PRESETS = {
  'nature-single': { widthMm: 89, heightMm: 62, label: 'Nature · 89 mm', textPt: [7, 8, 9], font: SANS },
  'acs-single': { widthMm: 84, heightMm: 58, label: 'ACS · 84 mm', textPt: [7, 8, 9], font: SANS },
  'nature-double': { widthMm: 183, heightMm: 96, label: 'Nature · 183 mm', textPt: [8, 9, 10], font: SANS },
  'gbt-zh': { widthMm: 75, heightMm: 56, label: 'GB/T 中文 · 75 mm', textPt: [7.5, 8.5, 9.5], font: 'Songti SC, SimSun, Noto Serif CJK SC, serif, sans-serif' },
} as const satisfies Record<string, PublicationPresetSpec>;

export type PublicationPreset = keyof typeof PUBLICATION_PRESETS;

export interface PublicationSvgOptions {
  readonly preset?: PublicationPreset;
  readonly widthMm?: number;
  readonly heightMm?: number;
}
