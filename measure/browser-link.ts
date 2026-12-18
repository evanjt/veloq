#!/usr/bin/env tsx
// Links one real browser to the app on an emulator, end to end, and says what the page showed.
//
// The page is the packaged build (`node scripts/package-connect-page.mjs --dir connect-page`)
// with one extra script that posts what the page shows back to this server, so a browser that
// cannot be driven is measured as well: whatever opens the address is the browser under test.
// Setup goes through the relay the app uses. The athlete's accept is a Maestro tap.
//
//   ANDROID_SERIAL=emulator-5554 scripts/device-lock-shell.sh \
//     npx tsx measure/browser-link.ts PORT NAME -- COMMAND...
//
// COMMAND opens the page, with `URL` replaced by its address. For a browser on another machine,
// forward the port there first (`ssh -R PORT:127.0.0.1:PORT`), so its address is loopback too.

import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';

import { decodeQr } from '../scripts/connect-pair-device';

const ROOT = resolve(__dirname, '..');
const PAGE = join(ROOT, 'connect-page');
const [port, name] = process.argv.slice(2);
const command = process.argv.slice(process.argv.indexOf('--') + 1);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};
const PAGES = ['activities', 'calendar', 'map', 'routes', 'sections', 'fitness', 'volume', 'curves',
  'zones', 'periods', 'explore', 'insights', 'strength', 'exercises', 'workouts', 'library',
  'settings', 'recordings'];

// Runs in the page. It reads only what is drawn, and goes where the answer says.
const REPORT = `
const errors = [];
addEventListener('error', (e) => errors.push(String(e.message)));
addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
const tell = async () => {
  const code = document.getElementById('code');
  const body = {
    agent: navigator.userAgent, secure: isSecureContext, hash: location.hash,
    rtc: typeof RTCPeerConnection, webgl: !!document.createElement('canvas').getContext('webgl2'), subtle: typeof (globalThis.crypto || {}).subtle,
    qr: code && code.toDataURL ? code.toDataURL('image/png') : null,
    text: document.body.innerText, errors,
    main: (document.querySelector('main') || document.body).innerText,
  };
  const next = await (await fetch('report', { method: 'POST', body: JSON.stringify(body) })).json();
  if (next.click) {
    const named = [...document.querySelectorAll('button, [role=menuitem], label, [role=radio], [role=checkbox]')]
      .filter((e) => e.innerText && e.innerText.trim().startsWith(next.click));
    errors.push(next.click + ': ' + named.length + ' to press');
    (named.at(-1) || document.createElement('i')).click();
  }
  if (next.file) {
    const held = new DataTransfer();
    held.items.add(new File([Uint8Array.from(atob(next.file), (c) => c.charCodeAt(0))], 'picked.fit'));
    const input = document.querySelector('input[type=file]');
    errors.push('file input ' + !!input);
    if (input) { input.files = held.files; input.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  if (next.hash) location.hash = next.hash;
  if (next.reload) location.reload();
  if (next.erase) {
    for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name);
    for (const one of await navigator.serviceWorker.getRegistrations()) await one.unregister();
    document.body.textContent = 'erased';
  }
  if (!next.erase) setTimeout(tell, 500);
};
setTimeout(tell, 500);
`;

interface Report {
  agent: string;
  secure: boolean;
  rtc: string;
  webgl: boolean;
  subtle: string;
  hash: string;
  qr: string | null;
  text: string;
  /** What the page itself draws, the frame left out. */
  main: string;
  errors: string[];
}
let latest: Report | undefined;
let order: object = {};
let reports = 0;

