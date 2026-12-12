#!/usr/bin/env node
// Every TextView in a widget layout draws the app's face.
//
// A TextView that names no family draws in the phone's own sans, whatever the rest of the widget
// draws in, and nothing on the app's side fails: the launcher simply shows two faces. The widget
// family is a font resource the widget plugin writes, at 400 and 700, so `textStyle="bold"` picks
// the bold file. The configure screens are held to it too, since they are the widget's own
// screens.
//
// The layouts are read from the tree the commit records: the index inside a checkout, and the disk
// for a fixture root that is not a repository. A layout directory that moved or was renamed leaves
// nothing to check, which is refused rather than passed.
//
// Usage: node scripts/lint-widget-face.mjs [--root DIR]

import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const FAMILY = '@font/widget_manrope';
const LAYOUT = /^widget\/android\/res\/layout\/([^/]+\.xml)$/;

const root = guardRoot(import.meta.url);

const layouts = [...treeSources(root, ['widget/android/res'])]
  .map(([path, bytes]) => [LAYOUT.exec(path)?.[1], bytes])
  .filter(([file]) => file !== undefined);
refuseEmptyListing(new Map(layouts), 'lint-widget-face: widget layouts');

const found = [];
for (const [file, bytes] of layouts) {
  const xml = bytes.toString('utf8').replace(/<!--[\s\S]*?-->/g, '');
  for (const [, rest] of xml.matchAll(/<TextView\b([^>]*?)\/?>/g)) {
    const family = rest.match(/android:fontFamily="([^"]*)"/)?.[1];
    if (family === FAMILY) continue;
    const id = rest.match(/android:id="([^"]*)"/)?.[1];
    found.push(
      `${file}: TextView${id ? ` ${id}` : ''} ${family ? `names ${family}` : 'names no family'}, not ${FAMILY}`
    );
  }
}

if (found.length > 0) {
  console.error(found.join('\n'));
  console.error(`${found.length} widget label(s) would draw outside the app's face.`);
  process.exit(1);
}
