import { FfiSourceKind } from 'veloqrs';

const KEYS = {
  [FfiSourceKind.Intervals]: 'intervals',
  [FfiSourceKind.Garmin]: 'garmin',
  [FfiSourceKind.Files]: 'files',
  [FfiSourceKind.Phone]: 'phone',
  [FfiSourceKind.HealthConnect]: 'healthConnect',
  [FfiSourceKind.AppleHealth]: 'appleHealth',
} as const satisfies Record<FfiSourceKind, string>;

/**
 * The word a source kind goes by where a string is needed: a testID or an
 * i18n key segment. The table is exhaustive over the engine's kinds, so a kind
 * added there fails the type check here until it is named.
 */
export function sourceKindKey(kind: FfiSourceKind): string {
  return KEYS[kind];
}

/** The kind a word names, or undefined for a word no kind goes by. */
export function sourceKindOf(key: string): FfiSourceKind | undefined {
  const found = Object.entries(KEYS).find(([, word]) => word === key);
  return found ? (Number(found[0]) as FfiSourceKind) : undefined;
}
