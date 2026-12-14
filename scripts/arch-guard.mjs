#!/usr/bin/env node
/**
 * Unified architecture, quality, licence, icon, and design guard for Lab Calc.
 *
 * Replaces: check-imports.mjs, check-dead-exports.mjs, check-icons.mjs,
 * check-licences.mjs, and audit-design.mjs in a single TypeScript-AST pass.
 *
 * Usage:
 *   node scripts/arch-guard.mjs
 *   node scripts/arch-guard.mjs --only=imports|exports|icons|licences|design|purity|docs
 *   node scripts/arch-guard.mjs --strict-v3
 *   node scripts/arch-guard.mjs --verbose
 *   node scripts/arch-guard.mjs --only=licences --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const START_MS = performance.now();

const args = process.argv.slice(2);
const VERBOSE = args.includes('--verbose');
const AS_JSON = args.includes('--json');

const V5_CHECKS = ['darkroom-spectrum','v5-module-ceiling','core-purity'];
const ALL_CHECKS = [...V5_CHECKS, 'imports', 'exports', 'purity', 'icons', 'licences', 'design', 'docs'];
const requested = new Set();
for (const a of args) {
  if (a.startsWith('--only=')) {
    for (const part of a.slice('--only='.length).split(',')) {
      const k = part.trim();
      if (k) requested.add(k);
    }
  }
}
if (requested.size === 0) {
  for (const k of ALL_CHECKS) requested.add(k);
} else {
  for (const k of requested) {
    if (!ALL_CHECKS.includes(k)) {
      console.error(`arch-guard: unknown check "${k}". Valid: ${ALL_CHECKS.join(', ')}`);
      process.exit(2);
    }
  }
}

const toPosix = (p) => p.split(path.sep).join('/');
const relPath = (abs) => toPosix(path.relative(ROOT, abs));

function walkFiles(dir, pattern, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, pattern, out);
    else if (pattern.test(entry.name)) out.push(full);
  }
  return out;
}

function scriptKindFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.tsx') return ts.ScriptKind.TSX;
  if (ext === '.ts' || ext === '.mts') return ts.ScriptKind.TS;
  if (ext === '.jsx') return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

function lineOf(sf, pos) {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

// ---------------------------------------------------------------------------
// Single-pass TypeScript AST index over src/**/*.{js,jsx,mjs,ts,tsx}
// ---------------------------------------------------------------------------

const SRC_EXT_RE = /\.(?:js|jsx|mjs|ts|tsx)$/;
const RESOLVE_EXTS = ['.ts', '.tsx', '.mjs', '.js', '.jsx', '.css', '.json', '.svg'];

function resolveRelativeSpecifier(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;

  // TypeScript ESM convention: import './foo.js' -> './foo.ts' / './foo.tsx'
  const ext = path.extname(spec).toLowerCase();
  if (ext === '.js' || ext === '.mjs') {
    const stem = base.slice(0, -ext.length);
    for (const alt of ['.ts', '.tsx', '.mts', '.jsx']) {
      if (fs.existsSync(stem + alt) && fs.statSync(stem + alt).isFile()) return stem + alt;
    }
  }

  for (const e of RESOLVE_EXTS) {
    if (fs.existsSync(base + e) && fs.statSync(base + e).isFile()) return base + e;
  }
  if (fs.existsSync(base) && fs.statSync(base).isDirectory()) {
    for (const idx of ['index.ts', 'index.tsx', 'index.mjs', 'index.js', 'index.jsx']) {
      const candidate = path.join(base, idx);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
  }
  return null;
}

function isPropertyKeyOrAccessName(node) {
  const p = node.parent;
  if (!p) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === node) return true;
  if (ts.isPropertyAssignment(p) && p.name === node) return true;
  if (ts.isMethodDeclaration(p) && p.name === node) return true;
  if (ts.isGetAccessorDeclaration(p) && p.name === node) return true;
  if (ts.isSetAccessorDeclaration(p) && p.name === node) return true;
  if (ts.isPropertyDeclaration(p) && p.name === node) return true;
  if (ts.isPropertySignature(p) && p.name === node) return true;
  if (ts.isMethodSignature(p) && p.name === node) return true;
  if (ts.isLabeledStatement(p) && p.label === node) return true;
  if ((ts.isBreakStatement(p) || ts.isContinueStatement(p)) && p.label === node) return true;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) return true;
  if (ts.isJsxAttribute(p) && p.name === node) return true;
  return false;
}

function collectBindingNames(nameNode, target) {
  if (!nameNode) return;
  if (ts.isIdentifier(nameNode)) {
    target.add(nameNode.text);
  } else if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
    for (const el of nameNode.elements) {
      if (ts.isBindingElement(el)) collectBindingNames(el.name, target);
    }
  }
}

function isInsideImportDecl(node) {
  let cur = node.parent;
  while (cur) {
    if (ts.isImportDeclaration(cur)) return true;
    cur = cur.parent;
  }
  return false;
}

function isDeclarationIdentifier(node) {
  const p = node.parent;
  if (!p) return false;
  if (ts.isVariableDeclaration(p) && p.name === node) return true;
  if (ts.isFunctionDeclaration(p) && p.name === node) return true;
  if (ts.isClassDeclaration(p) && p.name === node) return true;
  if (ts.isParameter(p) && p.name === node) return true;
  if (ts.isBindingElement(p) && p.name === node) return true;
  if (ts.isInterfaceDeclaration(p) && p.name === node) return true;
  if (ts.isTypeAliasDeclaration(p) && p.name === node) return true;
  if (ts.isEnumDeclaration(p) && p.name === node) return true;
  if (ts.isTypeParameterDeclaration(p) && p.name === node) return true;
  if (ts.isCatchClause(p)) return true;
  return false;
}

