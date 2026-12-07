import React from 'react';
import { Result } from './Fields.jsx';
import { WorkbenchForm, WorkbenchOutput } from '../primitives/CalculatorWorkbench';
import { ResultCard } from '../primitives/ResultCard';

const OUTPUT_COMPONENT_RE = /(?:Results?|Output)$/;

function isExplicitForm(node) {
  if (!React.isValidElement(node)) return false;
  return node.type === WorkbenchForm || node.props?.['data-card-slot'] === 'form';
}

function isNamedOutputComponent(type) {
  if (typeof type !== 'function' && (typeof type !== 'object' || type === null)) return false;
  if (type.cardSlot === 'output') return true;
  const name = type.displayName || type.name || '';
  return OUTPUT_COMPONENT_RE.test(name);
}

function isDirectOutput(node) {
  if (!React.isValidElement(node)) return false;
  return (
    node.type === WorkbenchOutput
    || node.type === Result
    || node.type === ResultCard
    || node.props?.['data-card-slot'] === 'output'
    || isNamedOutputComponent(node.type)
  );
}

function containsOutput(nodes) {
  return React.Children.toArray(nodes).some((node) => {
    if (!React.isValidElement(node)) return false;
    if (isExplicitForm(node)) return false;
    if (isDirectOutput(node)) return true;
    if (node.type === React.Fragment || typeof node.type === 'string') {
      return containsOutput(node.props?.children);
    }
    return false;
  });
}

function anyValue(node) {
  if (!React.isValidElement(node)) return false;
  if (isExplicitForm(node)) return false;
  if (node.type === Result || node.type === ResultCard) {
    return node.props?.value !== null && node.props?.value !== undefined;
  }
  if (node.type === WorkbenchOutput) {
    const kids = React.Children.toArray(node.props?.children);
    return kids.some((child) => {
      if (!React.isValidElement(child)) return child !== null && child !== undefined && child !== false && child !== '';
      if (child.type === Result || child.type === ResultCard) return anyValue(child);
      return true;
    });
  }
  if (node.props?.['data-card-slot'] === 'output' || isNamedOutputComponent(node.type)) {
    const props = node.props ?? {};
    if ('value' in props) return props.value !== null && props.value !== undefined;
    if ('shown' in props) return Boolean(props.shown);
    return true;
  }
  if (node.type === React.Fragment || typeof node.type === 'string') {
    return React.Children.toArray(node.props?.children).some(anyValue);
  }
  return false;
}

/**
 * Tab workbench container split into a left form column (`.card-main`) and a
 * right output column (`.card-results`).
 *
 * Supports explicit `<WorkbenchForm>` / `<WorkbenchOutput>` slots, `<Result>`,
 * `<ResultCard>`, and section output components (`*Results` / `*Output` such as
 * `BioGibsonResults`, `BioProteinResults`, `BioQpcrResults`, `BioPrimerResults`).
 */
export default function Card({ className = '', children }) {
  const flat = [];
  const walk = (nodes) => {
    React.Children.forEach(nodes, (child) => {
      if (!React.isValidElement(child)) return;
      if (child.type === React.Fragment) {
        walk(child.props.children);
        return;
      }
      flat.push(child);
    });
  };
  walk(children);

  const holdsOutput = (node) => React.isValidElement(node) && containsOutput([node]);
  const results = flat.filter(holdsOutput);
  const form = flat.filter((c) => !holdsOutput(c));
  const willRender = results.some(anyValue);

  return (
    <div className={`card${className ? ` ${className}` : ''}`}>
      <div className="card-main">{form}</div>
      {willRender && <div className="card-results">{results}</div>}
    </div>
  );
}
