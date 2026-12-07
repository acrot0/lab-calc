/**
 * Dimensional arithmetic expression evaluator.
 *
 * No `eval`, no `Function`, zero DOM/React/Node/storage dependencies.
 * Every dimensionless ratio carries its true SI scale (`toSiValue(q)`) into
 * transcendental functions, powers, factorials, percentages, and modulo;
 * caller variables (`ans`) resolve their true unit scale; `cbrt` supports
 * negative real operands; all table lookups use `Object.hasOwn`.
 */

import { arrayMax, arrayMin, hypotSafe } from './branded';
import { CalcError, fail } from './errors';
import {
  DIMENSIONS,
  EXPONENTS,
  REGISTRY,
  TEMPERATURE_UNITS,
  UNITS,
  addExponents,
  dimensionFromExponents,
  displayFactor,
  isDimensionless,
  nameExponents,
  subtractExponents,
  type ExponentVector,
} from './units';

export interface ExpressionVariable {
  readonly value: number;
  readonly unit?: string | null;
  readonly exponents?: ReadonlyArray<number> | null;
}

export type ExpressionVars = Readonly<Record<string, ExpressionVariable>>;

export interface EvaluationResult {
  readonly value: number;
  readonly unit: string | null;
  readonly dimension: string | null;
  readonly dimensionless: boolean;
  readonly exponents: ExponentVector;
}

interface Quantity {
  readonly value: number;
  readonly exp: ExponentVector;
  readonly unit: string | null;
  readonly scale: number;
  readonly literal: boolean;
}

const ZERO_EXP: ExponentVector = [0, 0, 0, 0, 0, 0];

function quantity(
  value: number,
  exp: ExponentVector,
  unit: string | null,
  scale: number,
  literal = true,
): Quantity {
  return { value, exp, unit, scale, literal };
}

function scalar(value: number): Quantity {
  return quantity(value, ZERO_EXP, null, 1, false);
}

/** True SI magnitude (also the exact dimensionless numeric value when `exp === 0`). */
function toSiValue(q: Quantity): number {
  return q.value * q.scale;
}

function isTemperature(q: Quantity): boolean {
  if (q.unit === null) return false;
  if (Object.hasOwn(TEMPERATURE_UNITS, q.unit)) return true;
  if (Object.hasOwn(UNITS, q.unit)) {
    const dim = UNITS[q.unit]!.dim;
    return Object.hasOwn(DIMENSIONS, dim) && DIMENSIONS[dim]!.affine;
  }
  return false;
}

function scaleExp(exp: ExponentVector, factor: number): ExponentVector {
  return [
    exp[0] * factor,
    exp[1] * factor,
    exp[2] * factor,
    exp[3] * factor,
    exp[4] * factor,
    exp[5] * factor,
  ];
}

function unitFactorWithinDim(dimId: string, symbol: string): number | null {
  const spec = REGISTRY.find((d) => d.id === dimId);
  const u = spec?.units.find(
    (x) => x.sym === symbol || (x.aka !== undefined && x.aka.includes(symbol)),
  );
  return u?.factor ?? null;
}

const CONSTANTS: Readonly<Record<string, number>> = {
  pi: Math.PI,
  e: Math.E,
};

type ScalarFn = (args: readonly number[]) => number;

