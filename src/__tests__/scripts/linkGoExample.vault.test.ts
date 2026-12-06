/**
 * Scenario: the Go example client under modules/veloqrs/rust/veloqrs/examples/link/go
 * recomputes the derivations the engine wrote into vectors.json.
 *
 * Expected behaviour: against the committed vectors it exits 0. A vectors file
 * whose fingerprint is spelled another way exits non-zero, so a client that
 * drifts from the pins' spelling fails here rather than at a pairing.
 */

import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';

const GO_DIR = path.join(__dirname, '../../../modules/veloqrs/rust/veloqrs/examples/link/go');
const VECTORS = path.join(GO_DIR, '..', 'vectors.json');

const goOnPath = spawnSync('go', ['version']).status === 0;
const suite = goOnPath ? describe : describe.skip;
const title = goOnPath
  ? 'the Go example client'
  : 'the Go example client (skipped: no Go toolchain on PATH)';

const SELF_CHECK_WAIT_MS = 240_000;

suite(title, () => {
  let scratch: string;

  beforeAll(() => {
    scratch = mkdtempSync(path.join(os.tmpdir(), 'veloq-link-go-'));
  });

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  function selfCheck(vectors: string) {
    return spawnSync('go', ['run', '.', '--self-check', '--vectors', vectors], {
      cwd: GO_DIR,
      encoding: 'utf8',
    });
  }

  vaultIt(
    'agrees with the committed vectors',
    () => {
      expect(selfCheck(VECTORS).status).toBe(0);
    },
    SELF_CHECK_WAIT_MS
  );

  vaultIt(
    'refuses a vectors file whose fingerprint is spelled another way',
    () => {
      const vectors = JSON.parse(readFileSync(VECTORS, 'utf8')) as {
        outputs: { fingerprint: string };
      };
      const [hash, hex] = vectors.outputs.fingerprint.split(' ');
      vectors.outputs.fingerprint = `${hash} ${hex.toLowerCase()}`;
      const changed = path.join(scratch, 'vectors.json');
      writeFileSync(changed, JSON.stringify(vectors));

      expect(selfCheck(changed).status).toBe(1);
    },
    SELF_CHECK_WAIT_MS
  );
});
