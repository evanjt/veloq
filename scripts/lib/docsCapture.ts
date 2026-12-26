/**
 * The device half of the docs walks (site/src/walks.ts): what a capture run reads off the screen
 * at each step, the crop it cuts from the measured bounds, and the sweep that lists pictures
 * whose sources changed since they were taken.
 *
 * The screen is read from a UI Automator dump, where a React Native testID is the node's
 * resource-id. A step passes when the element it names is on screen and shows the step's label,
 * and a tap under a group passes only when the nearest group heading above the row is that group,
 * so a row moved to another group fails its walk even though every testID is still in the source.
 *
 * Nothing here touches a device or the disk: scripts/capture-docs-walks.ts drives the phone.
 */

import { stepTestId, type Walk, type Walks, type WalkStep } from '../../site/src/walks';

interface Png {
  width: number;
  height: number;
  data: Buffer;
}
const { PNG } = require('pngjs') as {
  PNG: {
    new (size: { width: number; height: number }): Png;
    sync: { read(bytes: Buffer): Png; write(png: Png): Buffer };
    bitblt(
      source: Png,
      target: Png,
      sourceX: number,
      sourceY: number,
      width: number,
      height: number,
      targetX: number,
      targetY: number
    ): void;
  };
};

/** Where the pictures and the record of what each was taken from are kept. */
export const CAPTURES_FILE = 'site/src/captures.json';
export const PICTURES_DIR = 'site/src/assets/walks';

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** One node of a dump: its testID, the text and description it carries, where it is drawn. */
export interface ScreenNode {
  id: string;
  text: string;
  desc: string;
  bounds: Bounds;
  /** Whether the view reports itself selected, as the tab in front of a pager does. */
  selected: boolean;
  parent: ScreenNode | null;
  children: ScreenNode[];
}

/** A picture and what it was taken from. */
export interface Capture {
  picture: string;
  /** The commit the app was built from. */
  sha: string;
  /** The installed build's stamp. */
  build: string;
  theme: string;
  /** The walk as it stood when the picture was taken. */
  walk: Walk;
  /**
   * Each file the picture was drawn from, to its git blob hash when taken. The sweep compares the
   * hashes rather than diffing against the commit, which a squash of the history can remove.
   */
  sources: Record<string, string>;
  /** The bounds the picture was cut to, in screen pixels. */
  bounds: Bounds;
  /**
   * The same walk taken in the dark theme, from the same sources: a page shows both and the
   * reader's theme picks one. A new light picture drops it, since it was drawn from older sources.
   */
  dark?: { picture: string; build: string; bounds: Bounds };
}

export type Captures = Record<string, Capture>;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function unescapeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) {
      return String.fromCodePoint(parseInt(name.slice(2), 16));
    }
    if (name.startsWith('#')) return String.fromCodePoint(parseInt(name.slice(1), 10));
    return ENTITIES[name] ?? whole;
  });
}

function boundsOf(text: string | undefined): Bounds {
  const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(text ?? '');
  if (!match) return { left: 0, top: 0, right: 0, bottom: 0 };
  const [left, top, right, bottom] = match.slice(1).map(Number) as [number, number, number, number];
  return { left, top, right, bottom };
}

/** A testID from a resource-id, which a native view may prefix with its package. */
function testIdOf(resourceId: string): string {
  const at = resourceId.indexOf(':id/');
  return at === -1 ? resourceId : resourceId.slice(at + 4);
}

/** Every node of a UI Automator dump, in document order. */
export function parseUiDump(xml: string): ScreenNode[] {
  const nodes: ScreenNode[] = [];
  const open: ScreenNode[] = [];
  for (const [tag, attributes = '', selfClosing] of xml.matchAll(
    /<node\b([^>]*?)(\/?)>|<\/node>/g
  )) {
    if (tag === '</node>') {
      open.pop();
      continue;
    }
    const fields = new Map(
      [...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name = '', value = '']) => [
        name,
        unescapeXml(value),
      ])
    );
    const parent = open[open.length - 1] ?? null;
    const node: ScreenNode = {
      id: testIdOf(fields.get('resource-id') ?? ''),
      text: fields.get('text') ?? '',
      desc: fields.get('content-desc') ?? '',
      bounds: boundsOf(fields.get('bounds')),
      selected: fields.get('selected') === 'true',
      parent,
      children: [],
    };
    parent?.children.push(node);
    nodes.push(node);
    if (selfClosing !== '/') open.push(node);
  }
  return nodes;
}

/**
 * Whether a tap on `id` did anything: the element left the screen, it is a tab that stays and is
 * now the one in front, or an element opened that was not there before, as a menu does over its
 * own button.
 */