const FUNCTIONS: Readonly<Record<string, ScalarFn>> = {
  sin: (xs) => Math.sin(xs[0]!),
  cos: (xs) => Math.cos(xs[0]!),
  tan: (xs) => Math.tan(xs[0]!),
  asin: (xs) => Math.asin(xs[0]!),
  acos: (xs) => Math.acos(xs[0]!),
  atan: (xs) => Math.atan(xs[0]!),
  sinh: (xs) => Math.sinh(xs[0]!),
  cosh: (xs) => Math.cosh(xs[0]!),
  tanh: (xs) => Math.tanh(xs[0]!),
  asinh: (xs) => Math.asinh(xs[0]!),
  acosh: (xs) => Math.acosh(xs[0]!),
  atanh: (xs) => Math.atanh(xs[0]!),
  ln: (xs) => Math.log(xs[0]!),
  log: (xs) => Math.log10(xs[0]!),
  log2: (xs) => Math.log2(xs[0]!),
  log10: (xs) => Math.log10(xs[0]!),
  exp: (xs) => Math.exp(xs[0]!),
  expm1: (xs) => Math.expm1(xs[0]!),
  log1p: (xs) => Math.log1p(xs[0]!),
  abs: (xs) => Math.abs(xs[0]!),
  round: (xs) => Math.round(xs[0]!),
  floor: (xs) => Math.floor(xs[0]!),
  ceil: (xs) => Math.ceil(xs[0]!),
  trunc: (xs) => Math.trunc(xs[0]!),
  sign: (xs) => Math.sign(xs[0]!),
  atan2: (xs) => Math.atan2(xs[0]!, xs[1]!),
  hypot: (xs) => hypotSafe(xs),
  min: (xs) => arrayMin(xs),
  max: (xs) => arrayMax(xs),
};

/** `null` = variadic (`>= 1` arguments). Unlisted functions take 1 argument. */
const ARITY: Readonly<Record<string, number | null>> = {
  atan2: 2,
  hypot: null,
  min: null,
  max: null,
};

const ROOTS: Readonly<Record<string, number>> = {
  sqrt: 0.5,
  cbrt: 1 / 3,
};

const CALLABLE = new Set<string>([...Object.keys(FUNCTIONS), ...Object.keys(ROOTS)]);
const WORD_OPERATORS = new Set<string>(['mod']);

const DOMAINS: Readonly<Record<string, (x: number) => boolean>> = {
  ln: (x) => x > 0,
  log: (x) => x > 0,
  log2: (x) => x > 0,
  log10: (x) => x > 0,
  asin: (x) => x >= -1 && x <= 1,
  acos: (x) => x >= -1 && x <= 1,
};

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) fail('functionDomain', { fn: '!' });
  if (n > 170) fail('functionDomain', { fn: '!' });
  let out = 1;
  for (let i = 2; i <= n; i++) out *= i;
  return out;
}

function applyFunction(name: string, args: readonly Quantity[]): Quantity {
  const arg = args[0]!;

  if (Object.hasOwn(ROOTS, name)) {
    if (args.length !== 1) fail('functionArity', { fn: name, got: args.length, want: 1 });
    if (name === 'sqrt') {
      if (isDimensionless(arg.exp)) {
        const v = toSiValue(arg);
        if (v < 0) fail('functionDomain', { fn: 'sqrt' });
        return scalar(Math.sqrt(v));
      }
      if (arg.value < 0) fail('functionDomain', { fn: 'sqrt' });
      return quantity(
        Math.sqrt(arg.value),
        scaleExp(arg.exp, 0.5),
        arg.unit,
        Math.sqrt(arg.scale),
        false,
      );
    }
    // cbrt: valid on all real numbers including negative values!
    if (isDimensionless(arg.exp)) {
      return scalar(Math.cbrt(toSiValue(arg)));
    }
    return quantity(
      Math.cbrt(arg.value),
      scaleExp(arg.exp, 1 / 3),
      arg.unit,
      Math.cbrt(arg.scale),
      false,
    );
  }

  const want = Object.hasOwn(ARITY, name) ? ARITY[name]! : 1;
  if (want === null ? args.length < 1 : args.length !== want) {
    fail('functionArity', { fn: name, got: args.length, want: want ?? '≥1' });
  }

  // Every non-root function requires dimensionless arguments and operates on true scaled values
  const scaledValues = new Array<number>(args.length);
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!isDimensionless(a.exp)) {
      fail('functionNotDimensionless', { fn: name, unit: a.unit ?? nameExponents(a.exp) });
    }
    scaledValues[i] = toSiValue(a);
  }

  if (Object.hasOwn(DOMAINS, name) && !DOMAINS[name]!(scaledValues[0]!)) {
    fail('functionDomain', { fn: name });
  }

  if (!Object.hasOwn(FUNCTIONS, name)) {
    fail('expressionSyntax', { at: name });
  }
  const out = FUNCTIONS[name]!(scaledValues);
  if (!Number.isFinite(out)) fail('functionDomain', { fn: name });
  return scalar(out);
}