const server = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname.slice(1) || 'index.html';
  if (path === 'report') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      latest = JSON.parse(body) as Report;
      reports++;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(order));
      order = {};
    });
    return;
  }
  try {
    const file = path === 'report.js' ? REPORT : readFileSync(join(PAGE, path));
    const body =
      path === 'index.html'
        ? String(file).replace('</body>', '<script type="module" src="report.js"></script></body>')
        : file;
    res.setHeader('content-type', TYPES[extname(path)] ?? 'application/octet-stream');
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until(what: string, ms: number, test: (report: Report) => boolean) {
  const began = Date.now();
  while (Date.now() - began < ms) {
    if (latest && test(latest)) return Date.now() - began;
    await pause(100);
  }
  console.log(`${name}: gave up on ${what} after ${ms} ms. The page: ${short(latest?.text)}`);
  console.log(`${name}: errors ${JSON.stringify(latest?.errors)}`);
  throw new Error(what);
}
const short = (text = '(nothing reported)') => text.replace(/\s+/g, ' ').slice(0, 400);
const adb = (...args: string[]) => execFileSync('adb', ['shell', ...args], { encoding: 'utf8' });
const open = (link: string) =>
  adb('am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${link}'`);
const linked = (report: Report) => /Up to date|Updating|Connected/.test(report.text);

async function main() {
  await new Promise<void>((done) => server.listen(Number(port), '127.0.0.1', done));
  const browser = spawn(
    command[0] as string,
    command.slice(1).map((word) => word.replace('URL', `http://127.0.0.1:${port}/`)),
    { stdio: 'ignore', detached: true }
  );
  try {
    await until('a first report', 240_000, () => true);
    const { agent, secure, rtc, subtle } = latest as Report;
    console.log(`${name}: ${agent}\n${name}: secure ${secure}, RTCPeerConnection ${rtc}, subtle ${subtle}, WebGL 2 ${latest?.webgl}`);
    const drawn = await until('a code', 30_000, (report) => !!report.qr);
    console.log(`${name}: code drawn after ${drawn} ms. The page: ${short(latest?.text)}`);
    let invitation: string | null = null;
    for (let tries = 0; tries < 20 && !invitation; tries++) {
      await pause(300);
      invitation = await decodeQr(Buffer.from((latest?.qr ?? '').split(',')[1] ?? '', 'base64'));
    }
    if (!invitation) throw new Error('the code did not decode');
    open('veloq:///');
    await pause(3000);
    open(`veloq:///linked-devices?code=${encodeURIComponent(invitation)}`);
    await until('the page to say confirm', 60_000, (r) => /Confirm on your phone/.test(r.text));
    console.log(`${name}: asked for the confirm. The page: ${short(latest?.text)}`);
    execFileSync(join(ROOT, 'scripts/with-maestro.sh'), ['test', '.maestro/helpers/accept-link-request.yaml'], {
      cwd: ROOT, stdio: 'ignore', env: { ...process.env, APP_ID: process.env.APP_ID ?? 'com.veloq.app.dev' },
    });
    console.log(`${name}: linked ${await until('the library', 60_000, linked)} ms after the tap returned`);
    // Steps of one's own in place of the walk, as JSON: [[{"hash":"#/library"}, 3000], ...].
    if (process.env.STEPS) {
      for (const [step, wait] of JSON.parse(readFileSync(process.env.STEPS, 'utf8')) as [object, number][]) {
        order = step;
        await pause(wait);
        console.log(`${name}: ${JSON.stringify(step).slice(0, 80)} -> ${short(latest?.main)}`);
      }
      console.log(`${name}: ${JSON.stringify(latest?.errors)}`);
      return;
    }
    for (const page of PAGES) {
      order = { hash: `#/${page}` };
      await until(page, 10_000, (report) => report.hash.startsWith(`#/${page}`));
      await pause(3500);
      console.log(`${name}: ${page}: ${short(latest?.main) || `main is empty, the body: ${short(latest?.text)}`}`);
    }
    const seen = reports;
    order = { reload: true };
    while (reports < seen + 3) await pause(100);
    console.log(`${name}: after a reload, linked again in ${await until('the reconnect', 60_000, linked)} ms`);
    console.log(`${name}: errors ${JSON.stringify(latest?.errors)}`);
  } finally {
    order = { erase: true };
    await pause(2500);
    if (browser.pid !== undefined) {
      try {
        process.kill(-browser.pid);
      } catch {
        // It had already ended, as an opener does.
      }
    }
    server.close();
  }
}

main().then(
  () => process.exit(0),
  (error: Error) => {
    console.error(`${name}: ${error.message}`);
    process.exit(1);
  }
);
