// The order of a detail page's More menu. Every page hands its items over in groups and the
// header draws them in this one order, so an action sits in the same place on every page: what
// opens or compares the item, then its files, then its settings, with what cannot be taken back last.

import type { MenuItem } from './Menu';

export type MenuGroups = {
  /** Opens or compares the item. */
  open?: readonly MenuItem[];
  /** Saves the item as a file. */
  files?: readonly MenuItem[];
  /** Opens the item's settings. */
  manage?: readonly MenuItem[];
  /** Cannot be taken back; always last. */
  destructive?: readonly MenuItem[];
};

const ORDER = ['open', 'files', 'manage', 'destructive'] as const;

/** The groups' items in the fixed order, the first item of each later group marked with a divider. */
export function orderedMenu(groups: MenuGroups): MenuItem[] {
  const items: MenuItem[] = [];
  for (const key of ORDER) {
    (groups[key] ?? []).forEach((item, at) => {
      items.push(at === 0 && items.length > 0 ? { ...item, dividerBefore: true } : item);
    });
  }
  return items;
}
