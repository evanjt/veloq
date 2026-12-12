// A control with no text on the connect page is the kit's `IconButton`, which requires a label
// and draws an svg icon. A page `Button` whose only content is one typed character (a cross, a
// minus, an arrow) or a bare svg is refused.
const KIT = 'web/connect/ui/';
// The whole content of a Button: a single character that is neither a letter, a digit nor a
// brace, or an svg element alone.
const BUTTON =
  /<Button\b(?:=>|[^>])*>\s*(?:[^\p{L}\p{N}\s<>{}]|<svg\b[\s\S]*?(?:<\/svg>|\/>))\s*<\/Button>/gu;

export default {
  catches:
    'an icon-only control shipped with no visible name, or a typed glyph standing in for an icon',
  pathspec: ['web/connect'],
  check(sources) {
    const failures = [];
    for (const [file, text] of sources) {
      if (!file.endsWith('.tsx') || file.startsWith(KIT)) continue;
      for (const match of text.matchAll(BUTTON)) {
        const line = text.slice(0, match.index).split('\n').length;
        failures.push(
          `${file}:${line}: a Button holding only a glyph or an svg. Use IconButton from ${KIT}, which names it and draws an icon.`
        );
      }
    }
    return failures;
  },
  fix: 'use IconButton from web/connect/ui/, which requires a label and draws an icon',
};
