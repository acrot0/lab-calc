import React from 'react';

const ALLOWED_SVG_TAGS = new Set([
  'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'clipPath', 'title', 'text', 'tspan',
]);

const ATTR_MAP: Record<string, string> = {
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-dashoffset': 'strokeDashoffset',
  'stroke-miterlimit': 'strokeMiterlimit',
  'stroke-opacity': 'strokeOpacity',
  'fill-opacity': 'fillOpacity',
  'fill-rule': 'fillRule',
  'clip-rule': 'clipRule',
  'clip-path': 'clipPath',
  'vector-effect': 'vectorEffect',
  'font-size': 'fontSize',
  'font-weight': 'fontWeight',
  'font-family': 'fontFamily',
  'text-anchor': 'textAnchor',
  'letter-spacing': 'letterSpacing',
  'word-spacing': 'wordSpacing',
  'dominant-baseline': 'dominantBaseline',
  'stop-color': 'stopColor',
  'stop-opacity': 'stopOpacity',
  class: 'className',
};

function parseAttrs(raw: string): Record<string, string> {
  const props: Record<string, string> = {};
  const attrRe = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(raw)) !== null) {
    const k = m[1]!;
    if (k.startsWith('on') || k === 'style') continue;
    props[ATTR_MAP[k] ?? k] = m[2] ?? m[3] ?? '';
  }
  return props;
}

/**
 * Pure, CSP-safe parser converting compile-time static SVG markup into React elements
 * without ever touching `dangerouslySetInnerHTML`.
 */
export function renderSvgNodes(markup: string): React.ReactNode[] {
  const tokenRe = /<(\/?)([A-Za-z][A-Za-z0-9]*)([^>]*?)(\/?)>/g;
  const rootChildren: React.ReactNode[] = [];
  const stack: Array<{ tag: string; props: Record<string, unknown>; children: React.ReactNode[] }> = [];
  let keyCounter = 0;
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  const pushNode = (node: React.ReactNode) => {
    if (stack.length > 0) stack[stack.length - 1]!.children.push(node);
    else rootChildren.push(node);
  };

  while ((m = tokenRe.exec(markup)) !== null) {
    if (m.index > lastIdx && stack.length > 0) {
      const text = markup.slice(lastIdx, m.index).trim();
      if (text) stack[stack.length - 1]!.children.push(text);
    }
    lastIdx = tokenRe.lastIndex;

    const isClose = m[1] === '/';
    const tag = m[2]!;
    const attrStr = m[3] ?? '';
    const isSelfClose = m[4] === '/';

    if (!ALLOWED_SVG_TAGS.has(tag)) continue;

    if (isClose) {
      const frame = stack.pop();
      if (frame) {
        pushNode(React.createElement(frame.tag, frame.props, ...frame.children));
      }
      continue;
    }

    const props: Record<string, unknown> = { ...parseAttrs(attrStr), key: `sn-${keyCounter++}` };
    if (isSelfClose) {
      pushNode(React.createElement(tag, props));
    } else {
      stack.push({ tag, props, children: [] });
    }
  }

  while (stack.length > 0) {
    const frame = stack.pop()!;
    pushNode(React.createElement(frame.tag, frame.props, ...frame.children));
  }
  return rootChildren;
}