function analyzeSourceFiles() {
  const srcDir = path.join(ROOT, 'src');
  const files = walkFiles(srcDir, SRC_EXT_RE);
  const parsed = [];

  for (const file of files) {
    const rel = relPath(file);
    const text = fs.readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindFor(file));

    const info = {
      file,
      rel,
      text,
      sf,
      imports: [],           // { spec, line, localNames: [{ name, kind, line }], isTypeOnly }
      dynamicImports: [],    // { spec, line, destructuredNames: [{ name, line }] }
      exports: [],           // { name, line, isTypeOnly }
      reExportSpecs: [],     // { spec, line }
      usedIdentifiers: new Set(),
      declaredNames: new Set(),
      bareCalls: [],         // { name, line }
      browserGlobals: [],    // { name, line }
      browserStorage: [],    // { name, line }
      qualifiedContexts: [], // { object, line }
      spreadMathCalls: [],   // { fn, line }
      unsafeCalls: [],       // { kind, line }
      hexLiterals: [],       // { value, line }
      svgStrokes: [],        // { value, line }
      svgColors: [],         // { attr, value, line }
    };

    const isJsxFile = rel.endsWith('.jsx') || rel.endsWith('.tsx');
    const isIllustrationFile = /^src\/ui\/components\/Illustrations\.[jt]sx?$/.test(rel);
    const isComponentOrTab = /^src\/ui\/(?:components|tabs)\//.test(rel);

    function visit(node) {
      // 1. Static ImportDeclaration
      if (ts.isImportDeclaration(node)) {
        const spec = ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : '';
        const line = lineOf(sf, node.getStart(sf));
        const localNames = [];
        const clause = node.importClause;
        const isTypeOnly = Boolean(clause?.isTypeOnly);
        if (clause) {
          if (clause.name) {
            localNames.push({ name: clause.name.text, kind: 'default', line: lineOf(sf, clause.name.getStart(sf)) });
          }
          if (clause.namedBindings) {
            if (ts.isNamespaceImport(clause.namedBindings)) {
              localNames.push({
                name: clause.namedBindings.name.text,
                kind: 'namespace',
                line: lineOf(sf, clause.namedBindings.name.getStart(sf)),
              });
            } else if (ts.isNamedImports(clause.namedBindings)) {
              for (const el of clause.namedBindings.elements) {
                localNames.push({
                  name: el.name.text,
                  imported: (el.propertyName ?? el.name).text,
                  kind: 'named',
                  line: lineOf(sf, el.name.getStart(sf)),
                });
              }
            }
          }
        }
        info.imports.push({ spec, line, localNames, isTypeOnly });
        return; // do not count import identifiers as uses
      }

      // 2. ExportDeclaration: export { a } from './b' or export * from './b' or export { a }
      if (ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          info.reExportSpecs.push({ spec: node.moduleSpecifier.text, line: lineOf(sf, node.getStart(sf)) });
          if (node.exportClause && ts.isNamedExports(node.exportClause)) {
            for (const el of node.exportClause.elements) {
              info.exports.push({
                name: el.name.text,
                line: lineOf(sf, el.name.getStart(sf)),
                isTypeOnly: Boolean(node.isTypeOnly || el.isTypeOnly),
              });
            }
          }
        } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          for (const el of node.exportClause.elements) {
            const localName = (el.propertyName ?? el.name).text;
            info.usedIdentifiers.add(localName);
            info.exports.push({
              name: el.name.text,
              line: lineOf(sf, el.name.getStart(sf)),
              isTypeOnly: Boolean(node.isTypeOnly || el.isTypeOnly),
            });
          }
        }
        return;
      }

      // 3. Exported declarations
      const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
      const hasExport = Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
      const hasDefault = Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword));
      const internal = hasExport && ts.getJSDocTags(node).some((tag) => tag.tagName.text === 'internal');

      if (ts.isFunctionDeclaration(node) && node.name) {
        info.declaredNames.add(node.name.text);
        if (hasExport && !hasDefault) {
          info.exports.push({ name: node.name.text, line: lineOf(sf, node.name.getStart(sf)), isTypeOnly: false, internal });
        }
      } else if (ts.isClassDeclaration(node) && node.name) {
        info.declaredNames.add(node.name.text);
        if (hasExport && !hasDefault) {
          info.exports.push({ name: node.name.text, line: lineOf(sf, node.name.getStart(sf)), isTypeOnly: false, internal });
        }
      } else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          const names = new Set();
          collectBindingNames(decl.name, names);
          for (const n of names) {
            info.declaredNames.add(n);
            if (hasExport) {
              info.exports.push({ name: n, line: lineOf(sf, decl.name.getStart(sf)), isTypeOnly: false, internal });
            }
          }
        }
      } else if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && node.name) {
        info.declaredNames.add(node.name.text);
        if (hasExport) {
          info.exports.push({ name: node.name.text, line: lineOf(sf, node.name.getStart(sf)), isTypeOnly: true });
        }
      } else if (ts.isEnumDeclaration(node) && node.name) {
        info.declaredNames.add(node.name.text);
        if (hasExport) {
          info.exports.push({ name: node.name.text, line: lineOf(sf, node.name.getStart(sf)), isTypeOnly: false });
        }
      } else if (ts.isParameter(node)) {
        collectBindingNames(node.name, info.declaredNames);
      } else if (ts.isCatchClause(node) && node.variableDeclaration) {
        collectBindingNames(node.variableDeclaration.name, info.declaredNames);
      }

      // 4. Call expressions: dynamic import(), bare calls, Math.min/max/hypot(...), eval, Function
      if (ts.isCallExpression(node)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          const arg0 = node.arguments[0];
          const spec = arg0 && ts.isStringLiteral(arg0) ? arg0.text : null;
          const destructuredNames = [];
          // Check `const { a, b } = await import(...)`
          let parent = node.parent;
          if (parent && ts.isAwaitExpression(parent)) parent = parent.parent;
          if (parent && ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name)) {
            for (const el of parent.name.elements) {
              if (ts.isIdentifier(el.name)) {
                destructuredNames.push({ name: el.name.text, line: lineOf(sf, el.name.getStart(sf)) });
              }
            }
          }
          info.dynamicImports.push({ spec, line: lineOf(sf, node.getStart(sf)), destructuredNames });
        } else if (ts.isIdentifier(node.expression)) {
          const fnName = node.expression.text;
          const line = lineOf(sf, node.expression.getStart(sf));
          info.bareCalls.push({ name: fnName, line });
          if (fnName === 'eval' || fnName === 'Function') {
            info.unsafeCalls.push({ kind: `${fnName}()`, line });
          }
        } else if (ts.isPropertyAccessExpression(node.expression)) {
          const obj = node.expression.expression;
          const prop = node.expression.name.text;
          if (ts.isIdentifier(obj) && obj.text === 'Math' && (prop === 'min' || prop === 'max' || prop === 'hypot')) {
            if (node.arguments.some((a) => ts.isSpreadElement(a))) {
              info.spreadMathCalls.push({ fn: `Math.${prop}(...)`, line: lineOf(sf, node.getStart(sf)) });
            }
          }
        }
      }

      // 5. `new Function(...)`
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Function') {
        info.unsafeCalls.push({ kind: 'new Function()', line: lineOf(sf, node.getStart(sf)) });
      }

      // 6. JSX attribute checks: dangerouslySetInnerHTML, Illustrations stroke/color checks
      if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name)) {
        const attrName = node.name.text;
        const line = lineOf(sf, node.getStart(sf));
        if (attrName === 'dangerouslySetInnerHTML') {
          info.unsafeCalls.push({ kind: 'dangerouslySetInnerHTML', line });
        }
        if (isIllustrationFile) {
          let rawVal = null;
          if (node.initializer) {
            if (ts.isStringLiteral(node.initializer)) {
              rawVal = node.initializer.text;
            } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
              const ex = node.initializer.expression;
              if (ts.isNumericLiteral(ex)) rawVal = ex.text;
              else if (ts.isStringLiteral(ex) || ts.isNoSubstitutionTemplateLiteral(ex)) rawVal = ex.text;
            }
          }
          if (rawVal !== null) {
            if (attrName === 'strokeWidth' || attrName === 'stroke-width') {
              info.svgStrokes.push({ value: rawVal, line });
            } else if (attrName === 'stroke' || attrName === 'fill' || attrName === 'stopColor' || attrName === 'stop-color') {
              info.svgColors.push({ attr: attrName, value: rawVal, line });
            }
          }
        }
      }

      // Storage is restricted even when accessed through an optional or computed property.
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const property = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
        const obj = node.expression;
        if (property && (ts.isIdentifier(property) || ts.isStringLiteralLike(property))
          && property.text === 'createContext' && ts.isIdentifier(obj)) {
          info.qualifiedContexts.push({ object: obj.text, line: lineOf(sf, node.getStart(sf)) });
        }
        if (property && (ts.isIdentifier(property) || ts.isStringLiteralLike(property))
          && BROWSER_STORAGE_NAMES.has(property.text) && ts.isIdentifier(obj)
          && BROWSER_GLOBAL_OBJECTS.has(obj.text)) {
          const line = lineOf(sf, node.getStart(sf));
          info.browserGlobals.push({ name: `${obj.text}.${property.text}`, line });
          info.browserStorage.push({ name: property.text, line });
        }
      }
      if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name)
        && node.initializer && ts.isIdentifier(node.initializer) && BROWSER_GLOBAL_OBJECTS.has(node.initializer.text)) {
        for (const binding of node.name.elements) {
          const property = binding.propertyName ?? binding.name;
          if ((ts.isIdentifier(property) || ts.isStringLiteralLike(property)) && BROWSER_STORAGE_NAMES.has(property.text)) {
            const line = lineOf(sf, property.getStart(sf));
            info.browserGlobals.push({ name: `${node.initializer.text}.${property.text}`, line });
            info.browserStorage.push({ name: property.text, line });
          }
        }
      }

      // 8. Identifier usage tracking + browser globals
      if (ts.isIdentifier(node) && !isInsideImportDecl(node)) {
        const name = node.text;
        if (!isPropertyKeyOrAccessName(node) && !isDeclarationIdentifier(node)) {
          info.usedIdentifiers.add(name);
          if (name === 'window' || name === 'document' || BROWSER_STORAGE_NAMES.has(name)) {
            const line = lineOf(sf, node.getStart(sf));
            info.browserGlobals.push({ name, line });
            if (BROWSER_STORAGE_NAMES.has(name)) info.browserStorage.push({ name, line });
          }
        } else if (ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node) {
          info.usedIdentifiers.add(name);
        }
      }

      // 9. Hardcoded hex strings in components/tabs
      if (isComponentOrTab && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
        const m = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.exec(node.text);
        if (m) {
          // Ignore URL fragments like `#id` where id happens to be 3/6 hex chars (e.g. `url(#...)` or `href="#..."`)
          const trimmed = node.text.trim();
          const isCssColor = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed);
          if (isCssColor) {
            info.hexLiterals.push({ value: trimmed, line: lineOf(sf, node.getStart(sf)) });
          }
        }
      }

      // Keep React marked used if JSX elements exist (legacy classic transform / files importing React)
      if (isJsxFile && (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))) {
        const tag = node.tagName;
        if (ts.isIdentifier(tag) && /^[A-Z]/.test(tag.text)) {
          info.usedIdentifiers.add(tag.text);
        }
      }

      ts.forEachChild(node, visit);
    }

    visit(sf);
    parsed.push(info);
  }

  return parsed;
}

// ---------------------------------------------------------------------------
// Check 1: Imports & Broken Specifiers
// ---------------------------------------------------------------------------

