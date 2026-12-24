// Which locale strings a change has left behind its English.
//
// A translation is made against one text of its reference bundle. A change that
// alters that text and leaves the locale's own text as it was leaves the locale
// saying what the English used to say, and the athlete reads the old meaning in
// their own language. Judged over one change: the reference keys it altered, and
// the locale still holding the key on both sides with the same text.

/** The keys whose value differs between two bundles, a removed key included. */
export function changedKeys(before, after) {
  const changed = new Set();
  for (const [key, text] of after) if (before.get(key) !== text) changed.add(key);
  for (const key of before.keys()) if (!after.has(key)) changed.add(key);
  return changed;
}

/**
 * The keys a locale holds that its reference changed without the locale following.
 *
 * `before` and `after` are `{ reference, locale }`, each Map from dotted key to
 * text, an empty Map where the bundle does not exist. A key the locale did not
 * hold on both sides has nothing to go stale, and a reference key that was
 * removed leaves an orphan, not a stale string.
 */
export function staleLocaleKeys(before, after) {
  const localeChanged = changedKeys(before.locale, after.locale);
  return [...changedKeys(before.reference, after.reference)]
    .filter((key) => after.reference.has(key) && after.locale.has(key) && !localeChanged.has(key))
    .sort();
}
