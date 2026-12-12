import { TESTS, parseSource, ts } from './shared.mjs';

// A phrase is translated whole, with its parts as placeholders each locale can
// reorder. Two translations set side by side keep English word order in every
// language, and a saved activity read 'Matin Vélo' that way. Two joined by
// punctuation, a label and its value or two sentences, stay legal.
export default {
  catches:
    'two translations set side by side, which keeps English word order in every language and reorders a saved activity name',
  pathspec: ['src'],
  check(sources) {
    const out = [];
    const isT = (node) => {
      if (!ts.isCallExpression(node)) return false;
      const callee = node.expression;
      if (ts.isIdentifier(callee)) return callee.text === 't';
      return ts.isPropertyAccessExpression(callee) && callee.name.text === 't';
    };
    for (const [file, text] of sources) {
      if (!/\.tsx?$/.test(file) || TESTS.test(file)) continue;
      const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = parseSource(file, text, ts.ScriptTarget.Latest, true, kind);
      const visit = (node) => {
        if (ts.isTemplateExpression(node)) {
          const spans = node.templateSpans;
          for (let i = 0; i + 1 < spans.length; i++) {
            const between = spans[i].literal.text;
            if (isT(spans[i].expression) && isT(spans[i + 1].expression) && !between.trim()) {
              const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
              out.push(`${file}:${line + 1}  ${text.split('\n')[line].trim()}`);
              break;
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    return out;
  },
  fix: 'translate the whole phrase as one key with placeholders, so each locale orders its own words',
};