function runImportsCheck(parsed) {
  const errors = [];
  const projectExportNames = new Set();
  for (const f of parsed) {
    for (const ex of f.exports) {
      if (!ex.isTypeOnly) projectExportNames.add(ex.name);
    }
  }

  for (const f of parsed) {
    const importedSet = new Set();

    // Static imports
    for (const imp of f.imports) {
      // Relative specifier resolution
      if (imp.spec.startsWith('./') || imp.spec.startsWith('../')) {
        if (!resolveRelativeSpecifier(f.file, imp.spec)) {
          errors.push(`${f.rel}:${imp.line}: broken relative import '${imp.spec}'`);
        }
      }

      // Forbid bare @phosphor-icons/react barrel import
      if (imp.spec === '@phosphor-icons/react') {
        errors.push(`${f.rel}:${imp.line}: bare '@phosphor-icons/react' barrel import forbidden (use '/dist/csr/...' or src/ui/icons)`);
      }

      // Unused imports
      for (const local of imp.localNames) {
        importedSet.add(local.name);
        if (!f.usedIdentifiers.has(local.name)) {
          errors.push(`${f.rel}:${local.line}: unused import '${local.name}' from '${imp.spec}'`);
        }
      }
    }

    // Re-export specifiers resolution
    for (const re of f.reExportSpecs) {
      if (re.spec.startsWith('./') || re.spec.startsWith('../')) {
        if (!resolveRelativeSpecifier(f.file, re.spec)) {
          errors.push(`${f.rel}:${re.line}: broken relative re-export '${re.spec}'`);
        }
      }
    }

    // Dynamic imports resolution & unused destructured names
    for (const dyn of f.dynamicImports) {
      if (dyn.spec && (dyn.spec.startsWith('./') || dyn.spec.startsWith('../'))) {
        if (!resolveRelativeSpecifier(f.file, dyn.spec)) {
          errors.push(`${f.rel}:${dyn.line}: broken dynamic import '${dyn.spec}'`);
        }
      }
      for (const d of dyn.destructuredNames) {
        importedSet.add(d.name);
        if (!f.usedIdentifiers.has(d.name)) {
          errors.push(`${f.rel}:${d.line}: unused dynamic import '${d.name}'`);
        }
      }
    }

    // Reverse check: bare call to a project export that was never imported or locally declared
    const seenMissing = new Set();
    for (const call of f.bareCalls) {
      if (!projectExportNames.has(call.name)) continue;
      if (importedSet.has(call.name) || f.declaredNames.has(call.name)) continue;
      if (seenMissing.has(call.name)) continue;
      seenMissing.add(call.name);
      errors.push(`${f.rel}:${call.line}: calls project export '${call.name}()' without importing it`);
    }
  }

  return {
    name: 'imports',
    errors,
    warnings: [],
    summary: errors.length === 0
      ? `ok    imports: ${parsed.length} files clean (resolved specifiers, used imports, no Phosphor barrel)`
      : `FAIL  imports: ${errors.length} issue(s)`,
  };
}

// ---------------------------------------------------------------------------
// Check 2: Dead Exports
// ---------------------------------------------------------------------------

const ENTRY_ALLOWLIST = new Set([
  'src/ui/main.jsx',
  'src/ui/main.tsx',
  'src/core/index.ts',
  'src/runtime/calc.worker.ts',
]);

function extractWords(text) {
  const words = new Set();
  const re = /[A-Za-z_$][\w$]*/g;
  let m;
  while ((m = re.exec(text)) !== null) words.add(m[0]);
  return words;
}

function runExportsCheck(parsed) {
  const srcWordSets = new Map();
  for (const f of parsed) {
    srcWordSets.set(f.rel, extractWords(f.text));
  }

  const testFiles = walkFiles(path.join(ROOT, 'test'), /\.(?:js|jsx|mjs|ts|tsx)$/);
  const testWords = new Set();
  for (const tf of testFiles) {
    for (const w of extractWords(fs.readFileSync(tf, 'utf8'))) testWords.add(w);
  }

  const otherWords = new Set();
  const otherPaths = [
    ...['index.html', 'vite.config.js', 'vitest.config.ts'].map((p) => path.join(ROOT, p)),
    ...walkFiles(path.join(ROOT, 'scripts'), /\.(?:js|mjs|ts)$/),
  ];
  for (const op of otherPaths) {
    if (!fs.existsSync(op)) continue;
    for (const w of extractWords(fs.readFileSync(op, 'utf8'))) otherWords.add(w);
  }

  const dead = [];
  const testOnly = [];
  const internalProbes = [];

  const barrelTargets = new Set();
  const publicBarrels = new Set([
    'src/core/index.ts',
    'src/ui/primitives/index.ts',
    'src/ui/state/index.ts',
    'src/ui/assets/index.ts',
    'src/runtime/ledger.ts',
    'src/runtime/calc-protocol.ts',
    'src/runtime/save-file.ts',
    'src/export/csv.ts',
    'src/export/xlsx-stream.ts',
    'src/export/bundle.ts',
  ]);
  for (const f of parsed) {
    if (!publicBarrels.has(f.rel)) continue;
    barrelTargets.add(f.rel);
    for (const re of f.reExportSpecs) {
      const resolved = resolveRelativeSpecifier(f.file, re.spec);
      if (resolved) barrelTargets.add(path.relative(ROOT, resolved).replace(/\\/g, '/'));
    }
  }

  for (const f of parsed) {
    if (ENTRY_ALLOWLIST.has(f.rel) || barrelTargets.has(f.rel)) continue;
    const seenExports = new Set();
    for (const ex of f.exports) {
      if (ex.isTypeOnly) continue;
      if (seenExports.has(ex.name)) continue;
      seenExports.add(ex.name);
      let usedInSrc = false;
      for (const [otherRel, words] of srcWordSets) {
        if (otherRel !== f.rel && words.has(ex.name)) {
          usedInSrc = true;
          break;
        }
      }
      if (usedInSrc || otherWords.has(ex.name)) continue;
      if (testWords.has(ex.name)) {
        const destination = ex.internal ? internalProbes : testOnly;
        destination.push(`${f.rel}:${ex.line}:${ex.name}`);
      } else {
        dead.push(`${f.rel}:${ex.line}: dead export '${ex.name}'`);
      }
    }
  }

  const errors = [...dead, ...testOnly.map((item) => `${item}: unclassified test-only export (mark intentional probes @internal)`)];
  return {
    name: 'exports',
    errors,
    warnings: [],
    notes: VERBOSE ? [
      ...testOnly.map((t) => `test-only ${t}`),
      ...internalProbes.map((t) => `internal test probe ${t}`),
    ] : [],
    summary: errors.length === 0
      ? `ok    exports: 0 dead exports (${testOnly.length} test-only, ${internalProbes.length} internal probes)`
      : `FAIL  exports: ${dead.length} dead export(s), ${testOnly.length} unclassified test-only`,
  };
}

// ---------------------------------------------------------------------------
// Check 3: Pure Core Isolation & Runtime Safety Hygiene
// ---------------------------------------------------------------------------

const PURE_CORE_PREFIXES = ['src/core/', 'src/calc/'];
const BROWSER_STORAGE_NAMES = new Set(['localStorage', 'sessionStorage', 'indexedDB']);
const BROWSER_GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);
const STORAGE_OWNERS = new Set([
  'src/runtime/browser-storage.ts',
  'src/runtime/ledger.ts',
  'src/ui/state/preferences-store.ts',
]);
const UI_CONTEXT_OWNERS = new Set(['src/ui/state/preferences-store.ts', 'src/ui/state/ledger-data.jsx']);
const RETIRED_UI_MODULE = /^src\/ui\/(?:(?:Theme|Locale|Density|Material|IconStyle|NavOrder|Fields)Context|icon-style-context|components\/(?:Card|Fields|KineticsPlot|SpeciationPlot))\.[cm]?[jt]sx?$/i;
const FORBIDDEN_CORE_IMPORTS = [
  /^react(?:\/|$)/,
  /^react-dom(?:\/|$)/,
  /^@base-ui\//,
  /^@phosphor-icons\//,
  /^@tanstack\//,
];