export function tapTookEffect(before: ScreenNode[], after: ScreenNode[], id: string): boolean {
  const now = findNode(after, id);
  if (!now) return true;
  if (now.selected && !findNode(before, id)?.selected) return true;
  const known = new Set(before.map((node) => node.id));
  return after.some((node) => node.id !== '' && !known.has(node.id));
}

/** The first node carrying a testID, or undefined when it is not on screen. */
export function findNode(nodes: ScreenNode[], id: string): ScreenNode | undefined {
  return nodes.find((node) => node.id === id && node.bounds.bottom > node.bounds.top);
}

function normalise(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLocaleLowerCase('en');
}

/**
 * Whether a text on screen is one of the labels. A label with a value put into it, such as a
 * count, `All efforts ({{n}})`, takes any value in its place.
 */
function isLabel(labels: string[]): (text: string) => boolean {
  const patterns = labels.map((label) => {
    const parts = normalise(label).split(/\{\{[^}]+\}\}/);
    return new RegExp(
      `^${parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`
    );
  });
  return (text) => text !== '' && patterns.some((pattern) => pattern.test(normalise(text)));
}

/**
 * Whether a node shows a label: as the text or description of the node or anything inside it, or
 * as the description of an element around it, which is where a button's accessible name sits. The
 * case is ignored, since a group heading is drawn in capitals.
 */
export function showsLabel(node: ScreenNode, labels: string[]): boolean {
  const shows = isLabel(labels);
  const seen: string[] = [];
  const inside = (at: ScreenNode) => {
    seen.push(at.text, at.desc);
    at.children.forEach(inside);
  };
  inside(node);
  for (let up = node.parent; up; up = up.parent) seen.push(up.desc);
  return seen.some(shows);
}

/** Whether any node on screen shows one of the labels, as a sheet shows its title once open. */
export function showsAnywhere(nodes: ScreenNode[], labels: string[]): boolean {
  const shows = isLabel(labels);
  return nodes.some(
    (node) => node.bounds.bottom > node.bounds.top && [node.text, node.desc].some(shows)
  );
}

/** The lowest group heading on screen whose bottom is at or above `top`, by testID. */
export function headingAbove(
  nodes: ScreenNode[],
  top: number,
  groups: ReadonlySet<string>
): string | undefined {
  let best: ScreenNode | undefined;
  for (const node of nodes) {
    if (!groups.has(node.id) || node.bounds.bottom > top) continue;
    if (!best || node.bounds.bottom > best.bounds.bottom) best = node;
  }
  return best?.id;
}

/** What a step needs to judge it against the screen. */
export interface StepContext {
  /** The texts a label key may show as, one per English locale the app may run in. */
  labels: (key: string) => string[];
  /** The testIDs of every group heading in the source. */
  groups: ReadonlySet<string>;
  /** The testID of the button a tab is pressed by. */
  tabButton: (tab: string) => string | undefined;
  /**
   * The group heading above the screen's top edge, the lowest one an earlier dump of this walk
   * showed, for a row whose heading has scrolled off.
   */
  headingOffScreen?: string;
  /** The group the previous step named, which a tap must sit under. */
  group?: string;
}

/** The id the platform gives the control that opens a header search field. */
const SEARCH_BUTTON = 'search_button';

/** The testID a step presses or looks for, or undefined for a tab the bar does not carry. */
export function stepTarget(step: WalkStep, context: StepContext): string | undefined {
  if ('tab' in step) return context.tabButton(step.tab);
  if ('link' in step) return undefined;
  if ('family' in step) return step.family;
  if ('field' in step) return SEARCH_BUTTON;
  return stepTestId(step);
}

/**
 * The step's verdict against one dump: the node it presses or reads, or what is wrong. Undefined
 * as both means the element is not on screen, and the caller scrolls. A row shows the athlete's
 * data and a sheet's control shows no title of its own, so neither is read for its label: the
 * sheet's title is read once it is open (`showsAnywhere`).
 */
