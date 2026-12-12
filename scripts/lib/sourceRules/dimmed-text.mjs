import { TESTS, parseSource, propertyName, ts } from './shared.mjs';

/**
 * Dimmed text that is allowed to be, by file and style key, with the reason:
 * measured on the ground behind it at 4.5:1 or more, or a glyph that is pure
 * decoration, which 1.4.3 exempts. Every other dimmed text fails `dimmed-text`.
 * An entry whose style no longer dims fails too, so the list cannot keep a
 * measurement of something that has since changed.
 */
const DIMMED_TEXT_MEASURED = {
  'src/shared/ui/DetailHero.tsx': {
    statDivider: 'the dot between two stats, which carries no information of its own',
  },
};

// A text token clears 4.5:1 at full strength, and the token test measures it
// there. A style that draws it through an `opacity` below 1, or a colour
// built at an alpha with `colorWithOpacity`, lands as a lighter colour that
// test never sees: the tab bar's labels sat at 3.27:1 that way. The text of a
// disabled control is exempt, as 1.4.3 exempts it, and a style key naming
// `disabled` is read as one. Anything else measured and passing is listed in
// DIMMED_TEXT_MEASURED with its measurement.
export default {
  catches:
    'text dimmed below its token by a style opacity or a colour built at an alpha, which the token contrast test cannot see',
  pathspec: ['src'],
  check(sources) {
    const flagged = [];
    for (const [file, text] of sources) {
      if (!/\.tsx?$/.test(file) || TESTS.test(file)) continue;
      if (!/opacity|colorWithOpacity/i.test(text)) continue;
      const sf = parseSource(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = (node, inStyle) => {
        const styled =
          inStyle ||
          (ts.isCallExpression(node) && node.expression.getText(sf) === 'StyleSheet.create') ||
          (ts.isJsxAttribute(node) && /style$/i.test(node.name.getText(sf)));
        if (styled && ts.isObjectLiteralExpression(node)) {
          const props = node.properties.filter(ts.isPropertyAssignment);
          const prop = (key) => props.find((p) => propertyName(p) === key);
          const color = prop('color');
          const opacity = prop('opacity');
          const dimmed =
            color &&
            (/^colorWithOpacity\(/.test(color.initializer.getText(sf)) ||
              (opacity &&
                ts.isNumericLiteral(opacity.initializer) &&
                Number(opacity.initializer.text) < 1));
          if (dimmed) {
            const key =
              ts.isPropertyAssignment(node.parent) && propertyName(node.parent)
                ? propertyName(node.parent)
                : '(inline)';
            const line = sf.getLineAndCharacterOfPosition(color.getStart(sf)).line + 1;
            flagged.push({ file, key, line });
          }
        }
        ts.forEachChild(node, (child) => visit(child, styled));
      };
      visit(sf, false);
    }

    const out = flagged
      .filter(({ key }) => !/disabled/i.test(key))
      .filter(({ file, key }) => !DIMMED_TEXT_MEASURED[file]?.[key])
      .map(({ file, key, line }) => `${file}:${line}  ${key} dims a text colour`);
    for (const [file, keys] of Object.entries(DIMMED_TEXT_MEASURED)) {
      if (!sources.has(file)) continue;
      for (const key of Object.keys(keys)) {
        if (!flagged.some((f) => f.file === file && f.key === key)) {
          out.push(
            `${file}  ${key} no longer dims: take it off DIMMED_TEXT_MEASURED in scripts/lib/sourceRules/dimmed-text.mjs`
          );
        }
      }
    }
    return out;
  },
  fix: 'draw the text in a full-strength text token, textSecondary for the quieter line, or measure it on its ground and list it in DIMMED_TEXT_MEASURED',
};