function runPurityCheck(parsed) {
  const errors = [];

  for (const f of parsed) {
    const isCore = PURE_CORE_PREFIXES.some((p) => f.rel.startsWith(p));

    // A. Pure Core Isolation (src/core/ & src/calc/)
    if (isCore) {
      for (const imp of f.imports) {
        if (FORBIDDEN_CORE_IMPORTS.some((re) => re.test(imp.spec))) {
          errors.push(`${f.rel}:${imp.line}: pure core cannot import UI library '${imp.spec}'`);
        }
        if (imp.spec.startsWith('./') || imp.spec.startsWith('../')) {
          const resolved = resolveRelativeSpecifier(f.file, imp.spec);
          if (resolved) {
            const targetRel = relPath(resolved);
            if (targetRel.startsWith('src/ui/') || targetRel.startsWith('src/runtime/')) {
              errors.push(`${f.rel}:${imp.line}: pure core cannot import '${targetRel}'`);
            }
          }
        }
      }
      for (const bg of f.browserGlobals) {
        // Skip local variables/parameters shadowed with same name
        if (f.declaredNames.has(bg.name)) continue;
        errors.push(`${f.rel}:${bg.line}: pure core references browser global '${bg.name}'`);
      }
    }

    // B. Always-forbidden unsafe constructs across all of src/
    for (const u of f.unsafeCalls) {
      errors.push(`${f.rel}:${u.line}: forbidden unsafe construct '${u.kind}'`);
    }

    for (const sp of f.spreadMathCalls) {
      errors.push(`${f.rel}:${sp.line}: array spread in ${sp.fn} (stack overflow hazard on large arrays)`);
    }

    if (!STORAGE_OWNERS.has(f.rel) && !isCore) {
      for (const access of f.browserStorage) {
        errors.push(`${f.rel}:${access.line}: ${access.name} access outside unified storage`);
      }
    }
    if (RETIRED_UI_MODULE.test(f.rel)) {
      errors.push(`${f.rel}: retired UI module; use Workbench, SciPlot, or one of the two state scopes`);
    }
    if (f.rel.startsWith('src/ui/') && !UI_CONTEXT_OWNERS.has(f.rel)) {
      const reactObjects = new Set();
      for (const imp of f.imports) {
        if (imp.spec !== 'react') continue;
        for (const binding of imp.localNames) {
          if (binding.imported === 'createContext') {
            errors.push(`${f.rel}:${imp.line}: createContext outside the two UI state scopes`);
          }
          if (binding.kind !== 'named' || binding.imported === 'default') reactObjects.add(binding.name);
        }
      }
      for (const { object, line } of f.qualifiedContexts) {
        if (reactObjects.has(object)) errors.push(`${f.rel}:${line}: createContext outside the two UI state scopes`);
      }
    }
  }

  return {
    name: 'purity',
    errors,
    warnings: [],
    summary: errors.length === 0 ? 'ok    purity: 0 violations' : `FAIL  purity: ${errors.length} violation(s)`,
  };
}

// ---------------------------------------------------------------------------
// Check 4: Icons, Public PNGs, & Illustrations ISO 128-2 + Theme Purity
// ---------------------------------------------------------------------------

