/**
 * Scenario: format version 1 is frozen, and its known-answer fixtures are the bytes every later
 * reader is checked against.
 * Expected behaviour: the files under the version 1 record and pack fixtures are exactly the
 * files pinned here, each with its digest, so a changed byte, an added file or a removed file
 * fails this suite before it lands. A fixture is regenerated only by a new format version, never
 * in place.
 */

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const REPO = join(__dirname, '../../..');
const FIXTURES = join(REPO, 'modules/veloqrs/rust/veloqrs/tests/fixtures/sealed');
const DIRECTORIES = ['v1', 'pack-v1'];

const PINNED: Record<string, string> = {
  'pack-v1/dek.hex': '906a53408d45573a5a10c75eaa135718e91eda7f847f1dba34f10544bde67aa3',
  'pack-v1/entries/ride-alpha/activity.fit.hex':
    'bc05d09f3d2394a9f7ae24c01868e7acfe54b564413ed3f2a1e01cc0314272c5',
  'pack-v1/entries/ride-alpha/original.fit.hex':
    'a8a93ad3572bbee5865e9860b12381ecbd218fb73c0f2f79ba3e82c6923b145b',
  'pack-v1/entries/ride-alpha/streams.bin.hex':
    '5ec612cfb7275948c77e50b42aec317ba735523923823b11192fe6eb3826bb58',
  'pack-v1/entries/ride-beta/original.fit.hex':
    '152e007d50a40f0197c0f144c32a0ad43546d914a35795d15eab3d6d44aaa5bf',
  'pack-v1/key_id.hex': 'ebc2598925f8fb2254ab7338b08b74d8ccf79919c8d33ee9b7f684c96627b3cf',
  'pack-v1/manifest.json': '9bcf6acb81f891d0cd157d559429e2c5a53d48b5d135d305bd1611b9659c8fd7',
  'pack-v1/manifest.sealed': '9274edff4deb0b95e767cd9da7306afdea020b06689c7b1eb9d66e90f000a07d',
  'pack-v1/month.txt': 'b9474b2f43c37fac0d20d07a8c3c4917354694be8a94f448d6d929aa18ef8a9b',
  'pack-v1/nonces.hex': '54a1198147202fca90e4b9cb12510862360d6bc44892f5d08d423fbbe1f8c447',
  'pack-v1/pack.sealed': '389e4722ce10d4ee41b7a4c303fa98276568923a3347eb7bd0a06e352ed3a3e6',
  'pack-v1/rides.json': 'd60c825ec4bc855d5b6e68ebdf8fda49186d3307c6afd479c5e261fc92bc0cc6',
  'pack-v1/salt.hex': 'a8897226d6f71533684f4da5b7e9c3588a339704c576c096805e57a35e1223b3',
  'v1/archive.sealed': 'abf4b2da632e3a0b3e6e09cf54a54b18220aca9b3f662e8b89393f09a9c9bd14',
  'v1/dek.hex': '7bf4d51cf87588f75ba5336fb2ae151759deebe8a7372ed5482a7546721ab3c2',
  'v1/key_id.hex': 'fea6480a2a77436ff92972724e73958eb2c02680d1dcd62e547fa524b5874047',
  'v1/nonces.hex': '92250363df40b33f58af42e8e6f53328fc9c95130e1648523ae6f3bcf2cc3052',
  'v1/plaintext.bin': '42cae4075428270f3c307776bc7642b463565fc4b905010672710232ceb695ca',
  'v1/recovery.txt': 'c4060a29b7e2830c740b17b201315fd890bb3c943754fc311eae7ead44327294',
  'v1/salt.hex': '09501f074518bc13609c913ae0f26c01099c916286e0f83a3866929430efcd99',
  'v1/secret.txt': 'b933bfc5599fd1debbe5eb86faee3bd7a53aa2429b090c99aae6fbd19b260d0b',
};

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

function digest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

describe('sealed format version 1 fixtures', () => {
  it('holds exactly the pinned files', () => {
    const found = DIRECTORIES.flatMap((dir) => filesUnder(join(FIXTURES, dir)))
      .map((path) => relative(FIXTURES, path).split(sep).join('/'))
      .sort();
    expect(found).toEqual(Object.keys(PINNED).sort());
  });

  it.each(Object.entries(PINNED))('pins the digest of %s', (path, sha256) => {
    expect(digest(join(FIXTURES, path))).toBe(sha256);
  });
});
