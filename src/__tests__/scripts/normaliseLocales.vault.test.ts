/**
 * Scenario: a bundle has keys out of en-GB's order, a key en-GB lacks, and a regional value equal
 * to its base. Polish carries `_few` and `_many` forms that en-GB does not have.
 *
 * Expected behaviour: the normaliser orders each bundle like en-GB, drops the orphan and the
 * repeat, keeps the extra plural forms beside their stem, and a second run changes nothing.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve(__dirname, '../../../scripts/normalise-locales.mjs');

const ENGLISH = {
  kiln: { title: 'Kiln', loaded_one: '{{count}} pot', loaded_other: '{{count}} pots' },
  glaze: { name: 'Glaze', colour: 'Colour' },
};

function run(root: string, extra: string[] = []) {
  const result = spawnSync(process.execPath, [SCRIPT, '--root', root, ...extra], {
    encoding: 'utf8',
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe('locale normaliser', () => {
  let root: string;
  let dir: string;
  const write = (locale: string, value: object) =>
    writeFileSync(join(dir, `${locale}.json`), `${JSON.stringify(value, null, 2)}\n`);
  const read = (locale: string) => readFileSync(join(dir, `${locale}.json`), 'utf8');

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'normalise-locales-'));
    dir = join(root, 'src/i18n/locales');
    mkdirSync(dir, { recursive: true });
    write('en-GB', ENGLISH);
    write('pl', {
      glaze: { colour: 'Kolor', name: 'Szkliwo' },
      kiln: {
        loaded_other: '{{count}} garnka',
        loaded_many: '{{count}} garnków',
        loaded_one: '{{count}} garnek',
        loaded_few: '{{count}} garnki',
        title: 'Piec',
        retired: 'Stary',
      },
    });
    write('en-US', {
      glaze: { name: 'Glaze', colour: 'Color' },
      kiln: { title: 'Kiln' },
    });
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('orders like en-GB, drops orphans and repeats, keeps extra plural forms, and is a fixed point', () => {
    expect(run(root).status).toBe(0);
    const polish = JSON.parse(read('pl'));
    expect(Object.keys(polish)).toEqual(['kiln', 'glaze']);
    expect(Object.keys(polish.kiln)).toEqual([
      'title',
      'loaded_one',
      'loaded_few',
      'loaded_many',
      'loaded_other',
    ]);
    expect(JSON.parse(read('en-US'))).toEqual({ glaze: { colour: 'Color' } });

    const once = [read('pl'), read('en-US'), read('en-GB')];
    expect(run(root).output).toContain('in shape');
    expect([read('pl'), read('en-US'), read('en-GB')]).toEqual(once);
  });

  it('reports without writing under --check', () => {
    const before = read('pl');
    const result = run(root, ['--check']);
    expect(result.status).toBe(1);
    expect(result.output).toContain('pl');
    expect(read('pl')).toBe(before);
  });
});
