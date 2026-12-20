/**
 * Scenario: the connect page is opened once from a host, then the host goes
 * down and the page is opened again in the same browser.
 *
 * Expected behaviour: the second open is answered from what the first kept, and
 * the page draws its pairing or linked state. Without the first open, the same
 * second open finds nothing.
 *
 * Runs with `npm run test:map-pages`, which needs a Chromium.
 */

import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import type { Readable, Writable } from 'node:stream';

import {
  buildPage,
  connectBrowserEnvironment,
  describeWithChromium,
  findChromium,
} from '../__shared__/headlessConnectPage';
import { Protocol } from '../__shared__/headlessMapPage';

const TIMEOUT_MS = 90_000;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};

const chromium = findChromium();

describeWithChromium('the connect page with its host down', () => {
  let site: { dir: string; remove: () => void };
  let server: Server;
  let child: ChildProcess;
  let protocol: Protocol;
  let profile: string;
  let url: string;

  const listen = (port: number) =>
    new Promise<void>((done) => {
      server = createServer((request, response) => {
        const name =
          new URL(request.url ?? '/', 'http://x').pathname.replace(/^\/+/, '') || 'index.html';
        try {
          const bytes = readFileSync(join(site.dir, name));
          response.writeHead(200, { 'content-type': TYPES[extname(name)] ?? 'text/plain' });
          response.end(bytes);
        } catch {
          response.writeHead(404).end();
        }
      }).listen(port, '127.0.0.1', done);
    });

  const stopServer = () =>
    new Promise<void>((done) => {
      server.closeAllConnections();
      server.close(() => done());
    });

  beforeAll(async () => {
    site = buildPage();
    await listen(0);
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    profile = mkdtempSync(join(tmpdir(), 'connect-offline-profile-'));
    child = spawn(
      chromium as string,
      [
        '--headless',
        '--no-sandbox',
        '--no-first-run',
        '--password-store=basic',
        '--disable-extensions',
        '--disable-gpu',
        `--user-data-dir=${profile}`,
        '--remote-debugging-pipe',
        'about:blank',
      ],
      {
        stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
        detached: true,
        env: connectBrowserEnvironment(process.env),
      }
    );
    protocol = new Protocol(child.stdio[3] as Writable, child.stdio[4] as Readable);
    child.on('exit', () => protocol.failAll(new Error('Chromium exited')));
    await protocol.send('Browser.getVersion');
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (child?.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    }
    await stopServer().catch(() => undefined);
    site?.remove();
    if (profile) rmSync(profile, { recursive: true, force: true });
  });

  async function openPage(address: string) {
    const { targetId } = await protocol.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = (await protocol.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    })) as { sessionId: string };
    await protocol.send('Runtime.enable', {}, sessionId);
    await protocol.send('Page.enable', {}, sessionId);
    await protocol.send('Page.navigate', { url: address }, sessionId);
    const evaluate = async <T>(expression: string): Promise<T> => {
      const reply = (await protocol.send(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        sessionId
      )) as { result: { value: T }; exceptionDetails?: { text: string } };
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.text);
      return reply.result.value;
    };
    const until = async (expression: string) => {
      const started = Date.now();
      for (;;) {
        try {
          if (await evaluate<boolean>(`(async () => Boolean(await (${expression})))()`)) return;
        } catch {
          // The page is still loading.
        }
        if (Date.now() - started > 30_000) throw new Error(`never true: ${expression}`);
        await new Promise((again) => setTimeout(again, 100));
      }
    };
    return { evaluate, until, close: () => protocol.send('Target.closeTarget', { targetId }) };
  }

  const DRAWN = `document.getElementById('app')?.children.length > 0 && document.querySelector('canvas, button, input')`;

  it(
    'loads from the cache and reaches its pairing state',
    async () => {
      const first = await openPage(url);
      await first.until(DRAWN);
      // The worker opens its cache before it has fetched the files, and takes the page only once
      // every one is kept, so the host stays up until the page is controlled and the cache holds files.
      await first.until(
        `navigator.serviceWorker.ready.then(async (registration) => registration.active?.state === 'activated' && navigator.serviceWorker.controller !== null && (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).length))).some((count) => count > 0))`
      );
      await first.close();

      await stopServer();

      const second = await openPage(url);
      await second.until(`location.href === ${JSON.stringify(url)}`);
      await second.until(DRAWN);
      await second.close();
    },
    TIMEOUT_MS
  );
});
