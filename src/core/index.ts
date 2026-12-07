/**
 * Public barrel for Lab Calc v3 pure TypeScript scientific core.
 * Zero DOM / React / Node / storage dependencies.
 */
export * from './errors';
export * from './branded';
export * from './linalg-opt';
export * from './stats-dist';
export * from './units';
export {
  evaluate,
  isExpressionFragment,
  looksLikeExpression,
  normalizeExpression,
  tryEvaluate,
} from './expression';
export type {
  ExpressionVariable,
  ExpressionVars,
  EvaluationResult,
} from './expression';
export * from './elements';
export * from './formula';
export * from './aqueous';
export * from './equilibrium';
export * from './physical-electro';
export * from './spectro-calib';
export * from './kinetics';
export * from './uncertainty';
export * from './molbio';
export * from './bench';
