// What a browser charges to hold a copy of the library: the storage quota an
// origin is given, and the time to seal, write, read back, open and erase
// answers of the measured size in IndexedDB under a non-extractable AES-GCM key.
//
// It serves one page on localhost, opens it in headless Chromium with a fresh
// profile, and prints what the page reports. No library data is involved: the
// records are random bytes of the measured count and size.
//
//   node measure/connectCopyStore.mjs [--answers 20201] [--megabytes 63.2]
//
// Chromium is found from CHROME_PATH, then on PATH.

import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? Number(process.argv[at + 1]) : fallback;
};
const ANSWERS = arg('--answers', 20201);
const MEGABYTES = arg('--megabytes', 63.2);

function findChromium() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const name of ['chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome']) {
    try {
      return execFileSync('which', [name], { encoding: 'utf8' }).trim();
    } catch {
      // Not installed under this name.
    }
  }
  throw new Error('no Chromium found; set CHROME_PATH');
}

const PAGE = `<!doctype html><meta charset="utf-8"><script type="module">
const ANSWERS = ${ANSWERS};
const SIZE = Math.round(${MEGABYTES} * 1048576 / ANSWERS);
const BATCH = 500;
const done = (request) => new Promise((ok, fail) => {
  request.onsuccess = () => ok(request.result);
  request.onerror = () => fail(request.error);
});
const settled = (tx) => new Promise((ok, fail) => {
  tx.oncomplete = () => ok();
  tx.onerror = tx.onabort = () => fail(tx.error);
});
const report = {};
try {
  const before = await navigator.storage.estimate();
  report.quotaGB = before.quota / 1073741824;
  report.persisted = await navigator.storage.persisted();
  const open = indexedDB.open('copy', 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore('answers');
    open.result.createObjectStore('keys');
  };
  const db = await done(open);
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  {
    const tx = db.transaction('keys', 'readwrite');
    tx.objectStore('keys').put(key, 'copy');
    await settled(tx);
  }
  const plain = new Uint8Array(SIZE);
  for (let at = 0; at < SIZE; at += 65536) crypto.getRandomValues(plain.subarray(at, Math.min(SIZE, at + 65536)));

  let at = performance.now();
  for (let first = 0; first < ANSWERS; first += BATCH) {
    const sealed = [];
    for (let n = first; n < Math.min(ANSWERS, first + BATCH); n++) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      sealed.push([n, iv, await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)]);
    }
    const tx = db.transaction('answers', 'readwrite');
    const store = tx.objectStore('answers');
    for (const [n, iv, bytes] of sealed) store.put({ iv, bytes }, 'method ' + n);
    await settled(tx);
  }
  report.writeSeconds = (performance.now() - at) / 1000;
  report.megabytes = ANSWERS * SIZE / 1048576;

  at = performance.now();
  {
    const tx = db.transaction('answers', 'readonly');
    const store = tx.objectStore('answers');
    const rows = await Promise.all(Array.from({ length: 50 }, (_, n) => done(store.get('method ' + n * 7))));
    for (const row of rows) await crypto.subtle.decrypt({ name: 'AES-GCM', iv: row.iv }, key, row.bytes);
  }
  report.firstFiftyMs = performance.now() - at;

  at = performance.now();
  let read = 0;
  for (let first = 0; first < ANSWERS; first += BATCH) {
    const tx = db.transaction('answers', 'readonly');
    const store = tx.objectStore('answers');
    const rows = await Promise.all(
      Array.from({ length: Math.min(BATCH, ANSWERS - first) }, (_, n) => done(store.get('method ' + (first + n))))
    );
    for (const row of rows) read += (await crypto.subtle.decrypt({ name: 'AES-GCM', iv: row.iv }, key, row.bytes)).byteLength;
  }
  report.readSeconds = (performance.now() - at) / 1000;
  report.readMegabytes = read / 1048576;

  const held = await navigator.storage.estimate();
  report.usageMB = held.usage / 1048576;
  let extractable = true;
  try {
    await crypto.subtle.exportKey('raw', key);
  } catch {
    extractable = false;
  }
  report.keyExtractable = extractable;

  at = performance.now();
  db.close();
  await done(indexedDB.deleteDatabase('copy'));
  report.eraseMs = performance.now() - at;
  report.usageAfterEraseMB = (await navigator.storage.estimate()).usage / 1048576;
} catch (error) {
  report.error = String(error);
}
await fetch('/report', { method: 'POST', body: JSON.stringify(report) });
</script>`;

const profile = mkdtempSync(join(tmpdir(), 'connect-copy-store-'));
let browser;
const server = createServer((request, response) => {
  if (request.method === 'POST') {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      response.end('ok');
      console.log(JSON.stringify(JSON.parse(body), null, 2));
      browser?.kill();
      server.close();
      rmSync(profile, { recursive: true, force: true });
    });
    return;
  }
  response.setHeader('content-type', 'text/html; charset=utf-8');
  response.end(PAGE);
});
server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  browser = spawn(
    findChromium(),
    [
      '--headless=new',
      '--no-sandbox',
      '--password-store=basic',
      '--disable-gpu',
      `--user-data-dir=${profile}`,
      `http://127.0.0.1:${port}/`,
    ],
    { stdio: 'ignore' }
  );
});
setTimeout(() => {
  console.error('no report after 180 s');
  browser?.kill();
  server.close();
  rmSync(profile, { recursive: true, force: true });
  process.exit(1);
}, 180_000).unref();
