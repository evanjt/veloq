#!/usr/bin/env node
// A widget layout must inflate on a launcher, and must not squeeze its own columns to nothing.
//
// A launcher inflates a widget through RemoteViews, which refuses every class outside a short
// list, a plain `View` spacer included. The host then shows its own error card in place of the
// widget, and nothing on the app's side fails. The configure screens are ordinary activities, so
// a layout named `_configure` is not held to the list.
//
// A LinearLayout with no orientation, or `horizontal`, lays its children in a row. A child
// `match_parent` wide and carrying no weight takes the whole row, so every sibling given 0dp and a
// weight measures 0 wide and its subtree draws nothing. The widget still inflates and binds, and
// the only sign is a card with one line on it. A full-width child belongs in a vertical
// container beside the row.
//
// A widget whose info sets `resizeMode="none"` is drawn in the cell its minimum size declares and
// never grows, so its layout must fit that cell: padding, glyph, margins and one line of label at
// the smallest size the label may shrink to. The label must shrink, since a translation can be
// several times the English word and a fixed text size clips it.
//
// The layouts, the info files and the theme come from the tree the commit records: the index inside
// a checkout, and the disk for a fixture root that is not a repository. A layout directory that
// moved or was renamed leaves nothing to check, which is refused rather than passed.
//
// Usage: node scripts/lint-widget-layouts.mjs [--root DIR]

import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const root = guardRoot(import.meta.url);
const sources = treeSources(root, ['widget/android/res']);
const text = (path) => sources.get(path)?.toString('utf8');
const LAYOUT = /^widget\/android\/res\/layout\/([^/]+\.xml)$/;
const INFO = /^widget\/android\/res\/xml\/[^/]+\.xml$/;
const layouts = [...sources]
  .map(([path, bytes]) => [LAYOUT.exec(path)?.[1], bytes])
  .filter(([file]) => file !== undefined);
refuseEmptyListing(new Map(layouts), 'lint-widget-layouts: widget layouts');

const attr = (tag, name) => tag.match(new RegExp(`android:${name}="([^"]*)"`))?.[1];

/** Every element as { tag, attrs, children }, from a flat tag scan. */
function parse(xml) {
  const top = { children: [] };
  const stack = [top];
  for (const m of xml
    .replace(/<!--[\s\S]*?-->/g, '')
    .matchAll(/<(\/?)([A-Za-z][\w.]*)([^>]*?)(\/?)>/g)) {
    const [, closing, name, rest, selfClosing] = m;
    if (closing) {
      stack.pop();
      continue;
    }
    const node = { name, rest, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return top.children;
}

// What RemoteViews inflates, as the platform lists it, with the tags a layout file may also hold.
const REMOTE_VIEWS = new Set([
  'AdapterViewFlipper',
  'AnalogClock',
  'Button',
  'CheckBox',
  'Chronometer',
  'FrameLayout',
  'GridLayout',
  'GridView',
  'ImageButton',
  'ImageView',
  'LinearLayout',
  'ListView',
  'ProgressBar',
  'RadioButton',
  'RadioGroup',
  'RelativeLayout',
  'StackView',
  'Switch',
  'TextClock',
  'TextView',
  'ViewFlipper',
  'ViewStub',
  'include',
  'merge',
]);

function violations(node, file, out) {
  if (!file.includes('_configure') && !REMOTE_VIEWS.has(node.name)) {
    const id = attr(node.rest, 'id');
    out.push(`${file}: ${node.name}${id ? ` ${id}` : ''} cannot be inflated by a launcher`);
  }
  if (node.name === 'LinearLayout') {
    const orientation = attr(node.rest, 'orientation') ?? 'horizontal';
    if (orientation === 'horizontal') {
      const weighted = node.children.some(
        (c) => attr(c.rest, 'layout_width') === '0dp' && attr(c.rest, 'layout_weight')
      );
      for (const c of node.children) {
        if (
          weighted &&
          attr(c.rest, 'layout_width') === 'match_parent' &&
          !attr(c.rest, 'layout_weight')
        ) {
          const id = attr(c.rest, 'id') ?? c.name;
          out.push(
            `${file}: ${id} is match_parent wide beside weighted columns in a horizontal row`
          );
        }
      }
    }
  }
  for (const c of node.children) violations(c, file, out);
}

const dimensions = new Map();
for (const [, name, value] of (text('widget/android/res/values/widget_theme.xml') ?? '').matchAll(
  /<dimen name="([^"]+)">([\d.]+)(?:dp|sp)<\/dimen>/g
)) {
  dimensions.set(name, Number(value));
}

