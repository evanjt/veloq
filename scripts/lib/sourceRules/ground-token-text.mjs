import { TESTS, objectLiteral, propertyName, ts } from './shared.mjs';

/**
 * The regions of a file where `color:` means text: every
 * `StyleSheet.create({...})` body, and every line carrying a `style=` prop,
 * which is where an inline override lands. A bare `color:` field in a data
 * object is neither, and those describe fills and dots.
 */
function styleRegions(source) {
  const regions = [];
  let at = source.indexOf('StyleSheet.create(');
  while (at !== -1) {
    let depth = 0;
    let i = source.indexOf('(', at);
    const start = i;
    for (; i < source.length; i++) {
      if (source[i] === '(') depth++;
      if (source[i] === ')' && --depth === 0) break;
    }
    regions.push(source.slice(start, i));
    at = source.indexOf('StyleSheet.create(', i);
  }
  regions.push(...source.split('\n').filter((line) => line.includes('style=')));
  return regions;
}

/**
 * Every way a file reads a fill series member as a `color:` value: indexing
 * the series there, a local holding a member, or a function returning one.
 * Each entry is the pattern for the style value and the series it reaches.
 */
function fillSeriesReads(source) {
  const reads = [];
  const series = FILL_SERIES.join('|');
  for (const name of FILL_SERIES) {
    reads.push([new RegExp(`(?<![A-Za-z])color:\\s*${name}\\[`), name]);
  }
  const holders = [
    new RegExp(`(?:const|let)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(${series})\\[`, 'g'),
    new RegExp(
      `function\\s+([A-Za-z_$][\\w$]*)\\s*\\([^)]*\\)[^{]*\\{[^}]*?return\\s+(${series})\\[`,
      'g'
    ),
    new RegExp(
      `(?:const|let)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*\\([^)]*\\)[^=]*=>\\s*(${series})\\[`,
      'g'
    ),
  ];
  for (const holder of holders) {
    for (const [, local, name] of source.matchAll(holder)) {
      reads.push([new RegExp(`(?<![A-Za-z])color:\\s*${local.replace(/\$/g, '\\$')}\\b`), name]);
    }
  }
  return reads;
}

/**
 * Ground-token sites that fail and are somebody else's to fix. Every entry is a
 * real failure, not an exemption: the list only ever gets shorter, and an entry
 * that has been fixed fails the rule rather than going quiet.
 */
const GROUND_TEXT_BASELINE = [];

/**
 * The colour series in `colors.ts` read by index. They are drawn as map lines,
 * ramps and thumbs, so a member is held to being told apart from its
 * neighbours and not to any text bar.
 */
const FILL_SERIES = ['sectionPalette', 'routePalette', 'sequentialRamp'];

// A ground or a mark is not a text token because it answers to a lower bar
// than text does. `color:` is the text property, so one there is a hue that
// is held to less than 4.5:1 and drawn as a word. Every arm of a conditional
// is read, since a selected row drawn in a fill is as wrong as an idle one.
// The brand hues resolve in neither theme and are classified in their own
// table, and the sport and category palettes are fills in every entry.
// It reads the token by name, so a site that reaches a hue through a local,
// a prop or a function is invisible to it: that decision belongs in a
// function a test can take, the way `sectionSizeTone.ts` holds one. The fill
// series are the exception, followed through a local or a function in the
// same file, because they are read by an index computed beside the style.
export default {
  catches: 'a ground token colouring text, a hue that answers to no contrast bar',
  pathspec: ['src'],
  check(sources) {
    const table = sources.get('src/theme/tokenFamilies.ts') ?? '';
    const families = objectLiteral(table, 'TOKEN_FAMILIES');
    const brandFamilies = objectLiteral(table, 'BRAND_FAMILIES');
    if (!families || !brandFamilies)
      return [
        'src/theme/tokenFamilies.ts  has no TOKEN_FAMILIES and BRAND_FAMILIES objects for this rule to read',
      ];
    const textKeys = (literal) =>
      literal.properties
        .filter(
          (p) =>
            ts.isPropertyAssignment(p) &&
            ts.isStringLiteralLike(p.initializer) &&
            p.initializer.text === 'text'
        )
        .map(propertyName)
        .filter(Boolean);
    const grounds = families.properties
      .filter(
        (p) =>
          ts.isPropertyAssignment(p) &&
          ts.isStringLiteralLike(p.initializer) &&
          p.initializer.text !== 'text'
      )
      .map(propertyName)
      .filter(Boolean);
    if (grounds.length === 0) return ['src/theme/tokenFamilies.ts  names no ground or mark token'];
    // A brand key the table does not name is refused with the rest, so a new
    // hue has to be classified before it can be drawn as a word.
    const brandText = textKeys(brandFamilies);

    const offenders = [];
    for (const [file, text] of sources) {
      if (!/\.tsx?$/.test(file) || TESTS.test(file)) continue;
      if (/(?<![A-Za-z])color:\s*metric\.color\s*\}/.test(text)) {
        offenders.push({ file, token: 'metric.color' });
      }
      const seriesReads = fillSeriesReads(text);
      for (const region of styleRegions(text)) {
        for (const [pattern, series] of seriesReads) {
          if (pattern.test(region)) offenders.push({ file, token: `${series}[]` });
        }
        for (const [, value] of region.matchAll(/(?<![A-Za-z])color:([^,}\n]*)/g)) {
          for (const [, holder, token] of value.matchAll(
            /(?<![A-Za-z.])(colors|darkColors|chartColors|brand)\.([A-Za-z0-9_]+)/g
          )) {
            const ground =
              (holder === 'brand' && !brandText.includes(token)) ||
              (holder === 'chartColors' &&
                grounds.includes(`chart${token[0].toUpperCase()}${token.slice(1)}`)) ||
              ((holder === 'colors' || holder === 'darkColors') && grounds.includes(token));
            if (ground) offenders.push({ file, token: `${holder}.${token}` });
          }
          if (/(?<![A-Za-z.])sportMarkColour\(/.test(value)) {
            offenders.push({ file, token: 'sportMarkColour()' });
          }
        }
      }
    }
    const out = offenders
      .filter((o) => !GROUND_TEXT_BASELINE.includes(o.file))
      .map((o) => `${o.file}  colours text with ${o.token}`);
    const seen = new Set(offenders.map((o) => o.file));
    for (const file of GROUND_TEXT_BASELINE.filter((f) => !seen.has(f))) {
      out.push(
        `${file}  is fixed: take it off GROUND_TEXT_BASELINE in scripts/lib/sourceRules/ground-token-text.mjs`
      );
    }
    return out;
  },
  fix: 'colour the text with a text-family token, the deep tone of the hue',
};
