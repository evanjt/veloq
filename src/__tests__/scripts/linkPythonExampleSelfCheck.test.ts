/**
 * Scenario: the Python example client derives the link's room, proofs, fingerprint
 * and reply frames itself, and `--self-check` compares them with the vectors file
 * the engine writes.
 *
 * Expected behaviour: against the committed vectors the check exits 0. A vectors
 * file whose room differs from the one the client derives makes it exit non-zero
 * and name the room.
 */

import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');
const EXAMPLE = path.join(ROOT, 'modules/veloqrs/rust/veloqrs/examples/link/python/client.py');
const VECTORS = path.join(ROOT, 'modules/veloqrs/rust/veloqrs/examples/link/vectors.json');

function selfCheck(vectors: string) {
  return spawnSync('python3', [EXAMPLE, '--self-check', '--vectors', vectors], {
    encoding: 'utf8',
  });
}

describe('the Python example client against the link vectors', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'veloq-link-vectors-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('derives every committed vector the way the engine does', () => {
    const run = selfCheck(VECTORS);

    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
  });

  it('exits non-zero, naming the room, when the vectors carry another room', () => {
    const vectors = JSON.parse(readFileSync(VECTORS, 'utf8'));
    vectors.outputs.room = 'AAAAAAAAAAAAAAAAAAAAAA';
    const changed = path.join(dir, 'vectors.json');
    writeFileSync(changed, JSON.stringify(vectors));

    const run = selfCheck(changed);

    expect(run.status).not.toBe(0);
    expect(run.stdout + run.stderr).toContain('room');
  });
});
