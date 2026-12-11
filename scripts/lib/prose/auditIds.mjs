// An audit id in a comment points at a document that lives on one machine and
// has no remote, so a reader anywhere else cannot resolve it, and the entry it
// names moves to the closed file the moment the work lands. State the
// constraint instead. `git log` and `git blame` are the history.
//
// Every tracked file is read whose comments have a syntax the reader knows, and
// the generated ones are left out (see ../commentSyntax.mjs).

import { commentSyntaxOf, commentsOf } from '../commentSyntax.mjs';

// Three forms: a backticked id, an id opening a comment before a colon, and
// an id opening a parenthesis before prose or a closing bracket.
//
// A bare id mid-sentence is left alone on purpose. A phone's model name reads
// as a key and a number (an S7, say), and the insights engine documents its
// own rules as G1 to G4, R5 to R8 and D9 to D12, which collide with two audit
// keys by coincidence. Matching those would push someone to rename a real
// vocabulary to satisfy a lint, which is worse than the gap. The parenthesised
// form leaves out the D, R and S keys for the same reason: a rule pair and a
// phone model are written that way too.
const KEY = '(?:SB|B|F|X|U|D|C|R|S|Q|I)\\d+';
const PAREN_KEY = '(?:SB|B|F|X|U|C|Q|I)\\d+';
const AUDIT_ID = new RegExp('`' + KEY + '`');
const PAREN_ID = new RegExp('\\(' + PAREN_KEY + '(?=\\)|[, ])');

// An id opening a comment, before a colon. The text is already past the marker.
const LABELLED = new RegExp('^\\s*' + KEY + '\\s*:');

// Standard identifiers that happen to read as a key and a number. Backticking is
// what a standard's own name gets in a comment, so the backtick rule on its own
// cannot tell one from an id copied out of the register. S256 is RFC 7636's
// code challenge method and there is no item by that name; rewording it to "the
// hashed challenge method" to satisfy this guard lost the term a reader would
// search for, which is the outcome the paragraph above calls worse than the gap.
//
// Exact matches only, so the key they sit on stays closed: S25 and S2560 are
// still reported.
const STANDARD_IDS = ['S256'];
const STANDARD = new RegExp('`(?:' + STANDARD_IDS.join('|') + ')`', 'g');

export const rule = {
  name: 'lint:audit-ids',
  label: 'Audit-id guard',
  catches: 'a task tracker id in a comment, which rots',
  ok: 'Audit-id guard: no comment names one.',
  check(ctx) {
    const failures = [];
    for (const [file, bytes] of ctx.tree()) {
      const syntax = commentSyntaxOf(file);
      if (!syntax) continue;
      const text = ctx.text(file, bytes);
      const lines = text.split('\n');
      for (const { line, text: comment } of commentsOf(text, syntax)) {
        // Scrubbed, not skipped: a line may carry a standard identifier and a real
        // id, and only the second is the thing this guard is for.
        const scrubbed = comment.replace(STANDARD, '``');
        if (!AUDIT_ID.test(scrubbed) && !LABELLED.test(scrubbed) && !PAREN_ID.test(scrubbed)) {
          continue;
        }
        failures.push(`${file}:${line}  ${lines[line - 1].trim()}`);
      }
    }
    return {
      failures,
      headline: [
        `A comment must not name an audit id. ${failures.length} do.`,
        'Say what the constraint is, not which item found it.',
      ],
    };
  },
};