/* ==========================================================================
   Typography Normalization & Tokenizer
   ========================================================================== */

const CHAR_ALIASES = new Map<string, string>(
  Object.entries({
    '×': '*', '⨯': '*', '⨉': '*', '∙': '*',
    '⋅': '*', '·': '*', '∗': '*', '＊': '*',
    '÷': '/', '∕': '/', '⁄': '/', '／': '/',
    '−': '-', '–': '-', '—': '-', '―': '-',
    '‒': '-', '﹣': '-', '－': '-',
    '＋': '+',
    '，': ',', '％': '%',
    '（': '(', '）': ')', '．': '.',
    '\u00a0': ' ', '\u2002': ' ', '\u2003': ' ', '\u2007': ' ',
    '\u2009': ' ', '\u202f': ' ', '\u3000': ' ',
    'μ': 'µ', 'Ω': 'Ω', 'Å': 'Å',
  }),
);

const SUPERSCRIPTS = new Map<string, string>(
  Object.entries({
    '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
    '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
    '⁺': '+', '⁻': '-',
  }),
);

/** Rewrite pasted typographic operators, fullwidth characters, and superscripts. */
export function normalizeExpression(source: unknown): string {
  const text = String(source ?? '');
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const sup = SUPERSCRIPTS.get(c);
    if (sup !== undefined) {
      let digits = sup;
      while (i + 1 < text.length && SUPERSCRIPTS.has(text[i + 1]!)) {
        i += 1;
        digits += SUPERSCRIPTS.get(text[i]!)!;
      }
      out += `^${digits}`;
      continue;
    }

    const code = c.charCodeAt(0);
    if (code >= 0xff10 && code <= 0xff19) {
      out += String.fromCharCode(code - 0xff10 + 0x30);
      continue;
    }
    if (code >= 0xff21 && code <= 0xff3a) {
      out += String.fromCharCode(code - 0xff21 + 0x41);
      continue;
    }
    if (code >= 0xff41 && code <= 0xff5a) {
      out += String.fromCharCode(code - 0xff41 + 0x61);
      continue;
    }

    out += CHAR_ALIASES.get(c) ?? c;
  }

  return out.replace(/(\d)[ \t](?=\d{3}(?!\d))/g, '$1');
}

const IDENT_START = /[A-Za-z_µÅΩ°‰]/;
const IDENT_FULL = /^[A-Za-z_µÅΩ°‰][A-Za-z0-9_µÅΩ°‰]*/;
const PLAIN_NUMBER = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/;
const GROUPED_NUMBER = /^[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/;

type Token =
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'ident'; readonly value: string }
  | { readonly type: '+' | '-' | '*' | '/' | '^' | '(' | ')' | '!' | '%' | ','; readonly value?: undefined };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === ' ' || c === '\t' || c === '\n') {
      i++;
      continue;
    }

    if ((c >= '0' && c <= '9') || c === '.') {
      const rest = src.slice(i);
      const plain = PLAIN_NUMBER.exec(rest);
      const grouped = GROUPED_NUMBER.exec(rest);
      const m = grouped && (!plain || grouped[0].length > plain[0].length) ? grouped : plain;
      if (!m) fail('expressionSyntax', { at: src.slice(i, i + 12) });
      tokens.push({ type: 'number', value: Number.parseFloat(m[0].replace(/,/g, '')) });
      i += m[0].length;
      continue;
    }

    if (src.startsWith('%w/v', i)) {
      tokens.push({ type: 'ident', value: '%w/v' });
      i += 4;
      continue;
    }

    if (IDENT_START.test(c)) {
      const m = IDENT_FULL.exec(src.slice(i));
      if (!m) fail('expressionSyntax', { at: c });
      tokens.push({ type: 'ident', value: m[0] });
      i += m[0].length;
      continue;
    }

    if (c === '%') {
      tokens.push({ type: '%' });
      i++;
      continue;
    }

    if (c === '*' && src[i + 1] === '*') {
      tokens.push({ type: '^' });
      i += 2;
      continue;
    }

    if (c === ',') {
      tokens.push({ type: ',' });
      i++;
      continue;
    }

    if (
      c === '+' ||
      c === '-' ||
      c === '*' ||
      c === '/' ||
      c === '^' ||
      c === '(' ||
      c === ')' ||
      c === '!'
    ) {
      tokens.push({ type: c });
      i++;
      continue;
    }

    fail('expressionSyntax', { at: c });
  }
  return tokens;
}

