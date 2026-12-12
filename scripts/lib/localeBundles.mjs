// What the locale lints and the normaliser share: how a bundle is flattened, which plural form a
// key is, and which regional bundle repeats which base.

export const LOCALES_DIR = 'src/i18n/locales';
export const REFERENCE = 'en-GB';
export const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const PLURAL_ORDER = ['zero', 'one', 'two', 'few', 'many', 'other'];

/** Each regional bundle and the base whose values it must not repeat. */
export const REGIONAL_PAIRS = [
  ['en-AU', 'en-GB'],
  ['en-US', 'en-GB'],
  ['es-419', 'es'],
  ['es-ES', 'es'],
];

export const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Every leaf of a bundle by dotted path. */
export function flatten(value, prefix = '', out = new Map()) {
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isRecord(child)) flatten(child, path, out);
    else out.set(path, child);
  }
  return out;
}

/** A key without its CLDR plural suffix, so `_few` and `_many` match the `_other` stem en-GB holds. */
export const pluralStem = (key) => key.replace(PLURAL_SUFFIX, '');

/** The dotted paths of `variant` leaves whose value equals the same leaf of `base`. */
export function repeatedKeys(variant, base, prefix = '') {
  const repeated = [];
  for (const [key, value] of Object.entries(variant)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const inherited = base?.[key];
    if (isRecord(value)) repeated.push(...repeatedKeys(value, inherited, path));
    else if (value === inherited) repeated.push(path);
  }
  return repeated;
}

function pluralRank(key) {
  const match = key.match(PLURAL_SUFFIX);
  return match ? PLURAL_ORDER.indexOf(match[1]) : -1;
}

/** `value` with the keys `reference` has, in the order it has them, and nothing else. A plural
 * form en-GB lacks (`_few`, `_many`) stays, beside its stem. */
export function orderLikeReference(value, reference) {
  const stems = new Map();
  for (const key of Object.keys(reference)) {
    const stem = isRecord(reference[key]) ? key : pluralStem(key);
    if (!stems.has(stem)) stems.set(stem, stems.size);
  }
  const keys = Object.keys(value)
    .filter((key) => stems.has(isRecord(value[key]) ? key : pluralStem(key)))
    .sort((a, b) => {
      const stemA = isRecord(value[a]) ? a : pluralStem(a);
      const stemB = isRecord(value[b]) ? b : pluralStem(b);
      return stems.get(stemA) - stems.get(stemB) || pluralRank(a) - pluralRank(b);
    });
  const out = {};
  for (const key of keys) {
    const child = value[key];
    const base = reference[key] ?? reference[`${pluralStem(key)}_other`];
    out[key] = isRecord(child) && isRecord(base) ? orderLikeReference(child, base) : child;
  }
  return out;
}

/** `variant` without the leaves that equal `base`, and without the objects that leaves empties. */
export function dropRepeats(variant, base) {
  const out = {};
  for (const [key, value] of Object.entries(variant)) {
    const inherited = base?.[key];
    if (isRecord(value)) {
      const kept = dropRepeats(value, inherited);
      if (Object.keys(kept).length > 0) out[key] = kept;
    } else if (value !== inherited) {
      out[key] = value;
    }
  }
  return out;
}
