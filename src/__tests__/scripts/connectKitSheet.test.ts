/**
 * Scenario: the component kit's stylesheets hold rules for every class each of its components can
 * carry, and the page's scripts name only the classes of the components they draw. The page's
 * stylesheet keeps a kit rule only when an element the scripts can draw could match it.
 *
 * Expected behaviour: a rule whose every selector needs a class no script names is dropped; a
 * selector list keeps the selectors that can match; a class inside a pseudo-class's argument does
 * not decide; conditional blocks are narrowed and dropped when emptied; anything that is not a
 * style rule passes through untouched.
 */

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const MODULE = resolve(__dirname, '../../../scripts/lib/kitSheet.mjs');

/** The module is an ES module, which Jest does not load, so it runs in a node process. */
function inNode<T>(body: string, input: unknown): T {
  const program = `import * as m from ${JSON.stringify(MODULE)};
const input = JSON.parse(process.argv[1]);
process.stdout.write(JSON.stringify(${body}));`;
  const out = execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    program,
    JSON.stringify(input),
  ]);
  return JSON.parse(out.toString());
}

const narrow = (css: string, used: string[]): string =>
  inNode<string>('m.narrowKitSheet(input.css, new Set(input.used))', { css, used });

describe('the kit stylesheet narrowed to the classes the scripts name', () => {
  it('collects every kit class a script names, once each', () => {
    const scripts = 'var a={root:"m_1a2b3c4d",inner:"m_99ff00"};var b="m_1a2b3c4d";var m_x=1;';
    expect(inNode<string[]>('[...m.kitClasses(input)].sort()', scripts)).toEqual([
      'm_1a2b3c4d',
      'm_99ff00',
    ]);
  });

  it('drops a rule whose only selector needs a class no script names', () => {
    expect(narrow('.m_aaa111{color:red}.m_bbb222{color:blue}', ['m_aaa111'])).toBe(
      '.m_aaa111{color:red}'
    );
  });

  it('keeps the selectors of a list that can match and drops the rest', () => {
    expect(narrow('.m_aaa111:hover,.m_bbb222 .m_aaa111,.m_aaa111>p{gap:0}', ['m_aaa111'])).toBe(
      '.m_aaa111:hover,.m_aaa111>p{gap:0}'
    );
  });

  it('keeps a selector whose unnamed class sits inside a pseudo-class argument', () => {
    const css =
      '.m_aaa111:not(.m_bbb222){gap:0}:where([data-x]) .m_aaa111:where(.m_bbb222,.m_ccc333){gap:1px}';
    expect(narrow(css, ['m_aaa111'])).toBe(css);
  });

  it('keeps rules with no kit class at all, and every at-rule that holds no style rules', () => {
    const css =
      '@layer a,b;:root{--x:1}@font-face{font-family:F;src:url(f.woff2)}@keyframes k{0%{opacity:0}to{opacity:1}}body{margin:0}';
    expect(narrow(css, [])).toBe(css);
  });

  it('narrows inside layers and media queries, and drops a block left empty', () => {
    const css =
      '@layer mantine{.m_aaa111{gap:0}@media (hover:hover){.m_bbb222:hover{gap:1px}}@media (min-width:1px){.m_aaa111{gap:2px}}}';
    expect(narrow(css, ['m_aaa111'])).toBe(
      '@layer mantine{.m_aaa111{gap:0}@media (min-width:1px){.m_aaa111{gap:2px}}}'
    );
  });

  it('drops a layer whose every rule needs an unnamed class', () => {
    expect(narrow('@layer mantine{.m_bbb222{gap:0}}.m_aaa111{gap:0}', ['m_aaa111'])).toBe(
      '.m_aaa111{gap:0}'
    );
  });

  it('reads braces and commas inside strings and attribute values as text', () => {
    const css =
      '.m_aaa111[data-x="{,}"]::after{content:"}{"}.m_bbb222::after{content:"{"}.m_aaa111{gap:0}';
    expect(narrow(css, ['m_aaa111'])).toBe(
      '.m_aaa111[data-x="{,}"]::after{content:"}{"}.m_aaa111{gap:0}'
    );
  });

  it('refuses a sheet whose blocks do not close', () => {
    expect(() => narrow('.m_aaa111{gap:0', ['m_aaa111'])).toThrow();
  });
});
