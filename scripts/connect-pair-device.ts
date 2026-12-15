#!/usr/bin/env tsx
// Pairs the built connect page, in a real Chromium, to a handset or emulator that runs the app.
// The page is built the way the deploy builds it and served from this machine; it talks to the
// deployed relay as the app does. The page draws its invitation only as a QR code, so the
// script reads the code back out of the canvas, decodes it and opens the app's linked-devices
// screen on it with an adb view intent. The athlete's accept on the phone is still a tap.
//
// Usage: npx tsx scripts/connect-pair-device.ts --serial emulator-5554 [--port 5180]
//
// The app reads the invitation once, when its linked-devices screen opens, so that screen is
// left (not open on another invitation) before the script runs. The app also needs the
// remote link switched on.
//
// It prints `invitation <text>` and then `control http://127.0.0.1:<port>`, and keeps the page
// open until it is interrupted. The control address answers, on localhost only:
//   /text            the visible text of the page
//   /eval?expr=...   a JavaScript expression run in the page, the result as JSON
//   /requests        what the page asked of other origins, one request a line
//   /shot            the page as a PNG
// so a pass can read the page's sync state while the phone is driven with adb.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';

import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

import { buildPage } from '../src/__tests__/__shared__/headlessConnectPage';
import { findChromium } from '../src/__tests__/__shared__/headlessMapPage';

interface Png {
  width: number;
  height: number;
  data: Buffer;
}
const { PNG } = require('pngjs') as {
  PNG: {
    new (size: { width: number; height: number }): Png;
    sync: { read(bytes: Buffer): Png; write(png: Png): Buffer };
  };
};

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The Chrome DevTools Protocol over the browser's WebSocket, one page target. */
class Cdp {
  private next = 1;
  /** Called for each protocol event the page raises. */
  events: ((method: string, params: unknown) => void) | undefined;
  private waiting = new Map<
    number,
    (reply: { result?: unknown; error?: { message: string } }) => void
  >();
  private constructor(private socket: WebSocket) {
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data)) as {
        id?: number;
        method?: string;
        params?: unknown;
        result?: unknown;
        error?: { message: string };
      };
      if (message.id !== undefined) this.waiting.get(message.id)?.(message);
      else if (message.method) this.events?.(message.method, message.params);
    };
  }
  static async open(url: string): Promise<Cdp> {
    const socket = new WebSocket(url);
    await new Promise((done, fail) => {
      socket.onopen = done;
      socket.onerror = () => fail(new Error('the browser did not accept a connection'));
    });
    return new Cdp(socket);
  }
  send<T = unknown>(method: string, params: object = {}): Promise<T> {
    const id = this.next++;
    return new Promise((done, fail) => {
      this.waiting.set(id, (reply) =>
        reply.error ? fail(new Error(reply.error.message)) : done(reply.result as T)
      );
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const reply = await this.send<{ result: { value?: T }; exceptionDetails?: { text: string } }>(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true }
    );
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.text);
    return reply.result.value as T;
  }
}

/** The text a QR code holds, read from the PNG the canvas gave. */
export async function decodeQr(png: Buffer): Promise<string | null> {
  const { data, width, height } = PNG.sync.read(png);
  // Read from disk rather than fetched, which is how the module looks for it by default.
  await prepareZXingModule({
    overrides: {
      wasmBinary: readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm')),
    },
    fireImmediately: true,
  });
  const found = await readBarcodes(
    { data: new Uint8ClampedArray(data), width, height, colorSpace: 'srgb' } as ImageData,
    { formats: ['QRCode'], tryHarder: true }
  );
  return found[0]?.text ?? null;
}

