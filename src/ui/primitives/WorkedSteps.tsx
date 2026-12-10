import React, { useEffect, useId, useRef, useState } from 'react';
import { Collapse } from './Collapse';

export interface WorkedStepEntry {
  readonly term: string;
  readonly value?: string | number;
  readonly detail?: string;
  readonly section?: 'formula' | 'substitution' | 'result';
}

export interface WorkedStepsProps {
  steps: readonly WorkedStepEntry[];
  label?: string;
  locale?: 'zh' | 'en';
  defaultOpen?: boolean;
  className?: string;
}

const SECTION_LABELS = {
  zh: {
    formula: '计算公式',
    substitution: '数值代入',
    result: '推导结果',
    copyMd: '复制 Markdown',
    copied: '已复制',
  },
  en: {
    formula: 'Formula',
    substitution: 'Substitution',
    result: 'Result',
    copyMd: 'Copy Markdown',
    copied: 'Copied',
  },
} as const;

/** Normalize ASCII minus signs to typographic U+2212 `−` in numeric/chemical text. */
export function formatTypographicMinus(input: string): string {
  return input.replace(/(^|[\s(=×*/+,;\[])-(?=\d)/g, '$1\u2212');
}

/**
 * Render inline chemical formulas and scientific notation with native <sub>/<sup>
 * and U+2212 minus, without innerHTML or external parser dependencies.
 * Handles patterns like `H2O`, `Ca(OH)2`, `Fe^3+`, `10^-7`, `SO4^2-`.
 */
export function renderScientificText(raw: string): React.ReactNode {
  const text = formatTypographicMinus(raw);
  const tokens: React.ReactNode[] = [];
  // Matches: ^exponent (e.g. ^-7, ^2+, ^3-) OR chemical subscript digits after element/closing paren.
  const regex = /\^([+-]?\d*[+-]?|\{[^}]+\})|(?<=[A-Za-z)\]])(\d+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    if (match[1] !== undefined) {
      const supRaw = match[1].startsWith('{') && match[1].endsWith('}')
        ? match[1].slice(1, -1)
        : match[1];
      tokens.push(<sup key={`sup-${key++}`}>{supRaw.replace(/-/g, '\u2212')}</sup>);
    } else if (match[2] !== undefined) {
      tokens.push(<sub key={`sub-${key++}`}>{match[2]}</sub>);
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens.length === 1 ? tokens[0] : tokens;
}

function classifySteps(steps: readonly WorkedStepEntry[]): {
  formula: WorkedStepEntry[];
  substitution: WorkedStepEntry[];
  result: WorkedStepEntry[];
} {
  const buckets = {
    formula: [] as WorkedStepEntry[],
    substitution: [] as WorkedStepEntry[],
    result: [] as WorkedStepEntry[],
  };

  steps.forEach((step, idx) => {
    if (step.section) {
      buckets[step.section].push(step);
      return;
    }
    if (idx === 0) {
      buckets.formula.push(step);
    } else if (idx === steps.length - 1 && steps.length >= 2) {
      buckets.result.push(step);
    } else {
      buckets.substitution.push(step);
    }
  });

  return buckets;
}

export function workedStepsToMarkdown(
  steps: readonly WorkedStepEntry[],
  locale: 'zh' | 'en' = 'zh',
): string {
  const labels = SECTION_LABELS[locale];
  const buckets = classifySteps(steps);
  const lines: string[] = [];

  for (const key of ['formula', 'substitution', 'result'] as const) {
    const list = buckets[key];
    if (list.length === 0) continue;
    lines.push(`### ${labels[key]}`);
    for (const s of list) {
      const val = s.value !== undefined ? formatTypographicMinus(String(s.value)) : '';
      const detail = s.detail ? ` — ${formatTypographicMinus(s.detail)}` : '';
      lines.push(`- **${s.term}**: ${val}${detail}`.trim());
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

export function WorkedSteps({
  steps,
  label,
  locale = 'zh',
  defaultOpen = false,
  className = '',
}: WorkedStepsProps): React.ReactElement | null {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  if (!steps || steps.length === 0) return null;

  const labels = SECTION_LABELS[locale];
  const heading = label ?? (locale === 'zh' ? '推导与计算过程' : 'Worked derivation');
  const buckets = classifySteps(steps);

  const handleCopy = async (): Promise<void> => {
    const md = workedStepsToMarkdown(steps, locale);
    try {
      await navigator.clipboard?.writeText(md);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked in insecure contexts; fail quietly.
    }
  };

  return (
    <div className={`lc-worked${className ? ` ${className}` : ''}`}>
      <div className="lc-worked-bar">
        <button
          type="button"
          className="lc-worked-toggle"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((v) => !v)}
        >
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>
          <span>{heading}</span>
        </button>

        {open && (
          <button type="button" className="lc-btn lc-btn--ghost lc-btn--sm" onClick={handleCopy}>
            {copied ? labels.copied : labels.copyMd}
          </button>
        )}
      </div>

      <Collapse open={open} id={contentId}>
        <div className="lc-worked-sections">
          {(['formula', 'substitution', 'result'] as const).map((sec) => {
            const list = buckets[sec];
            if (list.length === 0) return null;
            return (
              <section key={sec} className="lc-worked-section" aria-label={labels[sec]}>
                <div className="lc-worked-section-title">{labels[sec]}</div>
                <dl className="lc-worked-list">
                  {list.map((step, idx) => (
                    <div key={`${sec}-${idx}`} className="lc-worked-item">
                      <dt>{renderScientificText(step.term)}</dt>
                      <dd>
                        {step.value !== undefined && (
                          <strong>{renderScientificText(String(step.value))}</strong>
                        )}
                        {step.detail && (
                          <span>
                            {step.value !== undefined ? ' · ' : ''}
                            {renderScientificText(step.detail)}
                          </span>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
      </Collapse>
    </div>
  );
}