const ALLOWED_STROKES = new Set(['0', '0.6', '1.2', '2.4', '3.6', 'none']);
const ALLOWED_COLOR_RE = /^(?:var\(--[^)]+\)|currentColor|none|transparent|white|black|url\(#[^)]+\))$/i;
const FORBIDDEN_COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(/i;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function checkPngDimensions(filePath, expectedW, expectedH) {
  if (!fs.existsSync(filePath)) return `missing ${relPath(filePath)}`;
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
    return `${relPath(filePath)}: invalid PNG signature`;
  }
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') return `${relPath(filePath)}: missing IHDR chunk`;
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (w !== expectedW || h !== expectedH) {
    return `${relPath(filePath)}: expected ${expectedW}x${expectedH}, got ${w}x${h}`;
  }
  return null;
}

function parseIconMetricsFromTs(filePath) {
  const src = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, scriptKindFor(filePath));
  const ink = {};
  function walk(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'ICON_INK' && node.initializer) {
      let expr = node.initializer;
      while (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isCallExpression(expr)) {
        if (ts.isCallExpression(expr) && expr.arguments.length === 1) expr = expr.arguments[0];
        else expr = expr.expression;
      }
      if (ts.isObjectLiteralExpression(expr)) {
        for (const prop of expr.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
          if (!key || !ts.isObjectLiteralExpression(prop.initializer)) continue;
          const entry = {};
          for (const field of prop.initializer.properties) {
            if (!ts.isPropertyAssignment(field)) continue;
            const fk = ts.isIdentifier(field.name) ? field.name.text : null;
            if (!fk) continue;
            const raw = field.initializer.getText(sf);
            entry[fk] = Number(raw);
          }
          if (Number.isFinite(entry.x) && Number.isFinite(entry.y) && Number.isFinite(entry.w) && Number.isFinite(entry.h)) {
            ink[key] = entry;
          }
        }
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(sf);
  return ink;
}

function checkInstrumentIcons(parsed, errors) {
  const asset = parsed.find(({ rel }) => rel === 'src/ui/assets/instrument-icons.tsx');
  const app = parsed.find(({ rel }) => rel === 'src/ui/App.jsx');
  if (!asset || !app) {
    errors.push('Missing the scientific icon registry or tab entry point');
    return 0;
  }

  function initializer(sf, name) {
    return sf.statements.filter(ts.isVariableStatement)
      .flatMap((statement) => [...statement.declarationList.declarations])
      .find((item) => ts.isIdentifier(item.name) && item.name.text === name)?.initializer;
  }
  const property = (node, name) => node.properties.filter(ts.isPropertyAssignment)
    .find((p) => (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === name)?.initializer;
  const ast = initializer(asset.sf, 'INSTRUMENT_PATHS');
  const registry = ast && ts.isAsExpression(ast) ? ast.expression : ast;
  const tabs = initializer(app.sf, 'TABS');
  if (!registry || !ts.isObjectLiteralExpression(registry) || !tabs || !ts.isArrayLiteralExpression(tabs)) {
    errors.push(`${asset.rel}: expected a literal instrument registry and tab list`);
    return 0;
  }

  // The restricted command set keeps viewBox checks independent of a browser.
  const coordinateSlots = {
    M: [0, 1], L: [0, 1], H: [0], V: [0],
    Q: [0, 1, 2, 3], S: [0, 1, 2, 3], C: [0, 1, 2, 3, 4, 5], A: [5, 6], Z: [],
  };
  const pathOkay = (d) => {
    const tokens = [...d.matchAll(/([A-Z])([^A-Z]*)/g)];
    if (!tokens.length || tokens[0][1] !== 'M' || tokens.map((token) => token[0]).join('') !== d) return false;
    return tokens.every(([, letter, raw]) => {
      const slots = coordinateSlots[letter];
      const args = raw.trim() ? raw.trim().split(/[ ,]+/).map(Number) : [];
      return slots && args.length === (letter === 'A' ? 7 : slots.length)
        && args.every(Number.isFinite) && slots.every((slot) => args[slot] >= 2.75 && args[slot] <= 21.25);
    });
  };
  const paths = new Set();
  const ids = new Set();
  for (const entry of registry.properties) {
    if (!ts.isPropertyAssignment(entry) || !ts.isIdentifier(entry.name) || !ts.isObjectLiteralExpression(entry.initializer)) {
      errors.push(`${asset.rel}: instrument must have a named shell and signal`);
      continue;
    }
    const id = entry.name.text;
    if (ids.has(id)) errors.push(`${asset.rel}: duplicate instrument '${id}'`);
    ids.add(id);
    const shell = property(entry.initializer, 'shell');
    const signal = property(entry.initializer, 'signal');
    if (!shell || !signal || !ts.isStringLiteral(shell) || !ts.isStringLiteral(signal)
      || !pathOkay(shell.text) || !pathOkay(signal.text) || shell.text === signal.text) {
      errors.push(`${asset.rel}: ${id} must have distinct path layers within the optical grid`);
      continue;
    }
    if (paths.has(shell.text)) errors.push(`${asset.rel}: ${id} repeats another instrument's outline`);
    paths.add(shell.text);
  }

  const tabIds = new Set();
  for (const tab of tabs.elements) {
    if (!ts.isObjectLiteralExpression(tab)) {
      errors.push(`${app.rel}: cannot verify scientific tab mapping`);
      continue;
    }
    const id = property(tab, 'id');
    const icon = property(tab, 'icon');
    if (!id || !ts.isStringLiteral(id) || !ids.has(id.text) || tabIds.has(id.text)
      || !icon || !ts.isPropertyAccessExpression(icon) || icon.expression.getText(app.sf) !== 'Icons' || icon.name.text !== id.text) {
      errors.push(`${app.rel}:${lineOf(app.sf, tab.getStart(app.sf))}: tab must use its own instrument icon`);
    }
    if (id && ts.isStringLiteral(id)) tabIds.add(id.text);
  }
  if (tabIds.size !== 26 || ids.size !== 26) errors.push('Scientific navigation must map exactly 26 distinct tab icons');

  const required = { viewBox: '0 0 24 24', strokeWidth: '1.5', strokeLinecap: 'butt', strokeLinejoin: 'bevel' };
  const inks = { shell: 'currentColor', signal: 'var(--icon-signal, currentColor)' };
  const attr = (node, name) => node.attributes.properties
    .find((p) => ts.isJsxAttribute(p) && p.name.getText(asset.sf) === name)?.initializer;
  const attrIs = (node, name, value) => {
    const result = attr(node, name);
    return result && ts.isStringLiteral(result) && result.text === value;
  };
  let svgCount = 0;
  function visit(node) {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(asset.sf) === 'svg') {
      svgCount++;
      const layers = node.children.filter(ts.isJsxSelfClosingElement);
      if (!Object.entries(required).every(([name, value]) => attrIs(node.openingElement, name, value))
        || layers.length !== 2 || !Object.entries(inks).every(([name, color], i) => {
          const layer = layers[i];
          return layer.tagName.getText(asset.sf) === 'path'
            && attrIs(layer, 'data-layer', name) && attrIs(layer, 'stroke', color)
            && attr(layer, 'd')?.getText(asset.sf) === `{${name}}`;
        })) errors.push(`${asset.rel}: expected a 24×24 shared SVG with 1.5-unit shell and signal paths`);
    }
    ts.forEachChild(node, visit);
  }
  visit(asset.sf);
  if (svgCount !== 1 || FORBIDDEN_COLOR_RE.test(asset.text)) {
    errors.push(`${asset.rel}: expected one shared SVG renderer and semantic ink without literal colours`);
  }
  return ids.size;
}

function checkDesktopContainers(errors) {
  const icoPath = 'src-tauri/icons/icon.ico';
  const icnsPath = 'src-tauri/icons/icon.icns';
  const ico = fs.existsSync(path.join(ROOT, icoPath)) ? fs.readFileSync(path.join(ROOT, icoPath)) : Buffer.alloc(0);
  const icns = fs.existsSync(path.join(ROOT, icnsPath)) ? fs.readFileSync(path.join(ROOT, icnsPath)) : Buffer.alloc(0);
  if (ico.length < 102 || ico.readUInt32LE(0) !== 0x10000 || ico.readUInt16LE(4) !== 6) {
    errors.push(`${icoPath}: expected a six-resolution Windows icon`);
  } else {
    for (const [i, size] of [32, 16, 24, 48, 64, 256].entries()) {
      const at = 6 + i * 16;
      const length = ico.readUInt32LE(at + 8);
      const offset = ico.readUInt32LE(at + 12);
      if ((ico[at] || 256) !== size || (ico[at + 1] || 256) !== size || offset < 102
        || length < 24 || offset + length > ico.length || !ico.subarray(offset, offset + 8).equals(PNG_MAGIC)) {
        errors.push(`${icoPath}: invalid ${size}px entry`);
      }
    }
  }
  const sizes = new Set();
  if (icns.length >= 8 && icns.toString('ascii', 0, 4) === 'icns' && icns.readUInt32BE(4) === icns.length) {
    for (let offset = 8; offset + 8 <= icns.length;) {
      const length = icns.readUInt32BE(offset + 4);
      if (length < 32 || offset + length > icns.length || !icns.subarray(offset + 8, offset + 16).equals(PNG_MAGIC)) break;
      sizes.add(icns.readUInt32BE(offset + 24));
      offset += length;
    }
  }
  if (![16, 32, 64, 128, 256, 512, 1024].every((size) => sizes.has(size))) {
    errors.push(`${icnsPath}: missing one or more PNG resolutions`);
  }
}

async function runIconsCheck(parsed) {
  const errors = [];
  let checkedIcons = 0;

  const { launcherPngTargets } = await import('./make-icons.mjs');
  const pngs = launcherPngTargets();
  for (const [name, size] of pngs) {
    const err = checkPngDimensions(path.join(ROOT, name), size, size);
    if (err) errors.push(err);
  }
  checkDesktopContainers(errors);
  const instrumentCount = checkInstrumentIcons(parsed, errors);

  // 2. Icon measurement table (preserving check-icons.mjs)
  const iconsFile = ['src/ui/icons.tsx', 'src/ui/icons.jsx']
    .map((p) => path.join(ROOT, p))
    .find((p) => fs.existsSync(p));
  const metricsFile = ['src/ui/icon-metrics.ts', 'src/ui/icon-metrics.mjs']
    .map((p) => path.join(ROOT, p))
    .find((p) => fs.existsSync(p));

  if (iconsFile && metricsFile) {
    const iconsSrc = fs.readFileSync(iconsFile, 'utf8');
    const idx = iconsSrc.indexOf('export const Icons');
    const body = idx >= 0 ? iconsSrc.slice(idx) : iconsSrc;
    const icons = [...body.matchAll(/(\w+):\s*styled\((\w+)(?:,\s*'([^']*)')?\)/g)]
      .map((m) => ({ name: m[1], key: m[3] ?? null }));
    checkedIcons = icons.length;

    let ICON_INK = null;
    let normalize = null;
    if (metricsFile.endsWith('.mjs')) {
      const mod = await import(pathToFileURL(metricsFile).href);
      ICON_INK = mod.ICON_INK;
      normalize = mod.normalize;
    } else {
      ICON_INK = parseIconMetricsFromTs(metricsFile);
    }

    if (icons.length === 0) {
      errors.push(`${relPath(iconsFile)}: no icons found — parsing pattern is stale`);
    }

    if (ICON_INK) {
      for (const { name, key } of icons) {
        if (!key) {
          errors.push(`${relPath(iconsFile)}: ${name} has no measurement key passed to styled()`);
          continue;
        }
        if (key !== name) {
          errors.push(`${relPath(iconsFile)}: ${name} styled() is keyed '${key}'`);
        }
        if (!ICON_INK[key]) {
          errors.push(`${relPath(metricsFile)}: ${name} missing from ICON_INK`);
        }
      }

      const used = new Set(icons.map((i) => i.key).filter(Boolean));
      for (const key of Object.keys(ICON_INK)) {
        if (!used.has(key)) {
          errors.push(`${relPath(metricsFile)}: '${key}' measured in ICON_INK but no icon uses it`);
        }
      }

      for (const [key, ink] of Object.entries(ICON_INK)) {
        const cx = ink.x + ink.w / 2;
        const cy = ink.y + ink.h / 2;
        const off = Math.hypot(cx - 128, cy - 128);
        if (off > 40) {
          errors.push(`${relPath(metricsFile)}: '${key}' ink centre (${cx}, ${cy}) is ${off.toFixed(1)} from grid centre`);
        }
        if (ink.x < -1 || ink.y < -1 || ink.x + ink.w > 257 || ink.y + ink.h > 257) {
          errors.push(`${relPath(metricsFile)}: '${key}' ink box falls outside 256 grid`);
        }
        if (normalize) {
          const vb = normalize(key);
          if (!vb) {
            errors.push(`${relPath(metricsFile)}: normalize('${key}') returned nothing`);
            continue;
          }
          const [minX, minY, w, h] = vb.split(' ').map(Number);
          if (!(w > 0) || !(h > 0) || w !== h) {
            errors.push(`${relPath(metricsFile)}: '${key}' viewBox '${vb}' is not a positive square`);
          }
          const filled = Math.max(ink.w, ink.h) / w;
          if (Math.abs(filled - 0.84) > 0.001) {
            errors.push(`${relPath(metricsFile)}: '${key}' ink fills ${filled.toFixed(3)}, expected 0.84`);
          }
          if (Math.abs(cx - (minX + w / 2)) > 0.01 || Math.abs(cy - (minY + h / 2)) > 0.01) {
            errors.push(`${relPath(metricsFile)}: '${key}' ink is not centred in its viewBox`);
          }
        }
      }
    }
  }

  // 3. Illustrations.jsx/tsx ISO 128-2 stroke ladder & theme purity
  for (const f of parsed) {
    if (!/^src\/ui\/components\/Illustrations\.[jt]sx?$/.test(f.rel)) continue;
    for (const s of f.svgStrokes) {
      const norm = s.value.trim();
      if (!ALLOWED_STROKES.has(norm) && !norm.startsWith('var(')) {
        errors.push(`${f.rel}:${s.line}: strokeWidth="${norm}" violates ISO 128-2 ladder (0, 0.6, 1.2, 2.4, 3.6)`);
      }
    }
    for (const c of f.svgColors) {
      const norm = c.value.trim();
      if (FORBIDDEN_COLOR_RE.test(norm) || !ALLOWED_COLOR_RE.test(norm)) {
        errors.push(`${f.rel}:${c.line}: hardcoded ${c.attr}="${norm}" breaks theme purity`);
      }
    }
  }

  // 4. Static SVG assets under src/ui/assets/ (skip UN GHS hazard pictograms in ghs/)
  const svgAssets = walkFiles(path.join(ROOT, 'src/ui/assets'), /\.svg$/i);
  for (const svgPath of svgAssets) {
    const rel = relPath(svgPath);
    if (/(?:^|\/)ghs\//i.test(rel)) continue;
    const raw = fs.readFileSync(svgPath, 'utf8');
    for (const m of raw.matchAll(/stroke-width\s*=\s*["']([^"']+)["']/gi)) {
      const val = m[1].trim();
      if (!ALLOWED_STROKES.has(val) && !val.startsWith('var(')) {
        errors.push(`${rel}: stroke-width="${val}" violates ISO 128-2 ladder`);
      }
    }
    for (const m of raw.matchAll(/\b(?:stroke|fill|stop-color)\s*=\s*["']([^"']+)["']/gi)) {
      const val = m[1].trim();
      if (FORBIDDEN_COLOR_RE.test(val) || !ALLOWED_COLOR_RE.test(val)) {
        errors.push(`${rel}: hardcoded color "${val}" breaks theme purity`);
      }
    }
  }

  return {
    name: 'icons',
    errors,
    warnings: [],
    summary: errors.length === 0
      ? `ok    icons: ${instrumentCount} instruments, ${checkedIcons} operations, ${pngs.length} PNGs + ICO/ICNS, ${svgAssets.length} static SVGs`
      : `FAIL  icons: ${errors.length} issue(s)`,
  };
}

// ---------------------------------------------------------------------------
// Check 5: Licences (Recursive-Descent SPDX Parser + Transitive Lockfile)
// ---------------------------------------------------------------------------

const ALLOWED_LICENSES = new Set([
  'MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0',
  'CC0-1.0', '0BSD', 'Unlicense', 'BlueOak-1.0.0', 'Zlib',
  'CC-BY-4.0', 'OFL-1.1', 'Python-2.0',
]);

const REVIEW_LICENSES = new Set(['MPL-2.0', 'EPL-2.0', 'CDDL-1.0', 'Artistic-2.0']);

function isRefusedLicense(id) {
  return /^(?:A?L?GPL(?:-\d(?:\.\d)?)?(?:-only|-or-later|\+)?|SSPL(?:-[\d.]+)?|CC-BY-SA(?:-[\d.]+)?|BUSL(?:-[\d.]+)?)$/i.test(id);
}

function normalizeSpdxToken(id) {
  const cleaned = id.trim().replace(/\*$/, '');
  const aliases = {
    'Apache 2.0': 'Apache-2.0',
    'Apache-2': 'Apache-2.0',
    'BSD': 'BSD-3-Clause',
    'MIT/X11': 'MIT',
    'Public Domain': 'Unlicense',
  };
  return aliases[cleaned] ?? cleaned;
}

function classifyAtom(rawId) {
  const id = normalizeSpdxToken(rawId);
  if (ALLOWED_LICENSES.has(id)) return { verdict: 'ok', id };
  if (isRefusedLicense(id)) return { verdict: 'refused', id };
  if (REVIEW_LICENSES.has(id)) return { verdict: 'review', id };
  return { verdict: 'unknown', id };
}

// Rank: higher = worse for AND, lower = better for OR
const VERDICT_RANK = { ok: 0, review: 1, unknown: 2, refused: 3 };

function tokenizeSpdx(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    if (/\s/.test(expr[i])) { i++; continue; }
    if (expr[i] === '(' || expr[i] === ')') {
      tokens.push({ type: expr[i], value: expr[i] });
      i++;
      continue;
    }
    let j = i;
    while (j < expr.length && !/[\s()]/.test(expr[j])) j++;
    const word = expr.slice(i, j);
    if (word === 'AND' || word === 'OR' || word === 'WITH') {
      tokens.push({ type: word, value: word });
    } else {
      tokens.push({ type: 'ID', value: word });
    }
    i = j;
  }
  return tokens;
}

/**
 * Recursive-descent SPDX boolean expression evaluator:
 *   expr    := orExpr
 *   orExpr  := andExpr ( 'OR' andExpr )*      // best branch wins
 *   andExpr := primary ( 'AND' primary )*     // worst branch wins (ALL must pass)
 *   primary := '(' expr ')' | ID ( 'WITH' ID )?
 */
export function evaluateSpdx(raw) {
  if (!raw) return { verdict: 'unknown', id: null };
  if (Array.isArray(raw)) {
    const branches = raw.map((item) => evaluateSpdx(item));
    return branches.reduce((best, cur) => (VERDICT_RANK[cur.verdict] < VERDICT_RANK[best.verdict] ? cur : best));
  }
  const text = typeof raw === 'string' ? raw.trim() : (typeof raw.type === 'string' ? raw.type.trim() : '');
  if (!text) return { verdict: 'unknown', id: null };

  const tokens = tokenizeSpdx(text);
  let pos = 0;

  function peek() { return tokens[pos] ?? null; }
  function next() { return tokens[pos++] ?? null; }

  function parseOr() {
    let left = parseAnd();
    while (peek()?.type === 'OR') {
      next();
      const right = parseAnd();
      // OR: caller may pick either branch -> lowest (best) rank wins
      left = VERDICT_RANK[right.verdict] < VERDICT_RANK[left.verdict] ? right : left;
    }
    return left;
  }

  function parseAnd() {
    let left = parsePrimary();
    while (peek()?.type === 'AND') {
      next();
      const right = parsePrimary();
      // AND: caller must satisfy BOTH -> highest (worst) rank wins
      left = VERDICT_RANK[right.verdict] > VERDICT_RANK[left.verdict] ? right : left;
    }
    return left;
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) return { verdict: 'unknown', id: text };
    if (tok.type === '(') {
      next();
      const inner = parseOr();
      if (peek()?.type === ')') next();
      return inner;
    }
    if (tok.type === 'ID') {
      next();
      const id = tok.value;
      if (peek()?.type === 'WITH') {
        next();
        if (peek()?.type === 'ID') next(); // consume exception identifier
      }
      return classifyAtom(id);
    }
    next();
    return { verdict: 'unknown', id: tok.value };
  }

  const res = parseOr();
  return res;
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function runLicencesCheck() {
  const pkg = readJsonSafe(path.join(ROOT, 'package.json'));
  if (!pkg) {
    return { name: 'licences', errors: ['missing package.json'], warnings: [], summary: 'FAIL  licences: no package.json' };
  }

  const errors = [];
  const warnings = [];
  const results = [];
  const notes = [];

  // 1. Direct dependencies from package.json
  const directNames = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
  for (const name of directNames) {
    const dep = readJsonSafe(path.join(ROOT, 'node_modules', name, 'package.json'));
    const raw = dep?.license ?? dep?.licenses ?? dep?.licences ?? null;
    const { verdict, id } = dep ? evaluateSpdx(raw) : { verdict: 'missing', id: null };
    results.push({ scope: 'direct', name, verdict, id, expr: typeof raw === 'string' ? raw : JSON.stringify(raw) });
  }

  // 2. Transitive dependencies from package-lock.json
  const lock = readJsonSafe(path.join(ROOT, 'package-lock.json'));
  let transitiveCount = 0;
  if (lock?.packages && typeof lock.packages === 'object') {
    for (const [pkgKey, meta] of Object.entries(lock.packages)) {
      if (pkgKey === '') continue; // root package
      if (meta.link) continue;
      transitiveCount++;
      let raw = meta.license ?? meta.licenses ?? null;
      if (!raw) {
        const diskPkg = readJsonSafe(path.join(ROOT, pkgKey, 'package.json'));
        raw = diskPkg?.license ?? diskPkg?.licenses ?? null;
      }
      const { verdict, id } = evaluateSpdx(raw);
      const displayName = meta.name ?? pkgKey.replace(/^node_modules\//, '');
      // Lightning CSS and its unmodified platform binaries stay in the
      // build toolchain. A future runtime dependency still requires review.
      const buildOnly = id === 'MPL-2.0' && meta.dev === true && /^lightningcss(?:-[a-z0-9-]+)?$/.test(displayName);
      results.push({
        scope: 'transitive',
        name: `${displayName}@${meta.version ?? '?'}`,
        verdict: buildOnly ? 'build-only' : verdict,
        id,
        expr: typeof raw === 'string' ? raw : (raw ? JSON.stringify(raw) : null),
      });
    }
  } else {
    warnings.push('package-lock.json not found — transitive dependency licences were not checked');
  }

  const seenRefused = new Set();
  const seenReview = new Set();
  const seenUnknown = new Set();
  for (const r of results) {
    const key = `${r.name}|${r.expr}`;
    if (r.verdict === 'build-only') {
      notes.push(`build-only ${r.name}: unmodified build dependency (${r.id})`);
    } else if (r.verdict === 'refused' && !seenRefused.has(key)) {
      seenRefused.add(key);
      errors.push(`${r.scope} ${r.name}: refused licence '${r.expr}' (matched ${r.id})`);
    } else if (r.verdict === 'review' && !seenReview.has(key)) {
      seenReview.add(key);
      errors.push(`review (${r.scope}) ${r.name}: '${r.expr}'`);
    } else if ((r.verdict === 'unknown' || r.verdict === 'missing') && !seenUnknown.has(key)) {
      seenUnknown.add(key);
      errors.push(`unknown (${r.scope}) ${r.name}: ${r.expr ?? '(no license field)'}`);
    }
  }

  if (AS_JSON && requested.size === 1 && requested.has('licences')) {
    console.log(JSON.stringify({ directCount: directNames.length, transitiveCount, results }, null, 2));
  }

  return {
    name: 'licences',
    errors,
    warnings,
    notes: VERBOSE ? notes : [],
    summary: errors.length === 0
      ? `ok    licences: ${directNames.length} direct + ${transitiveCount} transitive packages checked (0 refused, ${seenReview.size} review, ${seenUnknown.size} unknown)`
      : `FAIL  licences: ${errors.length} unapproved licence(s) across ${directNames.length} direct + ${transitiveCount} transitive packages`,
  };
}

// ---------------------------------------------------------------------------
// Check 6: Design & CSS Hygiene (audit-design gates + !important + hex check)
// ---------------------------------------------------------------------------

const HEX_ALLOWLIST_RE = /^src\/ui\/components\/(?:BottleLabelModal|PlateMap|CustomisePanel|DiagramToolbar)\.[jt]sx?$|(?:^|\/)ghs\//i;

function loadCssTree(entryPath) {
  const scannedFiles = new Set();
  let totalLines = 0;

  function resolveFile(filePath, stack) {
    const absPath = path.resolve(filePath);
    if (stack.has(absPath)) {
      throw new Error(`Circular CSS @import detected: ${[...stack, absPath].join(' -> ')}`);
    }
    stack.add(absPath);
    const raw = fs.readFileSync(absPath, 'utf8');
    if (!scannedFiles.has(absPath)) {
      scannedFiles.add(absPath);
      totalLines += raw.split(/\r?\n/).length;
    }
    const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    const dir = path.dirname(absPath);
    const importRe = /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^)\s;]+))\s*\)?[^;]*;/g;
    const expanded = stripped.replace(importRe, (full, q1, q2, bare) => {
      const target = (q1 ?? q2 ?? bare ?? '').trim();
      if (!target || /^(?:https?:)?\/\/|^data:/i.test(target)) return full;
      const resolved = path.resolve(dir, target);
      if (!fs.existsSync(resolved)) return full;
      return resolveFile(resolved, stack);
    });
    stack.delete(absPath);
    return expanded;
  }

  const sheet = resolveFile(entryPath, new Set());
  return { sheet, scannedFiles, totalLines };
}

