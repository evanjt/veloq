/**
 * Scenario: format version 1 is frozen, and its known-answer fixtures are the bytes every later
 * reader is checked against.
 * Expected behaviour: the files under the version 1 fixtures, for every kind the format names
 * and a record under the platform key, are exactly the files pinned here, each with its digest,
 * so a changed byte, an added file or a removed file fails this suite before it lands. A fixture
 * is regenerated only by a new format version, never in place.
 */

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const REPO = join(__dirname, '../../..');
const FIXTURES = join(REPO, 'modules/veloqrs/rust/veloqrs/tests/fixtures/sealed');
const DIRECTORIES = [
  'v1',
  'pack-v1',
  'wellness-v1',
  'activity-v1',
  'manifest-activity-v1',
  'platform-v1',
  'library-key-v1',
];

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
  'activity-v1/activity.sealed': '746b3f03a331418a12308f580fbcc5348ae087171aad971f414fd4d0653c3833',
  'activity-v1/dek.hex': 'dc400fd47fd5998c405c0ed4d8026216f145f5d6482ab4713efda854bbc68ccb',
  'activity-v1/key_id.hex': 'dc3036e1f4b84209841d4e391b6bfb525d24e4401210cc7d036794698d1314c3',
  'activity-v1/nonces.hex': 'c6fc501a28d61b2a71ed3a440743d00c9f0135095aa7133631fe3642f229c015',
  'activity-v1/plaintext.zip': '42cae4075428270f3c307776bc7642b463565fc4b905010672710232ceb695ca',
  'activity-v1/salt.hex': '69cc71f62e0e55952549173947ed255c9d0289f1d7e482506e44aa90045a2e77',
  'manifest-activity-v1/dek.hex':
    'dc400fd47fd5998c405c0ed4d8026216f145f5d6482ab4713efda854bbc68ccb',
  'manifest-activity-v1/key_id.hex':
    'dc3036e1f4b84209841d4e391b6bfb525d24e4401210cc7d036794698d1314c3',
  'manifest-activity-v1/manifest.json':
    '67a89933334b628b787f7e0080e2655d6351958b93285661b233f7011b5b8667',
  'manifest-activity-v1/manifest.sealed':
    '665a6ac837c6d25d66466d16318b5012534e292480ee9519846722e5ce3a0d47',
  'manifest-activity-v1/nonces.hex':
    'e74cbff8f7cf478ba968f9d35f4496ecee0b58c2c8ce7aa5953c1d950723cf14',
  'manifest-activity-v1/salt.hex':
    '69cc71f62e0e55952549173947ed255c9d0289f1d7e482506e44aa90045a2e77',
  'platform-v1/archive.sealed': '89a2d44e58c6e97cf2f926140503f3e4b1fbf7b77fbf0f3e1e68528959414fa7',
  'platform-v1/dek.hex': 'dc400fd47fd5998c405c0ed4d8026216f145f5d6482ab4713efda854bbc68ccb',
  'platform-v1/key_id.hex': 'dc3036e1f4b84209841d4e391b6bfb525d24e4401210cc7d036794698d1314c3',
  'platform-v1/nonces.hex': '9fe8dc9392bc98e3574ef8cc4dde91497d1c1f17e7a90166e9e9f41bdcb7747e',
  'platform-v1/plaintext.bin': '42cae4075428270f3c307776bc7642b463565fc4b905010672710232ceb695ca',
  'platform-v1/platform.key.hex':
    '69ab93f96c86c1114981efb274cb3010f43ad5668d5ebeb7d094899bbe9c0c3a',
  'platform-v1/salt.hex': '69cc71f62e0e55952549173947ed255c9d0289f1d7e482506e44aa90045a2e77',
  'wellness-v1/dek.hex': 'dc400fd47fd5998c405c0ed4d8026216f145f5d6482ab4713efda854bbc68ccb',
  'wellness-v1/key_id.hex': 'dc3036e1f4b84209841d4e391b6bfb525d24e4401210cc7d036794698d1314c3',
  'wellness-v1/nonces.hex': '651e2bcc53acbfca385f78d0b915bd235de770c12183781329bdcae03a4e6521',
  'wellness-v1/plaintext.json': 'dbfa0ea1df91b28239bf9f67751eb8869beb8915d2f8935be39b6ad0ae3d659c',
  'wellness-v1/salt.hex': '69cc71f62e0e55952549173947ed255c9d0289f1d7e482506e44aa90045a2e77',
  'wellness-v1/wellness.sealed': '595a7ea5d9ed3a4c3b67da34443777e8ba0bbba1c94352567ab43157c1e744f5',
  'library-key-v1/dek.hex': '31c0e4a8de3d32a8964f4dd6c3faae248a3994f3c4e226fdd8ee56904c96c6f7',
  'library-key-v1/key_id.hex': 'bfcbafb0f270a3765e05a1efa749a1a0ba54ed0fe4ec1c6c8e7b083b77b02874',
  'library-key-v1/library-key.sealed':
    '9b1e63de468c42a660d142e9a6ce05df454cd6ce043c92174eab119605546571',
  'library-key-v1/library_id.txt':
    '86fb8de8bbebec3c4b28a349e91d58971543d6d20f286f7d472d45de918906f3',
  'library-key-v1/nonces.hex': 'bb409ef24c6fcba096267d18e798cb05c95108295a6fe0a2fbab9a12bad1d9b7',
  'library-key-v1/plaintext.bin':
    'a57f93131df68585aeca3885c775a362245394b28f07f3e294f6c7fc82791595',
  'library-key-v1/recovery.txt': 'cfefee8d97c1d2c58f24c71d155aab93247e46010589c57adc6513165b98bdbd',
  'library-key-v1/salt.hex': 'aff8fe515d311b47a7f6d73056006ffcef0780d2de913b4c69a04500d84b8c4c',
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