/* ==========================================================================
   Recursive-Descent Parser & Dimensional Evaluator
   ========================================================================== */

function sameExponents(a: ExponentVector, b: ExponentVector): boolean {
  return (
    a[0] === b[0] &&
    a[1] === b[1] &&
    a[2] === b[2] &&
    a[3] === b[3] &&
    a[4] === b[4] &&
    a[5] === b[5]
  );
}

function parse(tokens: readonly Token[], vars?: ExpressionVars): Quantity {
  let pos = 0;
  let unitSuffix = true;

  const peek = (): Token | undefined => tokens[pos];
  const eat = (type: Token['type']): Token | null => {
    const tk = tokens[pos];
    if (tk !== undefined && tk.type === type) {
      pos++;
      return tk;
    }
    return null;
  };

  const eatWord = (word: string): boolean => {
    const tk = tokens[pos];
    if (tk !== undefined && tk.type === 'ident' && tk.value === word) {
      pos++;
      return true;
    }
    return false;
  };

  function factorOfUnit(name: string): number {
    if (!Object.hasOwn(UNITS, name)) fail('unknownUnit', { unit: name });
    return UNITS[name]!.factor;
  }

  function exponentsOfUnit(name: string): ExponentVector {
    if (Object.hasOwn(UNITS, name)) {
      const dim = UNITS[name]!.dim;
      if (Object.hasOwn(DIMENSIONS, dim) && DIMENSIONS[dim]!.affine) {
        fail('temperatureInExpression', { unit: name });
      }
    }
    if (Object.hasOwn(TEMPERATURE_UNITS, name)) {
      fail('temperatureInExpression', { unit: name });
    }
    if (!Object.hasOwn(UNITS, name)) fail('unknownUnit', { unit: name });
    const dim = UNITS[name]!.dim;
    if (!Object.hasOwn(EXPONENTS, dim)) fail('unitNotInExpressions', { unit: name });
    return EXPONENTS[dim]!;
  }

  const negate = (q: Quantity): Quantity => quantity(-q.value, q.exp, q.unit, q.scale, false);

  function atom(): Quantity {
    const tk = peek();

    if (tk?.type === 'number') {
      pos++;
      const next = unitSuffix ? peek() : undefined;
      if (next?.type === 'ident') {
        const followedByParen = tokens[pos + 1]?.type === '(';
        if (CALLABLE.has(next.value) && followedByParen) {
          fail('expressionSyntax', { at: `${tk.value}${next.value}` });
        }
        if (WORD_OPERATORS.has(next.value)) {
          return quantity(tk.value, ZERO_EXP, null, 1, true);
        }
        pos++;
        return quantity(
          tk.value,
          exponentsOfUnit(next.value),
          next.value,
          factorOfUnit(next.value),
          true,
        );
      }
      return quantity(tk.value, ZERO_EXP, null, 1, true);
    }

    if (tk?.type === 'ident') {
      pos++;

      if (vars && Object.hasOwn(vars, tk.value)) {
        const v = vars[tk.value]!;
        const exps: ExponentVector = v.exponents
          ? [
              v.exponents[0] ?? 0,
              v.exponents[1] ?? 0,
              v.exponents[2] ?? 0,
              v.exponents[3] ?? 0,
              v.exponents[4] ?? 0,
              v.exponents[5] ?? 0,
            ]
          : ZERO_EXP;
        const unit = v.unit ?? null;
        let varScale = 1;
        if (unit !== null && Object.hasOwn(UNITS, unit)) {
          const entry = UNITS[unit]!;
          const dimFromExp = dimensionFromExponents(exps);
          if (dimFromExp !== null && entry.dim !== dimFromExp) {
            varScale = unitFactorWithinDim(dimFromExp, unit) ?? entry.factor;
          } else {
            varScale = entry.factor;
          }
        }
        return quantity(v.value, exps, unit, varScale, true);
      }

      if (Object.hasOwn(CONSTANTS, tk.value)) {
        return scalar(CONSTANTS[tk.value]!);
      }

      if (CALLABLE.has(tk.value) && !Object.hasOwn(UNITS, tk.value) && peek()?.type !== '(') {
        fail('expressionSyntax', { at: `${tk.value} needs (` });
      }

      if (CALLABLE.has(tk.value) && peek()?.type === '(') {
        const name = tk.value;
        eat('(');
        const args: Quantity[] = [expression()];
        while (eat(',')) args.push(expression());
        if (!eat(')')) fail('expressionSyntax', { at: 'missing )' });
        return applyFunction(name, args);
      }

      if (WORD_OPERATORS.has(tk.value)) {
        fail('expressionSyntax', { at: `${tk.value} needs a value before it` });
      }

      return quantity(1, exponentsOfUnit(tk.value), tk.value, factorOfUnit(tk.value), true);
    }

    if (eat('(')) {
      const outer = unitSuffix;
      unitSuffix = true;
      let inner: Quantity;
      try {
        inner = expression();
      } finally {
        unitSuffix = outer;
      }
      if (!eat(')')) fail('expressionSyntax', { at: 'missing )' });
      return inner;
    }

    if (tk?.type === '-') {
      pos++;
      return negate(unary());
    }
    if (tk?.type === '+') {
      pos++;
      return unary();
    }

    fail('expressionSyntax', { at: tk ? String(tk.value ?? tk.type) : 'end of input' });
  }

  function postfix(): Quantity {
    let base = atom();
    while (eat('!')) {
      if (!isDimensionless(base.exp)) {
        fail('functionNotDimensionless', { fn: '!', unit: base.unit ?? nameExponents(base.exp) });
      }
      base = scalar(factorial(toSiValue(base)));
    }
    return base;
  }

  function power(): Quantity {
    let base = postfix();
    while (eat('^')) {
      unitSuffix = false;
      let exp: Quantity;
      try {
        exp = unary();
      } finally {
        unitSuffix = true;
      }
      if (!isDimensionless(exp.exp)) {
        fail('exponentNotDimensionless', { unit: exp.unit ?? '' });
      }
      const n = toSiValue(exp);
      if (!Number.isFinite(n)) fail('expressionSyntax', { at: 'exponent' });

      if (isDimensionless(base.exp)) {
        base = scalar(toSiValue(base) ** n);
      } else {
        base = quantity(
          base.value ** n,
          scaleExp(base.exp, n),
          base.unit,
          base.scale ** n,
          false,
        );
      }

      const after = unitSuffix ? peek() : undefined;
      if (after?.type === 'ident' && !WORD_OPERATORS.has(after.value) && Object.hasOwn(UNITS, after.value)) {
        pos++;
        const mag = isDimensionless(base.exp) ? toSiValue(base) : base.value;
        base = quantity(
          mag,
          exponentsOfUnit(after.value),
          after.value,
          factorOfUnit(after.value),
          false,
        );
      }
    }
    return base;
  }

  function unary(): Quantity {
    if (eat('-')) return negate(unary());
    if (eat('+')) return unary();
    return power();
  }

  function percent(): Quantity {
    let v = power();
    while (eat('%')) {
      if (!isDimensionless(v.exp)) {
        fail('functionNotDimensionless', { fn: '%', unit: v.unit ?? nameExponents(v.exp) });
      }
      v = scalar(toSiValue(v) / 100);
    }
    return v;
  }

  function term(): Quantity {
    let left = percent();
    for (;;) {
      if (eat('*')) {
        const right = percent();
        left = quantity(
          left.value * right.value,
          addExponents(left.exp, right.exp),
          left.unit ?? right.unit,
          left.scale * right.scale,
          false,
        );
      } else if (eat('/')) {
        const right = percent();
        if (right.value === 0) fail('divideByZero', {});
        left = quantity(
          left.value / right.value,
          subtractExponents(left.exp, right.exp),
          left.unit ?? right.unit,
          left.scale / right.scale,
          false,
        );
      } else if (eatWord('mod')) {
        const right = percent();
        if (!isDimensionless(left.exp) || !isDimensionless(right.exp)) {
          fail('functionNotDimensionless', { fn: 'mod', unit: left.unit ?? right.unit ?? '' });
        }
        const rv = toSiValue(right);
        if (rv === 0) fail('divideByZero', {});
        left = scalar(toSiValue(left) % rv);
      } else {
        break;
      }
    }
    return left;
  }

  function expression(): Quantity {
    let left = term();
    for (;;) {
      const op = eat('+') ?? eat('-');
      if (!op) break;
      const right = term();
      if (isTemperature(left) || isTemperature(right)) {
        fail('temperatureInExpression', { unit: left.unit ?? right.unit });
      }
      if (!sameExponents(left.exp, right.exp)) {
        fail('incompatibleUnits', {
          from: left.unit ?? nameExponents(left.exp),
          to: right.unit ?? nameExponents(right.exp),
          fromDim: nameExponents(left.exp),
          toDim: nameExponents(right.exp),
        });
      }
      const a = toSiValue(left);
      const b = toSiValue(right);
      const sum = op.type === '+' ? a + b : a - b;
      left = quantity(sum, left.exp, left.unit ?? right.unit, 1, false);
    }
    return left;
  }

  const out = expression();
  if (pos < tokens.length) {
    const rem = peek()!;
    fail('expressionSyntax', { at: String(rem.value ?? rem.type) });
  }
  return out;
}