export function judgeStep(
  step: Exclude<WalkStep, { link: string }>,
  nodes: ScreenNode[],
  context: StepContext
): { node?: ScreenNode; problem?: string } {
  if ('choose' in step) {
    const shows = isLabel(context.labels(step.label));
    const entry = nodes.find((node) => node.bounds.bottom > node.bounds.top && shows(node.text));
    return entry ? { node: entry } : {};
  }
  if ('family' in step) {
    const members = nodes.filter(
      (node) => node.id.startsWith(step.family) && node.bounds.bottom > node.bounds.top
    );
    const first = members.reduce<ScreenNode | undefined>(
      (best, node) => (best && best.bounds.top <= node.bounds.top ? best : node),
      undefined
    );
    return first ? { node: first } : {};
  }
  const id = stepTarget(step, context);
  if (id === undefined) return { problem: `tab ${'tab' in step ? step.tab : ''} has no button` };
  const node = findNode(nodes, id);
  if (!node) return {};
  // A start step that opens a control names its label for that control. The control may sit below
  // the fold, so the run scrolls to it and judges the label there, not on the screen's subtree.
  if ('start' in step && step.open !== undefined) return { node };
  if ('row' in step || 'sheet' in step || 'field' in step || 'scroll' in step) return { node };
  const shown = 'shows' in step ? step.shows : undefined;
  if (shown !== undefined || step.label !== undefined) {
    const labels = shown !== undefined ? [shown] : context.labels(step.label ?? '');
    if (!showsLabel(node, labels)) {
      return { problem: `${id} does not show ${step.label ?? shown} (${labels.join(' or ')})` };
    }
  }
  if ('tap' in step && context.group !== undefined) {
    const under = headingAbove(nodes, node.bounds.top, context.groups) ?? context.headingOffScreen;
    if (under !== context.group) {
      return {
        problem: `${id} sits under ${under ?? 'no group'} on screen, not ${context.group}`,
      };
    }
  }
  return { node };
}

/**
 * How far to drag the page up so a cropped element sits whole above what covers the screen's
 * foot, in pixels. A card below the fold is mounted once any of it shows, so reaching it is not
 * enough: the picture is cut to its bounds on screen, and the tab bar would be in it. The drag
 * stops short of taking the element's top above the view, for an element taller than the view.
 */
export function scrollToFit(bounds: Bounds, view: { top: number; bottom: number }): number {
  const hidden = bounds.bottom - view.bottom;
  if (hidden <= 0) return 0;
  return Math.min(hidden, Math.max(0, bounds.top - view.top));
}

/** The box a picture is cut to: the bounds, inside the screen, refused when nothing is left. */
export function cropBox(bounds: Bounds, width: number, height: number): Bounds {
  const box = {
    left: Math.max(0, Math.min(width, bounds.left)),
    top: Math.max(0, Math.min(height, bounds.top)),
    right: Math.max(0, Math.min(width, bounds.right)),
    bottom: Math.max(0, Math.min(height, bounds.bottom)),
  };
  if (box.right <= box.left || box.bottom <= box.top) {
    throw new Error(
      `the bounds [${bounds.left},${bounds.top}][${bounds.right},${bounds.bottom}] lie outside the ${width}x${height} screen`
    );
  }
  return box;
}

/** A PNG cut to a box of it. */
export function cropPng(png: Buffer, box: Bounds): Buffer {
  const source = PNG.sync.read(png);
  const cut = cropBox(box, source.width, source.height);
  const width = cut.right - cut.left;
  const height = cut.bottom - cut.top;
  const out = new PNG({ width, height });
  PNG.bitblt(source, out, cut.left, cut.top, width, height, 0, 0);
  return PNG.sync.write(out);
}

/** A picture to take again, and why. */
export interface StaleCapture {
  id: string;
  reasons: string[];
}

/**
 * Every walk whose picture is missing or no longer shows what the walk reaches: the walk changed,
 * a source it was drawn from changed since it was taken, or the walk is gone. `hashOf` gives a
 * file's git blob hash as it stands now, undefined for a file that is gone.
 */
export function staleCaptures(
  walks: Walks,
  captures: Captures,
  hashOf: (path: string) => string | undefined
): StaleCapture[] {
  const stale: StaleCapture[] = [];
  const ids = [...new Set([...Object.keys(walks), ...Object.keys(captures)])].sort();
  for (const id of ids) {
    const walk = walks[id];
    const capture = captures[id];
    if (!walk) {
      stale.push({ id, reasons: ['its walk is gone from the walks file'] });
      continue;
    }
    if (!capture) {
      stale.push({ id, reasons: ['it has no picture'] });
      continue;
    }
    const reasons: string[] = [];
    if (!capture.dark) reasons.push('it has no dark picture');
    if (JSON.stringify(capture.walk) !== JSON.stringify(walk)) {
      reasons.push('its walk changed since the picture was taken');
    }
    const changed = Object.entries(capture.sources)
      .filter(([path, hash]) => hashOf(path) !== hash)
      .map(([path]) => path);
    if (changed.length > 0) reasons.push(`changed since ${capture.sha}: ${changed.join(', ')}`);
    if (reasons.length > 0) stale.push({ id, reasons });
  }
  return stale;
}
