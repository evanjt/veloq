/**
 * Scenario: the docs and the connect page share the origin veloq.fit, and the connect page keeps
 * the athlete's link keys in IndexedDB. A page on the docs that runs a hostile script could read
 * them. A response header sets a sandbox policy on every page but the connect page.
 *
 * Expected behaviour: with the policy of scripts/lib/sandboxFence.mjs on a page, a script on it
 * is refused the key database and the storage stand-in keeps its storage calls from throwing,
 * while the connect page, sent without it, reads and writes its own keys. Without the header the
 * same page reads the key.
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describeWithChromium, findChromium } from '@/__tests__/__shared__/headlessMapPage';

const STAND_IN = readFileSync(resolve(__dirname, '../../../site/storage-standin.js'), 'utf8');
const POLICY =
  'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-downloads allow-top-navigation-by-user-activation';

const OPEN = `
function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('veloq-connect', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function report(text) { new Image().src = '/result?' + encodeURIComponent(text); }
`;

const CONNECT = `<!doctype html><body><script>${OPEN}
open().then((db) => {
  const tx = db.transaction('keys', 'readwrite');
  tx.objectStore('keys').put('made-up-key', 'certificate');
  tx.oncomplete = () => report('wrote');
}).catch((e) => report('refused ' + e.name));
</script>`;

const HOSTILE = `<!doctype html><body><script>${STAND_IN}</script><script>${OPEN}
let stored = 'storage ok';
try { localStorage.setItem('theme', 'dark'); stored = localStorage.getItem('theme'); } catch (e) { stored = 'storage threw'; }
open().then((db) => new Promise((resolve) => {
  const get = db.transaction('keys').objectStore('keys').get('certificate');
  get.onsuccess = () => resolve(get.result);
})).then((key) => report('read ' + key + ' ' + stored)).catch((e) => report('refused ' + e.name + ' ' + stored));
</script>`;

describeWithChromium('the sandbox fence', () => {
  let server: Server;
  let origin = '';
  let fenceOn = true;
  let profile = '';
  let resolveResult: (text: string) => void = () => undefined;

  beforeAll(async () => {
    profile = mkdtempSync(join(tmpdir(), 'site-fence-'));
    server = createServer((request, response) => {
      if (request.url?.startsWith('/result?')) {
        resolveResult(decodeURIComponent(request.url.slice('/result?'.length)));
        response.writeHead(204).end();
        return;
      }
      const connect = request.url?.startsWith('/connect/');
      const headers: Record<string, string> = { 'content-type': 'text/html' };
      if (!connect && fenceOn) headers['content-security-policy'] = POLICY;
      response.writeHead(200, headers);
      response.end(connect ? CONNECT : HOSTILE);
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(profile, { recursive: true, force: true });
  });

  /** What the page at `path` reports back to the server, with the browser closed after. */
  async function visit(path: string): Promise<string> {
    const reported = new Promise<string>((resolve) => (resolveResult = resolve));
    const browser = spawn(
      findChromium()!,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--password-store=basic',
        `--user-data-dir=${profile}`,
        origin + path,
      ],
      { stdio: 'ignore' }
    );
    const closed = new Promise<string>((resolve) =>
      browser.on('close', () => resolve('browser closed without a result'))
    );
    try {
      return await Promise.race([reported, closed]);
    } finally {
      browser.kill();
      await new Promise((done) => setTimeout(done, 500));
    }
  }

  it('lets the connect page keep its keys, refuses a docs page and leaves its storage calls working', async () => {
    fenceOn = true;
    expect(await visit('/connect/')).toBe('wrote');
    expect(await visit('/docs/')).toBe('refused SecurityError dark');
  });

  it('shows the key to the same docs page when the header is missing', async () => {
    fenceOn = false;
    expect(await visit('/docs/')).toBe('read made-up-key dark');
  });
});
