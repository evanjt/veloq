// The cycling noun, per language, where it is unambiguous: a library holds runs, swims and
// walks as well as rides, so a bundle that calls any activity a ride is wrong for most of it.
// French, Spanish, Danish and Italian use general words and are read by hand, not matched.
// de-CH keeps its own voice and is not matched. A key under activityTypes names a sport, as
// "Gravel Ride" does in English, and stands. The Japanese slide exercises and the Chinese
// turbo trainer (骑行台) are other words and are not matched.

export const RIDE_NOUNS = {
  'de-DE': /\bFahrt(en)?\b/,
  nl: /\brit(ten)?\b/i,
  'zh-Hans': /骑行(?!台)/,
  ja: /(?<!ス)ライド/,
  'pt-BR': /\bpedaladas?\b/i,
  pt: /\bpedaladas?\b/i,
  pl: /\bprzejazd(u|y|ów|em|owi|ach)?\b/i,
};

/** The dotted paths of a locale's string values that use the language's cycling noun. */
export function rideNounPaths(locale, entries) {
  const noun = RIDE_NOUNS[locale];
  if (!noun) return [];
  const paths = [];
  for (const [path, value] of entries) {
    // A sport name is correct in any language, so the tables that name sports and exercises stand.
    if (path.startsWith('activityTypes.') || path.startsWith('exerciseLabels.')) continue;
    if (typeof value === 'string' && noun.test(value)) paths.push(path);
  }
  return paths;
}