function countUnlayeredImportant(cssFiles) {
  const unlayered = [];
  for (const filePath of cssFiles) {
    const rel = relPath(filePath);
    if (rel.endsWith('/print.css')) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = raw.split(/\r?\n/);

    let inComment = false;
    const blockStack = []; // { exempt: boolean }
    let pendingPrelude = '';

    for (let idx = 0; idx < lines.length; idx++) {
      let line = lines[idx];
      let clean = '';
      for (let i = 0; i < line.length; i++) {
        if (inComment) {
          if (line[i] === '*' && line[i + 1] === '/') { inComment = false; i++; }
          continue;
        }
        if (line[i] === '/' && line[i + 1] === '*') { inComment = true; i++; continue; }
        clean += line[i];
      }

      if (/!important\b/i.test(clean)) {
        const isExempt = blockStack.some((b) => b.exempt);
        if (!isExempt) {
          unlayered.push(`${rel}:${idx + 1}: ${clean.trim().slice(0, 80)}`);
        }
      }

      // Track brace depth & exempt at-rules (@layer overrides, @media print, prefers-reduced-motion)
      for (let i = 0; i < clean.length; i++) {
        const ch = clean[i];
        if (ch === '{') {
          const prelude = pendingPrelude.trim();
          const exempt = /@layer\s+overrides\b/i.test(prelude)
            || /@media\b[^{]*\bprint\b/i.test(prelude)
            || /@media\b[^{]*prefers-reduced-motion/i.test(prelude);
          blockStack.push({ exempt });
          pendingPrelude = '';
        } else if (ch === '}') {
          blockStack.pop();
          pendingPrelude = '';
        } else if (ch === ';') {
          pendingPrelude = '';
        } else {
          pendingPrelude += ch;
        }
      }
    }
  }
  return unlayered;
}

function runDesignCheck(parsed) {
  const errors = [];
  const notes = [];

  const templateFiles = new Set(['apparatus.tsx', 'SciPlot.tsx', 'BottleLabelModal.jsx']);
  for (const { rel, sf } of parsed) {
    if (!/^src\/ui\/(?:tabs|components)\//.test(rel) || templateFiles.has(path.basename(rel))) continue;
    const visit = (node) => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(sf) === 'style') {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        errors.push(`${rel}:${line + 1}: JSX <style> bypasses CSS layers; use src/ui/styles/layers`);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  const entryCssPath = path.join(ROOT, 'src/ui/styles.css');
  let scannedCount = 0;
  let totalLines = 0;

  if (fs.existsSync(entryCssPath)) {
    const { sheet, scannedFiles, totalLines: lines } = loadCssTree(entryCssPath);
    scannedCount = scannedFiles.size;
    totalLines = lines;

    const cssRules = [];
    for (const m of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim();
      if (sel.startsWith('@')) continue;
      cssRules.push({ sel, body: m[2] });
    }

    // Gate 50: bare 1fr in media/table/canvas grid tracks
    for (const { sel, body } of cssRules) {
      const trackDecl = /grid-template-(?:columns|rows):([^;]+)/.exec(body);
      if (!trackDecl) continue;
      const tracks = trackDecl[1];
      const bare = [...tracks.matchAll(/(?:^|[\s,(])(\d*\.?\d*)fr(?!\s*\))/g)]
        .filter((m) => !tracks.slice(Math.max(0, m.index - 24), m.index).includes('minmax(0,'));
      if (bare.length > 0 && /img|picture|image|figure|art|diagram|canvas|table|pre|code/i.test(sel)) {
        errors.push(`gate 50 (${sel}): bare '${tracks.trim()}' in media/wide grid track — use minmax(0, 1fr)`);
      }
    }

    // Gate 55: all-caps with line-height < 1
    for (const { sel, body } of cssRules) {
      const lh = /line-height:\s*([\d.]+)\s*;/.exec(body);
      if (lh && Number(lh[1]) < 1 && /text-transform:\s*uppercase/.test(body)) {
        errors.push(`gate 55 (${sel}): uppercase text with line-height ${lh[1]} < 1`);
      }
    }

    // Gate 56: two elements sticky at top: 0
    const stickyAtZero = [];
    for (const { sel, body } of cssRules) {
      if (!/position:\s*sticky/.test(body)) continue;
      const top = /top:\s*([^;]+);/.exec(body);
      if (top && (top[1].trim() === '0' || top[1].trim() === '0px')) stickyAtZero.push(sel);
    }
    if (stickyAtZero.length > 1) {
      errors.push(`gate 56 (${stickyAtZero.join(' + ')}): ${stickyAtZero.length} elements sticky at top: 0`);
    }

    // Gate 51: display-size text without overflow-wrap/word-break (note)
    for (const { sel, body } of cssRules) {
      if (/font-size:\s*var\(--t-(?:xl|display)\)/.test(body) && !/overflow-wrap|word-break/.test(body)) {
        notes.push(`gate 51 note: ${sel} uses --t-xl/--t-display without overflow-wrap`);
      }
    }

    // Gate 34: overflow-x: hidden on html/body or fixed width > 320px
    const htmlBodyHidden = [...sheet.matchAll(/(?:^|[},\s])(?:html|body)[^{}]*\{([^{}]*)\}/g)]
      .some((m) => /overflow-x:\s*hidden/.test(m[1]));
    if (htmlBodyHidden) {
      errors.push('gate 34 (html / body): overflow-x: hidden hides overflow instead of clipping — use overflow-x: clip');
    }
    for (const { sel, body } of cssRules) {
      const w = /(?:^|[;\s])width:\s*(\d{3,})px/.exec(body);
      if (!w) continue;
      const px = Number(w[1]);
      if (px <= 320) continue;
      if (/min-width/.test(body) || /scroll|table|ptable|series/.test(sel)) continue;
      errors.push(`gate 34 (${sel}): fixed width: ${px}px overflows 320px viewport`);
    }

    // Unlayered !important check (threshold <= 4 outside @layer overrides / print / prefers-reduced-motion)
    const allCssFiles = [
      entryCssPath,
      ...walkFiles(path.join(ROOT, 'src/ui/styles'), /\.css$/i),
    ];
    const uniqueCssFiles = [...new Set(allCssFiles.map((p) => path.resolve(p)))];
    for (const cssFile of uniqueCssFiles) {
      const css = fs.readFileSync(cssFile, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const viewports = /^(?:width\s*<\s*(?:400|768|1024)px|width\s*>=\s*(?:768|1024|1280)px|768px\s*<=\s*width\s*<\s*1024px)$/;
      for (const [, query] of css.matchAll(/@media\s+([^{}]+)\{/g)) {
        for (const [, feature] of query.matchAll(/\(([^()]*)\)/g)) {
          if (/\b(?:min-|max-)?width\b/.test(feature) && !viewports.test(feature.trim())) {
            errors.push(`${relPath(cssFile)}: nonstandard viewport width (${feature.trim()}); use a canonical viewport or @container workbench`);
          }
        }
      }
      if (path.basename(cssFile).toLowerCase() === '04b-legacy.css'
        || /@import\s+[^;]*04b-legacy\.css\b/i.test(css)
        || /@layer\s+[^{};]*\blegacy\b/i.test(css)
        || /@import\s+[^;]*\blayer\(\s*legacy\b/i.test(css)) {
        errors.push(`${relPath(cssFile)}: retired legacy stylesheet or layer`);
      }
    }
    const unlayeredImp = countUnlayeredImportant(uniqueCssFiles);
    if (unlayeredImp.length > 4) {
      const msg = `CSS !important budget exceeded: ${unlayeredImp.length} unlayered !important declarations (max 4 outside @layer overrides / print / reduced-motion)`;
      errors.push(msg);
      for (const sample of unlayeredImp.slice(0, 6)) {
        notes.push(`!important: ${sample}`);
      }
    }
  }

  // Hardcoded hex colors in src/ui/components/ and src/ui/tabs/
  for (const f of parsed) {
    if (!/^src\/ui\/(?:components|tabs)\//.test(f.rel)) continue;
    if (HEX_ALLOWLIST_RE.test(f.rel)) continue;
    for (const h of f.hexLiterals) {
      errors.push(`${f.rel}:${h.line}: hardcoded hex color '${h.value}' (use semantic CSS token)`);
    }
  }

  return {
    name: 'design',
    errors,
    warnings: [],
    notes: VERBOSE ? notes : notes.filter((n) => n.startsWith('!important:')),
    summary: errors.length === 0
      ? `ok    design: 0 violations (${scannedCount} CSS files, ${totalLines} lines)`
      : `FAIL  design: ${errors.length} violation(s) (${scannedCount} CSS files, ${totalLines} lines)`,
  };
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function runDocsCheck() {
  const files = ['docs/MODELS.md', 'docs/DESIGN-NOTES.md', 'docs/research-value.zh.md'];
  const errors = [];
  for (const doc of files) {
    const lines = fs.readFileSync(path.join(ROOT, doc), 'utf8').split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      for (const [, target] of line.matchAll(/`(src\/[\w./-]+)`/g)) {
        if (!fs.existsSync(path.join(ROOT, target))) {
          errors.push(`${doc}:${index + 1}: source reference ${target} is missing. Update the reference to the current implementation.`);
        }
      }
    }
  }
  const summary = errors.length ? `FAIL  docs: ${errors.length} missing source reference(s)`
    : `ok    docs: source references resolve in ${files.length} guides`;
  return { name: 'docs', errors, summary };
}


// The red display has two sources of color: runtime palette variables and
// theme-specific CSS. An unresolved token must fail closed in the latter.
export function darkroomErrors(css, palette) {
  const errors = [];
  const blocks = [...css.matchAll(/\[data-theme=["']darkroom["']\]\s*\{([^}]+)\}/g)];
  const values = {...palette};
  if (!blocks.length) errors.push('missing darkroom block');
  for (const block of blocks) {
    for (const [,key,value] of block[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
      if (!/^#[\da-f]{6}$/i.test(value)) errors.push(key+' must resolve to an sRGB hex triplet');
      values[key]=value;
    }
  }
  const luminance = {};
  for (const [key,value] of Object.entries(values)) {
    if (value==='none') continue;
    const hex = value.match(/#([\da-f]{6})/i)?.[1];
    const rgb = hex ? hex.match(/../g).map(x=>parseInt(x,16)) :
      value.match(/rgba?\(([\d, ]+)/)?.[1].split(',').slice(0,3).map(Number);
    if (!rgb || rgb.length!==3 || !rgb.every(x=>Number.isFinite(x)&&x>=0&&x<=255)) {
      errors.push(key+' unresolved color'); continue;
    }
    const [r,g,b]=rgb;
    if (g>r*.25 || b>r*.25) errors.push(key+' exceeds red gamut');
    luminance[key] = rgb.map(x=>x/255).reduce((sum,x,i)=>
      sum+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4),0);
  }
  const check=(a,b)=>{
    const x=luminance['--'+a],y=luminance['--'+b];
    const ratio=(Math.max(x,y)+.05)/(Math.min(x,y)+.05);
    if (!(ratio>=4.5)) errors.push(a+' / '+b+' contrast '+ratio.toFixed(2));
  };
  for(const fg of ['text','text-mid','text-dim','ink','ink-2','ink-3','accent','ok','warn-ink','err-ink','signal'])
    for(const bg of ['bg','chrome','precision','surface','surface-2','surface-3'])check(fg,bg);
  for(const bg of ['accent','accent-hover','accent-hover-solid'])check('accent-ink',bg);
  return errors;
}

export function moduleErrors(rel,source) {
  const scoped=/^src\/ui\/(?:App\.jsx|tabs\/(?:Workflow|Elements)Tab\.jsx|components\/(?:CalculatorDrawer\.jsx|use-calculator[^/]*\.js|(?:workflow|plate)\/.+))$/;
  if(!scoped.test(rel))return [];
  const count=source.trimEnd().split('\n').length;
  return count>450?[rel+' exceeds 450 lines ('+count+')']:[];
}

export function coreErrors(rel,sf) {
  if(!/^src\/core\/(?:chempad|intent-compiler|safety-reactivity|isotope-sim)\.ts$/.test(rel))return [];
  const errors=[];
  function visit(node) {
    const ref = ts.isImportDeclaration(node)||ts.isExportDeclaration(node) ? node.moduleSpecifier :
      ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword||node.expression.getText(sf)==='require') ? node.arguments[0] : null;
    if(ref && (!ts.isStringLiteral(ref)||!/^\.\/[^/]+$/.test(ref.text)))
      errors.push(rel+': external dependency '+ref.getText(sf));
    if(ts.isIdentifier(node) && /^(window|document|localStorage|sessionStorage|indexedDB|navigator|process|globalThis|HTMLElement|React)$/.test(node.text))
      errors.push(rel+': environment reference '+node.text);
    ts.forEachChild(node,visit);
  }
  visit(sf);
  return errors;
}

async function main() {
  const needsAst = [...V5_CHECKS, 'imports', 'exports', 'purity', 'icons', 'design'].some((k) => requested.has(k));
  const parsed = needsAst ? analyzeSourceFiles() : [];

  const reports = [];
  for (const name of V5_CHECKS.filter(k=>requested.has(k))) {
    const errors = name==='darkroom-spectrum' ?
      darkroomErrors(fs.readFileSync(path.join(ROOT,'src/ui/styles/layers/02-tokens.css'),'utf8'),
        (await import('../src/ui/palettes.mjs')).cssVariables('darkroom')) :
      parsed.flatMap(f=>name==='core-purity'?coreErrors(f.rel,f.sf):moduleErrors(f.rel,f.sf.text));
    reports.push({name,errors,summary:(errors.length?'FAIL  ':'ok    ')+name});
  }
  if (requested.has('imports')) reports.push(runImportsCheck(parsed));
  if (requested.has('exports')) reports.push(runExportsCheck(parsed));
  if (requested.has('purity')) reports.push(runPurityCheck(parsed));
  if (requested.has('icons')) reports.push(await runIconsCheck(parsed));
  if (requested.has('licences')) reports.push(runLicencesCheck());
  if (requested.has('design')) reports.push(runDesignCheck(parsed));
  if (requested.has('docs')) reports.push(runDocsCheck());

  const elapsedMs = Math.round(performance.now() - START_MS);
  let totalErrors = 0;

  if (!(AS_JSON && requested.size === 1 && requested.has('licences'))) {
    for (const r of reports) {
      console.log(`  ${r.summary}`);
      for (const e of r.errors) console.error(`      ✗ ${e}`);
      if (VERBOSE) {
        for (const w of r.warnings ?? []) console.log(`      ! ${w}`);
      } else if ((r.warnings?.length ?? 0) > 0) {
        const preview = r.warnings.slice(0, 5);
        for (const w of preview) console.log(`      ! ${w}`);
        if (r.warnings.length > preview.length) {
          console.log(`      … +${r.warnings.length - preview.length} more warning(s) (pass --verbose to list all)`);
        }
      }
      for (const n of r.notes ?? []) console.log(`      · ${n}`);
      totalErrors += r.errors.length;
    }
    console.log(`\n  arch-guard completed in ${elapsedMs} ms (${totalErrors} error(s))`);
  } else {
    totalErrors = reports.reduce((s, r) => s + r.errors.length, 0);
  }

  process.exit(totalErrors > 0 ? 1 : 0);
}

// Only execute CLI main when run directly (allows importing evaluateSpdx in tests)
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  await main();
}
