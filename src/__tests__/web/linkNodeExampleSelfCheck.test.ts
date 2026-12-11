/**
 * Scenario: the Node example client re-derives the link's pairing proof, room,
 * fingerprint and reply frames from the vectors the engine wrote, and a
 * vectors file whose proof was changed is the drift it must refuse.
 *
 * Expected behaviour: `--self-check` exits 0 against the committed vectors and
 * non-zero, naming the derivation, against a copy with one proof changed.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ROOT = path.join(__dirname, '..', '..', '..');
const EXAMPLE = path.join(ROOT, 'modules/veloqrs/rust/veloqrs/examples/link');
const CLIENT = path.join(EXAMPLE, 'node/client.mjs');
const VECTORS = path.join(EXAMPLE, 'vectors.json');

function selfCheck(vectors: string) {
  return spawnSync(process.execPath, [CLIENT, '--self-check', vectors], { encoding: 'utf8' });
}

describe('node example self-check', () => {
  test('passes against the committed vectors', () => {
    const run = selfCheck(VECTORS);

    expect(run.stdout).not.toMatch(/FAIL/);
    expect(run.status).toBe(0);
  });

  test('fails, naming the proof, when the vectors file holds a changed proof', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-self-check-'));
    const tampered = path.join(dir, 'vectors.json');
    const vectors = JSON.parse(fs.readFileSync(VECTORS, 'utf8'));
    const proof: string = vectors.outputs.browserProof;
    vectors.outputs.browserProof = `${proof.slice(0, -1)}${proof.endsWith('0') ? '1' : '0'}`;
    fs.writeFileSync(tampered, JSON.stringify(vectors, null, 2));

    const run = selfCheck(tampered);
    fs.rmSync(dir, { recursive: true, force: true });

    expect(run.status).not.toBe(0);
    expect(run.stdout).toMatch(/FAIL\s+browserProof/);
  });

  test('fails when the vectors file cannot be read', () => {
    const run = selfCheck(path.join(os.tmpdir(), 'no-such-link-vectors.json'));

    expect(run.status).not.toBe(0);
  });
});
