/**
 * Scenario: an athlete copies the Connect panel's default Python snippet into `veloq.py` and
 * runs it with the veloq-link package importable.
 *
 * Expected behaviour: the snippet, unedited, pairs by code, shows the code, reads a page of
 * the feed, closes the link and exits 0 with the page printed. The package's compiled link
 * is a loopback fake: no WebRTC and no relay. The link library's own tests hold the code's
 * room and proof, and the package's engine test holds a real pairing.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DEFAULT_SNIPPET } from '../../../web/connect/pythonSnippets';

const ROOT = join(__dirname, '../../..');
const PACKAGE_SRC = join(ROOT, 'python/veloq-link/src');
const FAKE_PHONE = join(__dirname, 'fixtures/fakePhoneRun.py');

const probe = spawnSync('python3', ['-I', '-c', 'import asyncio']);
const pythonIt = probe.status === 0 ? it : it.skip;

describe('the default Connect snippet against a fake phone', () => {
  let dir = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'veloq-snippet-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  pythonIt('pairs by code, reads and exits 0, run as written', () => {
    const scriptDir = join(dir, 'script');
    const script = join(scriptDir, 'veloq.py');
    const report = join(dir, 'report.json');
    mkdirSync(scriptDir);
    writeFileSync(script, DEFAULT_SNIPPET.code);

    const run = spawnSync('python3', ['-P', FAKE_PHONE, script, report], {
      cwd: scriptDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PYTHONPATH: PACKAGE_SRC,
        VELOQ_LINK_STATE: join(dir, 'state.json'),
      },
    });

    expect(run.stderr).toContain('ABCD-EFGH-JKLM');
    expect(run.status).toBe(0);
    const seen = JSON.parse(readFileSync(report, 'utf8'));
    expect(seen.by).toBe('code');
    expect(seen.closed).toBe(true);
    expect(seen.asked).toContain('feed.page');
    expect(run.stdout).toContain('demo-1');
  });
});
