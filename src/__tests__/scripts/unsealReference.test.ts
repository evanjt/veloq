/**
 * Scenario: the sealed backup format is published as a reference reader and its header
 * comment, and an outside tool has only those to go on.
 * Expected behaviour: the reader opens the version 1 record with the secret and with the
 * recovery key, opens the pack and manifest with the data key, and refuses a wrong secret
 * and a changed byte, so a change to the format the spec does not follow fails here.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = join(__dirname, '../../..');
const SCRIPT = join(REPO, 'scripts/unseal-reference.py');
const FIXTURES = join(REPO, 'modules/veloqrs/rust/veloqrs/tests/fixtures/sealed');

function fixture(path: string): Buffer {
  return readFileSync(join(FIXTURES, path));
}

function fixtureText(path: string): string {
  return fixture(path)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

function unseal(file: string, args: string[], extra: string[] = []) {
  return spawnSync('python3', ['-I', SCRIPT, file, ...args, ...extra], {
    maxBuffer: 64 * 1024 * 1024,
  });
}

describe('reference unsealer', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'unseal-'));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it.each([
    ['secret', 'v1/secret.txt'],
    ['recovery key', 'v1/recovery.txt'],
  ])('opens the version 1 record with the %s', (_role, secretFile) => {
    const run = unseal(join(FIXTURES, 'v1/archive.sealed'), ['--secret', fixtureText(secretFile)]);
    expect(run.stderr.toString()).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout.equals(fixture('v1/plaintext.bin'))).toBe(true);
  });

  it('refuses a wrong secret and prints no plaintext', () => {
    const run = unseal(join(FIXTURES, 'v1/archive.sealed'), ['--secret', 'not-the-secret']);
    expect(run.status).toBe(1);
    expect(run.stdout.length).toBe(0);
  });

  it('refuses a changed payload byte', () => {
    const bytes = Buffer.from(fixture('v1/archive.sealed'));
    bytes[bytes.length - 1] ^= 1;
    const path = join(scratch, 'damaged.sealed');
    writeFileSync(path, bytes);
    const run = unseal(path, ['--secret', fixtureText('v1/secret.txt')]);
    expect(run.status).toBe(1);
    expect(run.stdout.length).toBe(0);
  });

  it('opens the pack and lists every entry the golden vector holds', () => {
    const dek = fixtureText('pack-v1/dek.hex');
    const target = join(scratch, 'pack');
    const run = unseal(
      join(FIXTURES, 'pack-v1/pack.sealed'),
      ['--dek-hex', dek],
      ['--out', join(scratch, 'pack.zip'), '--extract', target]
    );
    expect(run.stderr.toString()).toBe('');
    expect(run.status).toBe(0);

    const index = JSON.parse(readFileSync(join(target, 'pack.json'), 'utf8'));
    expect(index.format).toBe(1);
    expect(index.month).toBe(fixtureText('pack-v1/month.txt'));
    const expected = JSON.parse(fixtureText('pack-v1/rides.json'));
    expect(index.rides).toEqual(expected);
    for (const ride of expected) {
      for (const kind of ride.kinds) {
        const hex = fixtureText(`pack-v1/entries/${ride.key}/${kind}.hex`);
        expect(readFileSync(join(target, ride.key, kind)).toString('hex')).toBe(hex);
      }
    }
  });

  it('opens the manifest and reads the listing the vector holds', () => {
    const run = unseal(join(FIXTURES, 'pack-v1/manifest.sealed'), [
      '--dek-hex',
      fixtureText('pack-v1/dek.hex'),
    ]);
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout.toString())).toEqual({
      format: 1,
      packs: JSON.parse(fixtureText('pack-v1/manifest.json')),
    });
  });
});
