// What the keyboard sheet lists: the pages' digits and `g` chords, then every registered
// shortcut. With the single-key shortcuts off, nothing that types a character is listed, so
// the sheet names only keys that work (WCAG 2.1.4).

import type { ParseKeys } from 'i18next';

import type { NavGroup } from './pages';
import type { Shortcut } from './shortcuts';

export type SheetEntry = {
  group: 'pages' | Shortcut['group'];
  keys: readonly string[];
  /** The translation key naming what the keys do. */
  label: ParseKeys;
  /** The `g` chord that also reaches a page; set on page entries only. */
  chord?: readonly string[];
};

/** True when the first key is a bare character, which the single-key switch turns off. */
export function isSingleKey(keys: readonly string[]): boolean {
  return /^[\x21-\x7e]$/.test(keys[0] ?? '');
}

/** The sheet's entries, in the order they are shown. */
export function sheetEntries(
  nav: readonly NavGroup[],
  registered: readonly Shortcut[],
  singleKeys: boolean,
  digitOf: (index: number) => string
): SheetEntry[] {
  const entries: SheetEntry[] = [];
  if (singleKeys) {
    nav
      .flatMap((group) => group.entries)
      .forEach((page, index) => {
        entries.push({
          group: 'pages',
          keys: digitOf(index) === '' ? [] : [digitOf(index)],
          chord: ['g', page.chord],
          label: page.title,
        });
      });
  }
  const seen = new Set<string>();
  for (const shortcut of registered) {
    if (!singleKeys && isSingleKey(shortcut.keys)) continue;
    const id = `${shortcut.group}:${shortcut.keys.join(' ')}:${shortcut.label}`;
    if (seen.has(id)) continue;
    seen.add(id);
    entries.push({ group: shortcut.group, keys: shortcut.keys, label: shortcut.label });
  }
  return entries;
}

/** "Ctrl", or the Command glyph on an Apple platform. */
export function controlKeyLabel(platform: string, ctrl = 'Ctrl'): string {
  return /^(Mac|iPhone|iPad|iPod)/i.test(platform) ? '⌘' : ctrl;
}
