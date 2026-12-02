// The last address each list showed in this tab, so the crumb above a detail page returns to
// the list as it was left: its filter, sort and row. Held as the hash text, so this module
// reads nothing from the router and the router may write into it.

const LISTS = ['activities', 'routes', 'sections'] as const;

const held = new Map<string, string>();

const screenOf = (hash: string): string | null => {
  const match = /^#\/([^/?]+)(?:\?|$)/.exec(hash);
  const screen = match?.[1];
  return screen !== undefined && (LISTS as readonly string[]).includes(screen) ? screen : null;
};

/** Records `hash` when it is a list's own address; any other address is ignored. */
export function rememberList(hash: string): void {
  const screen = screenOf(hash);
  if (screen !== null) held.set(screen, hash);
}

/** The last address `screen` showed, or its bare address before any was shown. */
export function listHref(screen: (typeof LISTS)[number]): string {
  return held.get(screen) ?? `#/${screen}`;
}

/** Forgets every list, for a test. */
export function forgetLists(): void {
  held.clear();
}