/** A size in dp or sp, or `undefined` when it is absent, or a name for a missing dimension. */
function size(value) {
  if (value === undefined) return undefined;
  if (value.startsWith('@dimen/')) {
    const name = value.slice('@dimen/'.length);
    return dimensions.has(name) ? dimensions.get(name) : name;
  }
  const m = value.match(/^([\d.]+)(?:dp|sp)$/);
  return m ? Number(m[1]) : value;
}

// One line of Manrope, the face every widget label draws, is its ascent and descent: 2,132 and 600
// units on its 2,000 to the em, in every weight the widgets ship.
const LINE = 1.37;
// Android's own floor when a label shrinks with no minimum given.
const AUTO_SIZE_MIN_DEFAULT = 12;

/** What a fixed-size layout's vertical root needs, as violations against the declared cell. */
function fixedCell(node, file, cell, out) {
  const unknown = [];
  const read = (tag, name, fallback = 0) => {
    const v = size(attr(tag, name));
    if (v === undefined) return fallback;
    if (typeof v === 'string') {
      unknown.push(v);
      return 0;
    }
    return v;
  };
  const pad = (tag, side) => read(tag, `padding${side}`, read(tag, 'padding'));
  if (node.name !== 'LinearLayout' || attr(node.rest, 'orientation') !== 'vertical') {
    out.push(`${file}: a fixed-size widget's root must be a vertical LinearLayout to be measured`);
    return;
  }
  let height = pad(node.rest, 'Top') + pad(node.rest, 'Bottom');
  const inner = cell.width - pad(node.rest, 'Left') - pad(node.rest, 'Right');
  for (const c of node.children) {
    height += read(c.rest, 'layout_marginTop') + read(c.rest, 'layout_marginBottom');
    const h = attr(c.rest, 'layout_height');
    if (c.name === 'TextView') {
      if (attr(c.rest, 'autoSizeTextType') !== 'uniform') {
        out.push(`${file}: a label in a fixed-size widget needs autoSizeTextType="uniform"`);
      }
      const min = read(c.rest, 'autoSizeMinTextSize', AUTO_SIZE_MIN_DEFAULT);
      const lines = Number(attr(c.rest, 'maxLines') ?? 1);
      if (h === 'wrap_content') height += read(c.rest, 'textSize') * LINE * lines;
      else if (h === '0dp' || h === 'match_parent') height += min * LINE * lines;
      else height += read(c.rest, 'layout_height');
    } else if (h !== 'match_parent' && h !== 'wrap_content') {
      height += read(c.rest, 'layout_height');
    }
    const w = attr(c.rest, 'layout_width');
    if (w !== 'match_parent' && w !== 'wrap_content' && read(c.rest, 'layout_width') > inner) {
      out.push(`${file}: a child is wider than the ${cell.width}dp cell less its padding`);
    }
  }
  for (const name of unknown) out.push(`${file}: ${name} is not a declared dimension`);
  if (height > cell.height) {
    out.push(`${file}: needs ${height.toFixed(1)}dp but the fixed cell is ${cell.height}dp`);
  }
}

const found = [];
for (const [file, bytes] of layouts) {
  for (const node of parse(bytes.toString('utf8'))) violations(node, file, found);
}

// RemoteViews resolves an id to the first view that holds it, so a second view under the same id
// is never bound, shown or pressed.
for (const [file, bytes] of layouts) {
  const seen = new Set();
  for (const [, id] of bytes
    .toString('utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .matchAll(/android:id="@\+id\/([^"]+)"/g)) {
    if (seen.has(id))
      found.push(`${file}: the id ${id} is declared twice, and only the first view is reached`);
    seen.add(id);
  }
}

for (const [path, bytes] of sources) {
  if (!INFO.test(path)) continue;
  const name = path.slice(path.lastIndexOf('/') + 1);
  const xml = bytes.toString('utf8');
  const layout = attr(xml, 'initialLayout')?.replace('@layout/', '');
  if (attr(xml, 'resizeMode') !== 'none' || !layout) continue;
  const cell = { width: size(attr(xml, 'minWidth')), height: size(attr(xml, 'minHeight')) };
  const file = `${layout}.xml`;
  const layoutXml = text(`widget/android/res/layout/${file}`);
  if (layoutXml === undefined) {
    found.push(`${name}: initialLayout @layout/${layout} has no layout file`);
    continue;
  }
  const [rootNode] = parse(layoutXml);
  if (rootNode) fixedCell(rootNode, file, cell, found);
}

if (found.length > 0) {
  console.error(found.join('\n'));
  process.exit(1);
}
