/**
 * Scenario: an athlete deletes the library and a dependency has started leaving a shared file
 * at the cache root, or a folder holding a name.
 *
 * Expected behaviour: a path or settings key the allowlist does not name is reported, a file
 * carrying a planted marker is reported unless its path is exempt by name, an allowlist entry
 * without a reason is refused, and a clean listing reports nothing.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { removeTrees, runScript } from '../__shared__/scriptFixture';

const REPO = path.resolve(__dirname, '../../..');
const COMMAND = path.join(REPO, 'scripts/check-wipe-leftovers.mjs');

type Rules = {
  paths: { path: string; reason: string }[];
  keys: { key: string; reason: string }[];
  markerExempt?: string[];
};

const RULES: Rules = {
  paths: [
    { path: 'files/routes.db*', reason: 'the emptied library database' },
    { path: 'files/recordings/**', reason: 'recordings stay by decision' },
  ],
  keys: [{ key: 'schema_version', reason: 'a format stamp' }],
  markerExempt: ['files/recordings/**'],
};
const MARKERS = 'Zebra Quartz Lane\n47.2915';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  removeTrees();
});

/** A pulled copy of the phone's storage, judged by the command. */
function judge(files: Record<string, string | Buffer>, keys: string[], rules: Rules = RULES) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-leftovers-'));
  roots.push(root);
  const mirror = path.join(root, 'mirror');
  fs.mkdirSync(mirror);
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(mirror, rel)), { recursive: true });
    fs.writeFileSync(path.join(mirror, rel), body);
  }
  fs.writeFileSync(path.join(root, 'keys.txt'), keys.join('\n'));
  fs.writeFileSync(path.join(root, 'allow.json'), JSON.stringify(rules));
  const result = runScript(
    COMMAND,
    [
      '--mirror',
      mirror,
      '--keys',
      path.join(root, 'keys.txt'),
      '--allowlist',
      path.join(root, 'allow.json'),
    ],
    { env: { ...process.env, VELOQ_WIPE_MARKERS: MARKERS } }
  );
  const left = result.stderr
    .split('\n')
    .filter((line) => line.startsWith('left after Delete library'));
  return { ...result, left };
}

describe('leftovers after Delete library', () => {
  it('passes the device secret the next open mints, and no other secure store item', () => {
    const real: Rules = JSON.parse(
      fs.readFileSync(path.join(REPO, 'scripts/wipe-leftover-allowlist.json'), 'utf8')
    );
    const secret = 'SecureStore:key_v1-veloq_device_secret';
    expect(judge({}, [secret], real).left).toEqual([]);
    expect(judge({}, ['SecureStore:key_v1-garmin_personal_key'], real).left).toEqual([
      'left after Delete library (key): SecureStore:key_v1-garmin_personal_key',
    ]);
  });

  it('reports a heatmap tile of the athlete left in the cache, and passes the two root files', () => {
    const real: Rules = JSON.parse(
      fs.readFileSync(path.join(REPO, 'scripts/wipe-leftover-allowlist.json'), 'utf8')
    );
    expect(judge({ 'cache/heatmap-tiles/14/8580/5737.png': 'png' }, [], real).left).toEqual([
      'left after Delete library (path): cache/heatmap-tiles/14/8580/5737.png',
    ]);
    expect(
      judge({ 'cache/heatmap-tiles/version.txt': '3', 'cache/heatmap-tiles/.dirty': '' }, [], real)
        .left
    ).toEqual([]);
  });

  it('reports a key-value store key the app does not write back', () => {
    const real: Rules = JSON.parse(
      fs.readFileSync(path.join(REPO, 'scripts/wipe-leftover-allowlist.json'), 'utf8')
    );
    expect(judge({}, ['RKStorage:veloq-theme-preference'], real).left).toEqual([]);
    expect(judge({}, ['RKStorage:veloq-unowned-recording-owner'], real).left).toEqual([
      'left after Delete library (key): RKStorage:veloq-unowned-recording-owner',
    ]);
  });

  it('passes a clean pull, with a marker only in an exempt recording', () => {
    const result = judge(
      {
        'files/routes.db': 'empty',
        'files/routes.db-wal': '',
        'files/recordings/a.fit': 'Zebra Quartz Lane',
      },
      ['schema_version']
    );
    expect(result.left).toEqual([]);
    expect(result.status).toBe(0);
  });

  it('fails a file the allowlist does not name', () => {
    const result = judge({ 'files/routes.db': 'x', 'cache/shared-ride.fit': 'x' }, []);
    expect(result.status).toBe(1);
    expect(result.left).toEqual(['left after Delete library (path): cache/shared-ride.fit']);
  });

  it('fails a settings key the allowlist does not name', () => {
    const result = judge({}, ['schema_version', 'athlete_name']);
    expect(result.status).toBe(1);
    expect(result.left).toEqual(['left after Delete library (key): athlete_name']);
  });

  it('fails a marker in a file the allowlist passes', () => {
    const result = judge({ 'files/routes.db': 'lat=47.2915' }, []);
    expect(result.status).toBe(1);
    expect(result.left).toEqual(['left after Delete library (marker): files/routes.db']);
  });

  it('finds a marker among binary bytes', () => {
    const bytes = Buffer.concat([
      Buffer.from([0, 255]),
      Buffer.from('Zebra Quartz Lane'),
      Buffer.from([1]),
    ]);
    expect(judge({ 'files/routes.db': bytes }, []).left).toEqual([
      'left after Delete library (marker): files/routes.db',
    ]);
  });

  it('does not let a single star reach into a sub folder', () => {
    expect(judge({ 'files/routes.db/deeper/x': 'x' }, []).left).toEqual([
      'left after Delete library (path): files/routes.db/deeper/x',
    ]);
  });

  it('refuses an allowlist entry with no reason', () => {
    const result = judge({}, [], { ...RULES, paths: [{ path: 'files/x', reason: ' ' }] });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/reason/);
  });

  it('refuses a run with no marker, which would find nothing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-leftovers-'));
    roots.push(root);
    fs.mkdirSync(path.join(root, 'mirror'));
    fs.writeFileSync(path.join(root, 'keys.txt'), '');
    const result = runScript(
      COMMAND,
      ['--mirror', path.join(root, 'mirror'), '--keys', path.join(root, 'keys.txt')],
      {
        env: { ...process.env, VELOQ_WIPE_MARKERS: '' },
      }
    );
    expect(result.status).toBe(2);
  });
});
