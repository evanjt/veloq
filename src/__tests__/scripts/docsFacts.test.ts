/**
 * Scenario: a docs page cites the file, or the file and symbol, that proves each of its claims, and
 * the check reads the symbol from the file's code.
 *
 * Expected behaviour: a symbol said only in a comment or a string is refused, as a symbol the file
 * does not have is; a symbol the code uses is accepted, whether or not a comment also names it; a
 * Rust lifetime does not hide the code on its line; and a key of a data file, which is a string,
 * is still found.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { checkDocs, rustTiers } from '../../../scripts/lib/docsFacts';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** A tree holding one page that cites `proof`, and the files given, each path from the root. */
function tree(proof: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'docs-facts-'));
  roots.push(root);
  const page = [
    '---',
    'title: Cited',
    'description: A page that cites a file.',
    'claims:',
    '  - says: The widget is drawn.',
    `    proof: ${proof}`,
    '---',
    '',
    'The widget is drawn.',
    '',
  ].join('\n');
  const all = { 'site/src/content/docs/cited/index.md': page, ...files };
  for (const [path, text] of Object.entries(all)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

/**
 * The claim problems the check finds for the page. Its facts are left out, so the facts file's own
 * problems are not in the list.
 */
async function claimProblems(proof: string, files: Record<string, string>): Promise<string[]> {
  const problems = await checkDocs(tree(proof, files), []);
  return problems.filter((problem) => problem.includes(' cites '));
}

describe('the claim check finds a cited symbol in the code', () => {
  it.each([
    ['a line comment', '// The widget is drawn here.\nexport const tile = 1;\n'],
    ['a block comment', '/* The widget is drawn here. */\nexport const tile = 1;\n'],
    ['a string', "export const label = 'widget';\nexport const tile = 1;\n"],
    ['a double-quoted string', 'export const label = "widget";\nexport const tile = 1;\n'],
    ['a template literal', 'export const label = `widget`;\nexport const tile = 1;\n'],
  ])('refuses a symbol the file names only in %s', async (_, text) => {
    const problems = await claimProblems('src/widget.ts#widget', { 'src/widget.ts': text });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/cites src\/widget\.ts#widget, and src\/widget\.ts has no widget/);
  });

  it('refuses a Rust symbol said only in a doc comment or a string', async () => {
    const problems = await claimProblems('src/metrics.rs#efficiency', {
      'src/metrics.rs': [
        '//! Its efficiency comes from elsewhere.',
        'pub const LABEL: &str = "efficiency";',
        'pub fn tile() -> u8 { 1 }',
        '',
      ].join('\n'),
    });
    expect(problems).toHaveLength(1);
  });

  it('refuses a symbol the file does not have, or only has as part of a longer name', async () => {
    const problems = await claimProblems('src/widget.ts#widget', {
      'src/widget.ts': 'export const widgetTile = 1;\n',
    });
    expect(problems).toHaveLength(1);
  });

  it('accepts a symbol the code uses, when a comment also names it', async () => {
    const problems = await claimProblems('src/widget.ts#widget', {
      'src/widget.ts': '// widget\nexport function widget() {}\n',
    });
    expect(problems).toEqual([]);
  });

  it('accepts a Rust function on a line that has a lifetime in it', async () => {
    const problems = await claimProblems('src/widget.rs#widget', {
      'src/widget.rs': "pub fn widget<'a>(x: &'a str) -> &'a str { x }\n",
    });
    expect(problems).toEqual([]);
  });

  it('accepts a key of a JSON data file, which is a string there', async () => {
    const problems = await claimProblems('src/strings.json#privacyHint', {
      'src/strings.json': '{\n  "privacyHint": "A hint."\n}\n',
    });
    expect(problems).toEqual([]);
  });

  it('accepts a file cited with no symbol, when the file is there', async () => {
    const problems = await claimProblems('src/widget.ts', {
      'src/widget.ts': '// nothing here\n',
    });
    expect(problems).toEqual([]);
  });
});

/**
 * Scenario: the visit rule is read from a Rust function whose body has a comment that names
 * `base` before the bonus match, as the detector's own comment does.
 *
 * Expected behaviour: the reader takes the tiers and the fallback from the `let base` match, so the
 * longest tier's visits are 2 and not the bonus block's 1.
 */
describe('the length tiers read from the detector', () => {
  it('reads the base tier, not a bonus block that a comment before it leads to', () => {
    const text = [
      'pub fn required_visits_for_length(distance_meters: f64, total_activities: usize) -> u32 {',
      '    // Softened from the old bonus: the base thresholds (2-6) already encode noise.',
      '    let bonus: u32 = match total_activities {',
      '        0..=200 => 0,',
      '        _ => 1,',
      '    };',
      '',
      '    let base = match distance_meters {',
      '        d if d < 200.0 => 6,',
      '        d if d < 400.0 => 4,',
      '        d if d < 800.0 => 3,',
      '        _ => 2,',
      '    };',
      '',
      '    base + bonus',
      '}',
      '',
    ].join('\n');
    expect(rustTiers('required_visits_for_length').read(text, () => '')).toEqual({
      edge1: 200,
      edge2: 400,
      edge3: 800,
      visits1: 6,
      visits2: 4,
      visits3: 3,
      visits4: 2,
      libraryOver: 200,
      libraryExtra: 1,
    });
  });
});

describe('the docs check reads the pages the docs hold', () => {
  it('reads the German connect page, whose description holds a colon', async () => {
    const page = 'site/src/content/docs/de/connect/import-and-export-on-a-computer.md';
    const problems = await checkDocs(join(__dirname, '../../..'), []);
    expect(problems.filter((problem) => problem.startsWith(`${page}:`))).toEqual([]);
  });
});