async function main(): Promise<void> {
  const chromium = findChromium();
  if (!chromium) throw new Error('No Chromium found. Install one or point CHROME_PATH at it.');
  const serial = option('serial');
  const requested = Number(option('port') ?? 5180);

  const built = buildPage();
  const profile = mkdtempSync(join(tmpdir(), 'connect-pair-profile-'));
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const file =
      url.pathname === '/' ? 'index.html' : normalize(url.pathname).replace(/^[/\\]+/, '');
    const path = resolve(built.dir, file);
    if (!path.startsWith(built.dir + sep)) {
      res.writeHead(400).end();
      return;
    }
    try {
      const body = readFileSync(path);
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(requested, '127.0.0.1', done));
  const pageUrl = `http://127.0.0.1:${requested}/`;

  const browser = spawn(
    chromium,
    [
      '--headless=new',
      '--no-sandbox',
      '--no-first-run',
      '--password-store=basic',
      '--disable-extensions',
      '--mute-audio',
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      'about:blank',
    ],
    {
      stdio: 'ignore',
      detached: true,
      env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent' },
    }
  );
  const stop = () => {
    // Its own process group, so the renderers and helpers it started stop with it.
    if (browser.pid !== undefined) process.kill(-browser.pid);
    server.close();
    built.remove();
    rmSync(profile, { recursive: true, force: true });
  };
  process.on('SIGINT', () => {
    stop();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    stop();
    process.exit(0);
  });

  let endpoint = '';
  for (let tries = 0; tries < 100 && !endpoint; tries++) {
    await pause(100);
    try {
      endpoint = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0] ?? '';
    } catch {
      // The browser has not written its port yet.
    }
  }
  if (!endpoint) throw new Error('the browser did not report a debugging port');
  const targets = (await (await fetch(`http://127.0.0.1:${endpoint}/json`)).json()) as {
    type: string;
    webSocketDebuggerUrl: string;
  }[];
  const target = targets.find((t) => t.type === 'page');
  if (!target) throw new Error('the browser opened no page');
  const page = await Cdp.open(target.webSocketDebuggerUrl);
  const requests: string[] = [];
  page.events = (method, params) => {
    const at = new Date().toISOString();
    if (method === 'Network.requestWillBeSent') {
      const { request } = params as { request: { method: string; url: string } };
      if (!request.url.startsWith(pageUrl)) requests.push(`${at} ${request.method} ${request.url}`);
    } else if (method === 'Network.webSocketCreated') {
      requests.push(`${at} WEBSOCKET ${(params as { url: string }).url}`);
    } else if (method === 'Network.webSocketClosed') {
      requests.push(`${at} WEBSOCKET closed`);
    }
  };
  await page.send('Network.enable');
  await page.send('Page.enable');
  await page.send('Page.navigate', { url: pageUrl });

  let invitation: string | null = null;
  for (let tries = 0; tries < 120 && invitation === null; tries++) {
    await pause(500);
    const drawn = await page
      .evaluate<string | null>(
        `(() => { const c = document.getElementById('code'); return c ? c.toDataURL('image/png') : null; })()`
      )
      .catch(() => null);
    if (drawn) {
      invitation = await decodeQr(Buffer.from(drawn.split(',')[1] ?? '', 'base64'));
    }
  }
  if (invitation === null) throw new Error('the page showed no invitation within a minute');
  console.log(`invitation ${invitation}`);

  if (serial) {
    const link = `veloq:///linked-devices?code=${encodeURIComponent(invitation)}`;
    // Only the intent takes the device lock; the page stays open long after it is released.
    execFileSync(
      resolve(__dirname, 'with-device-lock.sh'),
      [
        'adb',
        '-s',
        serial,
        'shell',
        'am',
        'start',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        `'${link}'`,
      ],
      { env: { ...process.env, ANDROID_SERIAL: serial } }
    );
    console.log(`opened ${serial} on the invitation`);
  }

  const control = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    try {
      if (url.pathname === '/text') {
        res.end(await page.evaluate<string>('document.body.innerText'));
      } else if (url.pathname === '/eval') {
        res.end(JSON.stringify(await page.evaluate(url.searchParams.get('expr') ?? 'null')));
      } else if (url.pathname === '/requests') {
        res.end(requests.join('\n'));
      } else if (url.pathname === '/shot') {
        const { data } = await page.send<{ data: string }>('Page.captureScreenshot', {
          format: 'png',
        });
        res.setHeader('content-type', 'image/png');
        res.end(Buffer.from(data, 'base64'));
      } else {
        res.writeHead(404).end();
      }
    } catch (error) {
      res.writeHead(500).end((error as Error).message);
    }
  });
  await new Promise<void>((done) => control.listen(requested + 1, '127.0.0.1', done));
  console.log(`control http://127.0.0.1:${requested + 1}`);
}

/** Runs this script again under the device lock, unless the caller already holds it. */
function takeDeviceLock(): void {
  if (process.env.VELOQ_DEVICE_LOCK_HELD) return;
  const lock = resolve(__dirname, 'with-device-lock.sh');
  const relock = spawnSync(lock, ['npx', 'tsx', __filename, ...process.argv.slice(2)], {
    stdio: 'inherit',
  });
  if (relock.error) {
    console.error(`connect-pair-device: could not run ${lock}: ${relock.error.message}`);
    process.exit(1);
  }
  process.exit(relock.status ?? 1);
}

if (require.main === module) {
  takeDeviceLock();
  main().catch((error: Error) => {
    console.error(error.message);
    process.exit(1);
  });
}
