/**
 * Scenario: the connect page and the docs are built by separate jobs and joined by a last job
 * that publishes. The docs share the connect page's origin, so a docs build that writes
 * anything at or under `connect`, or a connect build whose files changed on the way to the last
 * job, would put foreign bytes where the athlete's link keys live.
 *
 * Expected behaviour: the join refuses docs output holding an entry at or under `connect`, in
 * any letter case, and refuses connect files that differ by one byte, go missing or appear
 * beyond the manifest its own build wrote. A clean pair is joined with the connect files under
 * `connect/`.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileText } from '../__shared__/scriptFixture';

const SCRIPT = resolve(__dirname, '../../../scripts/join-site.mjs');

function run(...args: string[]): { status: number | null; stderr: string } {
  const done = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: done.status, stderr: done.stderr };
}

type Manifest = Record<string, string>;

/** The hashes the connect job's own step writes. */
function hashTree(dir: string): Manifest {
  const file = join(dir, '..', `${Math.random().toString(36).slice(2)}.json`);
  made.push(file);
  expect(run('manifest', dir, file).status).toBe(0);
  return JSON.parse(fileText(file));
}

function joinSite(args: {
  docsDir: string;
  connectDir: string;
  manifest: Manifest;
  out: string;
}): void {
  const file = join(args.out, '..', `${Math.random().toString(36).slice(2)}-in.json`);
  made.push(file);
  writeFileSync(file, JSON.stringify(args.manifest));
  const done = run('join', args.docsDir, args.connectDir, file, args.out);
  if (done.status !== 0) throw new Error(done.stderr);
}

let made: string[] = [];
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'site-publish-'));
  made.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
afterEach(() => {
  for (const root of made) rmSync(root, { recursive: true, force: true });
  made = [];
});

const docs = () => ({
  'index.html': 'home',
  'docs/index.html': 'docs',
  '.well-known/security.txt': 'Contact: mailto:security@example.com',
});
const connect = () => ({ 'index.html': 'page', 'assets/app-1.js': 'code' });

function join3(docsFiles: Record<string, string>, connectFiles: Record<string, string>) {
  const connectDir = tree(connectFiles);
  const manifest = hashTree(connectDir);
  const out = join(tree({}), 'site');
  return { docsDir: tree(docsFiles), connectDir, manifest, out };
}

describe('joinSite', () => {
  it('puts the connect files under connect/ beside the docs output', () => {
    const { docsDir, connectDir, manifest, out } = join3(docs(), connect());
    joinSite({ docsDir, connectDir, manifest, out });
    expect(fileText(join(out, 'index.html'))).toBe('home');
    expect(fileText(join(out, 'docs/index.html'))).toBe('docs');
    expect(fileText(join(out, 'connect/index.html'))).toBe('page');
    expect(fileText(join(out, 'connect/assets/app-1.js'))).toBe('code');
  });

  it.each(['connect/index.html', 'connect', 'Connect/x.js', 'CONNECT/index.html'])(
    'refuses docs output holding %s',
    (path) => {
      const { docsDir, connectDir, manifest, out } = join3(
        { ...docs(), [path]: 'foreign' },
        connect()
      );
      expect(() => joinSite({ docsDir, connectDir, manifest, out })).toThrow(/connect/i);
    }
  );

  it('does not treat a sibling name as connect', () => {
    const { docsDir, connectDir, manifest, out } = join3(
      { ...docs(), 'connect-x/index.html': 'other' },
      connect()
    );
    joinSite({ docsDir, connectDir, manifest, out });
    expect(fileText(join(out, 'connect-x/index.html'))).toBe('other');
  });

  it('refuses a connect file with one byte changed', () => {
    const { docsDir, connectDir, manifest, out } = join3(docs(), connect());
    writeFileSync(join(connectDir, 'assets/app-1.js'), 'codf');
    expect(() => joinSite({ docsDir, connectDir, manifest, out })).toThrow(/app-1\.js/);
  });

  it('refuses a connect file the manifest does not list', () => {
    const { docsDir, connectDir, manifest, out } = join3(docs(), connect());
    writeFileSync(join(connectDir, 'extra.js'), 'x');
    expect(() => joinSite({ docsDir, connectDir, manifest, out })).toThrow(/extra\.js/);
  });

  it('refuses a connect file the manifest lists that is gone', () => {
    const { docsDir, connectDir, manifest, out } = join3(docs(), connect());
    rmSync(join(connectDir, 'index.html'));
    expect(() => joinSite({ docsDir, connectDir, manifest, out })).toThrow(/index\.html/);
  });

  it('refuses an empty manifest', () => {
    const { docsDir, out } = join3(docs(), connect());
    const connectDir = tree({});
    expect(() => joinSite({ docsDir, connectDir, manifest: {}, out })).toThrow(/empty/);
  });

  it('refuses docs output with no /.well-known/security.txt', () => {
    const { docsDir, connectDir, manifest, out } = join3(
      { 'index.html': 'home', 'docs/index.html': 'docs' },
      connect()
    );
    expect(() => joinSite({ docsDir, connectDir, manifest, out })).toThrow(/security\.txt/);
  });

  it('writes nothing when a check fails', () => {
    const { docsDir, connectDir, manifest, out } = join3(
      { ...docs(), 'connect/index.html': 'foreign' },
      connect()
    );
    expect(() => joinSite({ docsDir, connectDir, manifest, out })).toThrow();
    expect(() => fileText(join(out, 'index.html'))).toThrow();
  });
});