/* ==========================================================================
   Public Entry Points
   ========================================================================== */

export function evaluate(source: unknown, vars?: ExpressionVars): EvaluationResult {
  const text = normalizeExpression(source).trim();
  if (text === '') fail('expressionEmpty', {});
  const q = parse(tokenize(text), vars);
  const si = toSiValue(q);
  if (!Number.isFinite(si)) fail('expressionNotFinite', {});

  if (q.literal && q.unit !== null) {
    return {
      value: q.value,
      unit: q.unit,
      dimension: nameExponents(q.exp),
      dimensionless: isDimensionless(q.exp),
      exponents: q.exp,
    };
  }

  const dim = dimensionFromExponents(q.exp);
  if (dim !== null) {
    return {
      value: si / displayFactor(dim),
      unit: DIMENSIONS[dim]!.base,
      dimension: dim,
      dimensionless: false,
      exponents: q.exp,
    };
  }

  const dimless = isDimensionless(q.exp);
  return {
    value: si,
    unit: dimless ? null : nameExponents(q.exp),
    dimension: dimless ? null : nameExponents(q.exp),
    dimensionless: dimless,
    exponents: q.exp,
  };
}

export function tryEvaluate(source: unknown, vars?: ExpressionVars): EvaluationResult | null {
  try {
    return evaluate(source, vars);
  } catch {
    return null;
  }
}

const PROBE_QUANTITY: ExpressionVariable = {
  value: 1,
  unit: null,
  exponents: ZERO_EXP,
};

function parseable(source: string): boolean {
  try {
    evaluate(source, { ans: PROBE_QUANTITY });
    return true;
  } catch (e: unknown) {
    const code = e instanceof CalcError ? e.code : (e as { code?: string } | null)?.code;
    return code !== 'expressionSyntax' && code !== 'expressionEmpty';
  }
}

export function isExpressionFragment(fragment: unknown): boolean {
  const raw = String(fragment ?? '');
  const forms = raw.trim() === raw ? [raw] : [raw, raw.trim()];
  const probes: ReadonlyArray<(t: string) => string> = [
    (t) => t,
    (t) => `${t}1)`,
    (t) => `1${t}`,
    (t) => `1${t}1`,
    (t) => `2${t}3`,
    (t) => `(1${t}`,
    (t) => `min(1${t}2)`,
    (t) => `${t}1,2)`,
  ];
  return forms.some((f) => probes.some((probe) => parseable(probe(f))));
}

export function looksLikeExpression(source: unknown): boolean {
  return /[+\-*/^()!%]/.test(String(source ?? ''));
}

export { dimensionFromExponents };
