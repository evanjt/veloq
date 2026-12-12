import { TESTS, parseSource, ts } from './shared.mjs';

// A wait has one look per platform: react-native's ActivityIndicator, which is
// the system indicator on iOS and the Material circle on Android. Paper's is a
// drawn Material arc, so on iOS it is a second spinner beside the system one.
// Share and delete have one glyph per platform, drawn by `ChromeIcon`: the
// system symbol on iOS, one Material glyph per role on Android. A Material
// glyph for either role anywhere else is the other platform's glyph on iOS,
// or a second glyph for the role on Android.
export default {
  catches:
    "a share or delete action drawn with the other platform's glyph, or with a second glyph for the same role",
  pathspec: ['src'],
  check(sources) {
    const glyphs = new Set([
      'share-variant',
      'share-variant-outline',
      'export-variant',
      'delete',
      'delete-outline',
      'delete-forever',
      'trash-can-outline',
    ]);
    const out = [];
    for (const [file, text] of sources) {
      if (!/\.tsx?$/.test(file) || TESTS.test(file)) continue;
      if (file === 'src/shared/ui/ChromeIcon.tsx') continue;
      const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = parseSource(file, text, ts.ScriptTarget.Latest, true, kind);
      const lines = text.split('\n');
      const report = (node) => {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
        out.push(`${file}:${line + 1}  ${lines[line].trim()}`);
      };
      const literals = (node) => {
        if (ts.isStringLiteralLike(node) && glyphs.has(node.text)) report(node);
        ts.forEachChild(node, literals);
      };
      const visit = (node) => {
        if (
          ts.isJsxAttribute(node) &&
          node.name.getText(sf) === 'name' &&
          node.initializer &&
          ['MaterialCommunityIcons', 'Icon'].includes(node.parent.parent.tagName.getText(sf))
        ) {
          literals(node.initializer);
        } else if (ts.isPropertyAssignment(node) && node.name.getText(sf) === 'icon') {
          literals(node.initializer);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    return out;
  },
  fix: 'draw share and delete with ChromeIcon, and give a menu entry chromeMenuIcon(role)',
};
