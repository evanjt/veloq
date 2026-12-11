// A comment that cites a line number or a line count is wrong the next time
// anyone edits the file, and nothing tells the reader it has gone stale. Both
// files this was written for had drifted by 30 to 200 per cent before anyone
// noticed. Name the symbol instead, or say nothing.
//
// Every tracked file is read whose comments have a syntax the reader knows, and
// the generated ones are left out (see ../commentSyntax.mjs). Tests are read
// too. A test's header is a comment like any other, and the fixtures that quote
// a citation do so inside strings, which are not.

import { commentSyntaxOf, commentsOf } from '../commentSyntax.mjs';

// A line cited in words, a line count, or a path with a line after a colon. A
// decimal is a figure and not a line: coverage reports `lines 73.71`.
const CITATION =
  /\b(lines? \d+(?!\.?\d)(\s*[-–]\s*\d+)?|\d+ lines)\b|\.(rs|tsx?|m?js|sql|kt|swift|sh|ya?ml|toml):\d+/i;

export const rule = {
  name: 'lint:comment-line-refs',
  label: 'Comment line-reference guard',
  catches: 'a comment citing a line number, which drifts',
  ok: 'Comment line-reference guard: no comment cites a line.',
  check(ctx) {
    const failures = [];
    for (const [file, bytes] of ctx.tree()) {
      const syntax = commentSyntaxOf(file);
      if (!syntax) continue;
      const text = ctx.text(file, bytes);
      const lines = text.split('\n');
      for (const { line, text: comment } of commentsOf(text, syntax)) {
        if (!CITATION.test(comment)) continue;
        failures.push(`${file}:${line}  ${lines[line - 1].trim()}`);
      }
    }
    return {
      failures,
      headline: [
        `A comment must not cite a line number or a line count. ${failures.length} do.`,
        'Name the symbol, or drop the reference.',
      ],
    };
  },
};
