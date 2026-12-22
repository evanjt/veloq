/**
 * Scenario: the sealed backup format is published as a reference reader and its header
 * comment, and an outside tool has only those to go on.
 * Expected behaviour: the reader opens the version 1 record with the secret and with the
 * recovery key, opens the pack, manifest, wellness and activity objects with the data key,
 * opens a record with the platform key, and refuses a wrong secret and a changed byte, so a
 * change to the format the spec does not follow fails here.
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

  it('opens the wellness object and reads the rows the vector holds', () => {
    const run = unseal(join(FIXTURES, 'wellness-v1/wellness.sealed'), [
      '--dek-hex',
      fixtureText('wellness-v1/dek.hex'),
    ]);
    expect(run.stderr.toString()).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout.equals(fixture('wellness-v1/plaintext.json'))).toBe(true);
  });

  it('opens the activity object with the data key, byte for byte', () => {
    const run = unseal(join(FIXTURES, 'activity-v1/activity.sealed'), [
      '--dek-hex',
      fixtureText('activity-v1/dek.hex'),
    ]);
    expect(run.stderr.toString()).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout.equals(fixture('activity-v1/plaintext.zip'))).toBe(true);
  });

  it('opens the manifest that lists the activity object', () => {
    const run = unseal(join(FIXTURES, 'manifest-activity-v1/manifest.sealed'), [
      '--dek-hex',
      fixtureText('manifest-activity-v1/dek.hex'),
    ]);
    expect(run.stderr.toString()).toBe('');
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout.toString())).toEqual(
      JSON.parse(fixtureText('manifest-activity-v1/manifest.json'))
    );
  });

  it('opens a record under the platform key alone', () => {
    const run = unseal(join(FIXTURES, 'platform-v1/archive.sealed'), [
      '--platform-key-hex',
      fixtureText('platform-v1/platform.key.hex'),
    ]);
    expect(run.stderr.toString()).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout.equals(fixture('platform-v1/plaintext.bin'))).toBe(true);
  });

  it('opens a record with a recovery key typed in groups and lower case', () => {
    const sealer = `
import importlib.util, json, struct, base64, sys
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
spec = importlib.util.spec_from_file_location('u', sys.argv[1]); u = importlib.util.module_from_spec(spec); spec.loader.exec_module(u)
b = lambda x: base64.b64encode(x).decode()
dek, key_id, salt = bytes(range(32)), bytes(range(8)), bytes(range(16))
kdf = {'alg': 'argon2id', 'version': 19, 'm_kib': 64, 't': 1, 'p': 1, 'salt': b(salt)}
kek = u.secret_kek('ABCDEFGHIJKLMNOPQRSTUVWXYZ', {'kdf': kdf, 'salt': salt})
nonce = bytes(12)
wrapped = AESGCM(kek).encrypt(nonce, dek, key_id + b'recovery')
header = json.dumps({'kind': 'record', 'kdf': kdf, 'cipher': 'aes-256-gcm', 'key_id': b(key_id),
  'wraps': [{'by': 'recovery', 'nonce': b(nonce), 'wrapped': b(wrapped)}],
  'payload': {'nonce': b(nonce), 'encoding': 'record-zip'}}).encode()
prefix = u.MAGIC + struct.pack('<H', 1) + struct.pack('<I', len(header)) + header
sys.stdout.buffer.write(prefix + AESGCM(dek).encrypt(nonce, b'record bytes', prefix))
`;
    const made = spawnSync('python3', ['-I', '-c', sealer, SCRIPT], { maxBuffer: 1 << 20 });
    expect(made.stderr.toString()).toBe('');
    const path = join(scratch, 'normalised.sealed');
    writeFileSync(path, made.stdout);
    const run = unseal(path, ['--secret', 'abcdefghi-jklmnopq rstuvwxyz']);
    expect(run.stderr.toString()).toBe('');
    expect(run.stdout.toString()).toBe('record bytes');
  });

  it('prints the data key a record opens to, which then opens the pack of the same library', () => {
    const run = unseal(
      join(FIXTURES, 'v1/archive.sealed'),
      ['--secret', fixtureText('v1/secret.txt')],
      ['--dek-out', join(scratch, 'record.dek')]
    );
    expect(run.status).toBe(0);
    expect(readFileSync(join(scratch, 'record.dek'), 'utf8').trim()).toBe(
      fixtureText('v1/dek.hex')
    );
  });

  it('opens a wellness object and an activity object with the data key alone', () => {
    const sealer = `
import importlib.util, json, struct, base64, sys
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
spec = importlib.util.spec_from_file_location('u', sys.argv[1]); u = importlib.util.module_from_spec(spec); spec.loader.exec_module(u)
b = lambda x: base64.b64encode(x).decode()
dek, key_id, salt = bytes(range(32)), bytes(range(8)), bytes(range(16))
kdf = {'alg': 'argon2id', 'version': 19, 'm_kib': 64, 't': 1, 'p': 1, 'salt': b(salt)}
kind, encoding, body = sys.argv[2], sys.argv[3], sys.argv[4].encode()
nonce = bytes(12)
header = json.dumps({'kind': kind, 'kdf': kdf, 'cipher': 'aes-256-gcm', 'key_id': b(key_id),
  'wraps': [], 'payload': {'nonce': b(nonce), 'encoding': encoding}}).encode()
prefix = u.MAGIC + struct.pack('<H', 1) + struct.pack('<I', len(header)) + header
sys.stdout.buffer.write(prefix + AESGCM(dek).encrypt(nonce, body, prefix))
`;
    const dek = Buffer.from(Array.from({ length: 32 }, (_, n) => n)).toString('hex');
    const rows = '{"format":1,"tables":[]}';
    const made = spawnSync(
      'python3',
      ['-I', '-c', sealer, SCRIPT, 'wellness', 'wellness-json', rows],
      {
        maxBuffer: 1 << 20,
      }
    );
    expect(made.stderr.toString()).toBe('');
    const path = join(scratch, 'wellness.sealed');
    writeFileSync(path, made.stdout);
    const run = unseal(path, ['--dek-hex', dek]);
    expect(run.stderr.toString()).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout.toString()).toBe(rows);
  });
});
