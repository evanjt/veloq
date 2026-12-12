/**
 * Scenario: the latest gallery run is served as a page on one named network interface, and a
 * request can reach nothing but the files of that run.
 *
 * Expected behaviour: the address comes from the named interface's IPv4 entry, and the server
 * refuses to start when there is none, including for a wildcard name; a path is answered only for
 * a file inside the folder, after symlinks; every answer is marked no-store.
 */
import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';

const REPO = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(REPO, 'scripts/gallery-serve.mjs');

/** The module is ESM, which Jest does not load, so each call runs in its own process. */
function call<T>(fn: string, ...args: unknown[]): T {
  const program = `import * as lib from ${JSON.stringify(SCRIPT)};
    process.stdout.write(JSON.stringify(lib[${JSON.stringify(fn)}](...${JSON.stringify(args)})));`;
  return JSON.parse(
    execFileSync('node', ['--input-type=module', '-e', program], { encoding: 'utf8' })
  ) as T;
}

interface Entry {
  address: string;
  family: 'IPv4' | 'IPv6';
  internal: boolean;
}

const interfaces: Record<string, Entry[]> = {
  eth0: [{ address: '192.0.2.10', family: 'IPv4', internal: false }],
  wg0: [
    { address: 'fd00::2', family: 'IPv6', internal: false },
    { address: '198.51.100.7', family: 'IPv4', internal: false },
  ],
  wg1: [{ address: 'fd00:1::2', family: 'IPv6', internal: false }],
};

describe('bindAddress', () => {
  it('returns the IPv4 address of the named interface and no other', () => {
    expect(call('bindAddress', interfaces, 'wg0')).toEqual({ address: '198.51.100.7' });
    expect(call('bindAddress', interfaces, 'eth0')).toEqual({ address: '192.0.2.10' });
  });

  it('refuses an interface that is absent', () => {
    expect(call('bindAddress', interfaces, 'wg9')).toHaveProperty('refusal');
    expect(call('bindAddress', interfaces, 'constructor')).toHaveProperty('refusal');
  });

  it('refuses an interface that has only an IPv6 address', () => {
    expect(call('bindAddress', interfaces, 'wg1')).toHaveProperty('refusal');
  });

  it('refuses the wildcard names, whatever the interfaces hold', () => {
    expect(call('bindAddress', interfaces, '0.0.0.0')).toHaveProperty('refusal');
    expect(call('bindAddress', interfaces, '*')).toHaveProperty('refusal');
  });
});

describe('servedPath and respond', () => {
  let base: string;
  let root: string;
  let outside: string;

  beforeAll(() => {
    base = mkdtempSync(path.join(tmpdir(), 'gallery-serve-'));
    root = path.join(base, 'latest');
    outside = path.join(base, 'outside');
    mkdirSync(root);
    mkdirSync(path.join(root, 'sub'));
    mkdirSync(outside);
    writeFileSync(path.join(root, 'index.html'), '<!doctype html>');
    writeFileSync(path.join(root, 'tile-a.png'), 'png-bytes');
    writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    symlinkSync(path.join(root, 'tile-a.png'), path.join(root, 'inside.png'));
    symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'escape.png'));
  });

  afterAll(() => {
    rmSync(base, { recursive: true, force: true });
  });

  const real = (...parts: string[]) => path.join(realpathSync(root), ...parts);

  it('maps the root to the index and a tile name to its file', () => {
    expect(call('servedPath', root, '/')).toBe(real('index.html'));
    expect(call('servedPath', root, '/tile-a.png')).toBe(real('tile-a.png'));
  });

  it('serves a symlink whose target stays inside the folder', () => {
    expect(call('servedPath', root, '/inside.png')).toBe(real('tile-a.png'));
  });

  it('refuses a path that leaves the folder, plain or encoded', () => {
    expect(call('servedPath', root, '/../outside/secret.txt')).toBeNull();
    expect(call('servedPath', root, '/%2e%2e/outside/secret.txt')).toBeNull();
    expect(call('servedPath', root, '/%2e%2e%2foutside%2fsecret.txt')).toBeNull();
    expect(call('servedPath', root, '/..%5coutside')).toBeNull();
  });

  it('refuses a symlink whose real path is outside the folder', () => {
    expect(call('servedPath', root, '/escape.png')).toBeNull();
  });

  it('refuses a missing file, a directory and malformed percent-encoding', () => {
    expect(call('servedPath', root, '/missing.png')).toBeNull();
    expect(call('servedPath', root, '/sub/')).toBeNull();
    expect(call('servedPath', root, '/%E0%A4%A')).toBeNull();
  });

  it('answers every request with no-store, and only GET and HEAD', () => {
    const ok = call<{ status: number; headers: Record<string, string> }>(
      'respond',
      root,
      'GET',
      '/tile-a.png'
    );
    expect(ok.status).toBe(200);
    expect(ok.headers['Cache-Control']).toBe('no-store');
    expect(ok.headers['Content-Type']).toBe('image/png');

    const missing = call<{ status: number; headers: Record<string, string> }>(
      'respond',
      root,
      'GET',
      '/nope.png'
    );
    expect(missing.status).toBe(404);
    expect(missing.headers['Cache-Control']).toBe('no-store');

    const post = call<{ status: number; headers: Record<string, string> }>(
      'respond',
      root,
      'POST',
      '/tile-a.png'
    );
    expect(post.status).toBe(405);
    expect(post.headers.Allow).toBe('GET, HEAD');
    expect(post.headers['Cache-Control']).toBe('no-store');
  });
});
