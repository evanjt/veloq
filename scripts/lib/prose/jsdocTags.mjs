// style.md allows no JSDoc in TypeScript. Tags such as `@param` and `@returns`
// restate a signature the compiler already checks, and 145 of them collected in
// 28 files while no gate looked. A plain description comment is the codebase's
// normal docstring form and is not judged here, only the tag lines.
//
// The listing is the whole index, narrowed to TypeScript sources whose comments
// are readable, which leaves out the generated bindings: they carry the crate's
// own docstrings and are fixed in Rust.

import { commentSyntaxOf, commentsOf } from '../commentSyntax.mjs';

const TAG = /^\s*@(?:param|returns?|example|throws|fileoverview)\b/;

export const rule = {
  name: 'lint:jsdoc-tags',
  label: 'JSDoc tag guard',
  catches:
    'a JSDoc tag line (@param, @returns, @example, @throws, @fileoverview) in TypeScript, which style.md does not allow',
  ok: 'JSDoc tag guard: no tag lines in TypeScript.',
  check(ctx) {
    const failures = [];
    for (const [file, bytes] of ctx.tree()) {
      if (!/\.tsx?$/.test(file) || !commentSyntaxOf(file)) continue;
      const text = ctx.text(file, bytes);
      const lines = text.split('\n');
      for (const { line, text: comment } of commentsOf(text, 'slash')) {
        if (TAG.test(comment)) failures.push(`${file}:${line}  ${lines[line - 1].trim()}`);
      }
    }
    return {
      failures,
      headline: [
        `style.md allows no JSDoc in TypeScript. ${failures.length} tag lines.`,
        'Say it in a plain description, or leave it to the signature.',
      ],
    };
  },
};
