import { tokenFor, type TokenHit } from './tokenFor';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One rendered host view: where it landed and the style it resolved to. */
export interface AnnotatedNode {
  rect: Rect;
  style: Record<string, unknown>;
  isText?: boolean;
}

export type AnnotationKind = 'padding' | 'gap' | 'radius' | 'text';

export interface Annotation {
  kind: AnnotationKind;
  label: string;
  offLadder: boolean;
  /** The band the label belongs to, in the same coordinates as the node's rect. */
  rect: Rect;
}

type Side = 'Top' | 'Right' | 'Bottom' | 'Left';
const SIDES: readonly Side[] = ['Top', 'Right', 'Bottom', 'Left'];

function num(style: Record<string, unknown>, key: string): number | undefined {
  const v = style[key];
  return typeof v === 'number' ? v : undefined;
}

/** The padding of one side: the side, then its axis, then the all-sides value. */
function paddingOf(style: Record<string, unknown>, side: Side): number | undefined {
  const axis = side === 'Top' || side === 'Bottom' ? 'paddingVertical' : 'paddingHorizontal';
  return num(style, `padding${side}`) ?? num(style, axis) ?? num(style, 'padding');
}

function describe(name: string, hit: TokenHit): { label: string; offLadder: boolean } {
  return hit.onLadder
    ? { label: `${name} ${hit.name}`, offLadder: false }
    : { label: `${name} ${hit.value}`, offLadder: true };
}

function band(rect: Rect, side: Side, size: number): Rect {
  switch (side) {
    case 'Top':
      return { x: rect.x, y: rect.y, width: rect.width, height: size };
    case 'Bottom':
      return { x: rect.x, y: rect.y + rect.height - size, width: rect.width, height: size };
    case 'Left':
      return { x: rect.x, y: rect.y, width: size, height: rect.height };
    default:
      return { x: rect.x + rect.width - size, y: rect.y, width: size, height: rect.height };
  }
}

/** The labelled bands of one node: each padding side, gap, corner radius and text metrics. */
export function annotationsFor(node: AnnotatedNode): Annotation[] {
  const out: Annotation[] = [];
  const { rect, style } = node;
  for (const side of SIDES) {
    const value = paddingOf(style, side);
    if (!value) continue;
    out.push({
      kind: 'padding',
      ...describe(`padding${side}`, tokenFor('spacing', value)),
      rect: band(rect, side, value),
    });
  }
  for (const key of ['gap', 'rowGap', 'columnGap'] as const) {
    const value = num(style, key);
    if (value) out.push({ kind: 'gap', ...describe(key, tokenFor('spacing', value)), rect });
  }
  const radius = num(style, 'borderRadius');
  if (radius) {
    out.push({ kind: 'radius', ...describe('borderRadius', tokenFor('radius', radius)), rect });
  }
  const fontSize = num(style, 'fontSize');
  if (node.isText && fontSize) {
    const lineHeight = num(style, 'lineHeight');
    const hit = tokenFor('type', fontSize, lineHeight);
    const metrics = lineHeight ? `${fontSize}/${lineHeight}` : `${fontSize}`;
    out.push({
      kind: 'text',
      label: hit.onLadder ? `${hit.name} ${metrics}` : `text ${metrics}`,
      offLadder: !hit.onLadder,
      rect,
    });
  }
  return out;
}
