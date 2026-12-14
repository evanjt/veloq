/**
 * Scenario: a screen calls `t('kiln.fired')` for a key no locale bundle holds, so the athlete
 * reads the key path where a label belongs.
 *
 * Expected behaviour: the guard names every key a source file passes to `t` that the reference
 * bundle lacks, with its file and line, and accepts a key whose plural forms the bundle holds.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const SCRIPT = resolve(__dirname, '../../../scripts/lint-translation-keys.mjs');

function check(
  reference: object,
  sources: Record<string, string>
): { status: number | null; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'translation-keys-'));
  try {
    const files: Record<string, string> = {
      'src/i18n/locales/en-GB.json': JSON.stringify(reference),
      ...sources,
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    const result = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('the translation keys guard', () => {
  it('refuses a key the reference bundle lacks, naming file and line', () => {
    const result = check(
      { kiln: { fired: 'Fired' } },
      { 'src/Kiln.tsx': "const a = t('kiln.fired');\nconst b = t('kiln.glazed');\n" }
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain('kiln.glazed');
    expect(result.output).toContain('src/Kiln.tsx:2');
    expect(result.output).not.toContain('kiln.fired');
  });

  it('reads a call that wraps its key onto the next line, naming the key line', () => {
    const result = check(
      { kiln: { fired: 'Fired' } },
      { 'src/Kiln.tsx': "const a = t(\n  'kiln.glazed',\n  'Glazed'\n);\n" }
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain('kiln.glazed');
    expect(result.output).toContain('src/Kiln.tsx:2');
  });

  it('accepts a key held through its plural forms', () => {
    const result = check(
      { kiln: { pots_one: '{{count}} pot', pots_other: '{{count}} pots' } },
      { 'src/Kiln.tsx': "t('kiln.pots', { count: 2 });\n" }
    );
    expect(result.status).toBe(0);
  });

  it('accepts a key held through its ordinal forms', () => {
    const result = check(
      { kiln: { place_ordinal_one: '{{count}}st', place_ordinal_other: '{{count}}th' } },
      { 'src/Kiln.tsx': "t('kiln.place', { count: 2, ordinal: true });\n" }
    );
    expect(result.status).toBe(0);
  });

  it('reads the connect page sources and a destructured call', () => {
    const result = check(
      { connectPage: { title: 'Title' } },
      {
        'web/connect/Page.tsx': "const x = '{ t }'; ({ t })('connectPage.missing');\n",
        'src/__tests__/Ignored.test.ts': "t('kiln.ignored');\n",
      }
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain('connectPage.missing');
    expect(result.output).not.toContain('kiln.ignored');
  });

  it('passes when every key is held', () => {
    expect(check({ kiln: { fired: 'Fired' } }, { 'src/a.ts': "t('kiln.fired')" }).status).toBe(0);
  });
});
