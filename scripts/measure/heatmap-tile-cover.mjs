#!/usr/bin/env node
// Which heatmap tiles the Map tab draws from another zoom, read off the live page.
//
// The map page runs in a WebView, which a debug build opens to DevTools. This
// forwards that socket, moves the camera through the given views, and at each
// one reports every heatmap tile the view wants: loaded, or refused and covered
// by an ancestor, and how much of the ancestor's ink falls in the refused
// tile's ground. Ink there is heat drawn at another zoom's width and exposure.
//
//   ANDROID_SERIAL=emulator-5554 node scripts/measure/heatmap-tile-cover.mjs \
//     [--package com.veloq.app.dev] [--views "lat,lng,zoom;lat,lng,zoom"] [--shots DIR] [--watch SECONDS]
//
// With no --views it reads the view the map is showing. --watch samples the
// present view once a second, for a pass that is still drawing. --shots writes
// one PNG of the page per view: delete them afterwards.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Forwarding a socket on the phone while another session measures on it skews
// both runs, so re-exec through the lock unless it is already held.
if (!process.env.VELOQ_DEVICE_LOCK_HELD) {
  const lock = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'with-device-lock.sh');
  const relock = spawnSync(
    lock,
    [process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit' }
  );
  if (relock.error) {
    console.error(`heatmap-tile-cover: could not run ${lock}: ${relock.error.message}`);
    process.exit(1);
  }
  process.exit(relock.status ?? 1);
}

const WebSocket = createRequire(import.meta.url)('ws');

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const pkg = flag('package', 'com.veloq.app.dev');
const shots = flag('shots');
const watch = Number(flag('watch', '0'));
const views = (flag('views', '') || '')
  .split(';')
  .filter(Boolean)
  .map((view) => view.split(',').map(Number));

const adb = (...argv) => execFileSync('adb', argv, { encoding: 'utf8' }).trim();
const pid = adb('shell', 'pidof', pkg).split(/\s+/)[0];
if (!pid) throw new Error(`${pkg} is not running`);
// Port 0 has adb pick a free one and print it, so two sessions never collide.
const port = Number(adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`));

const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();

function connect(page) {
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let next = 0;
  const waiting = new Map();
  socket.on('message', (raw) => {
    const message = JSON.parse(raw);
    const done = waiting.get(message.id);
    if (done) {
      waiting.delete(message.id);
      done(message);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++next;
      waiting.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const answer = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (answer.result?.exceptionDetails) {
      throw new Error(JSON.stringify(answer.result.exceptionDetails).slice(0, 400));
    }
    return answer.result?.result?.value;
  };
  return new Promise((resolve) => socket.on('open', () => resolve({ send, evaluate, socket })));
}

// The page with a heatmap source is the Map tab's; a detail map has one too
// only while it is open.
let page;
for (const candidate of pages.filter((p) => p.type === 'page')) {
  const session = await connect(candidate);
  const has = await session.evaluate(
    "!!(window.map && window.map.getSource && window.map.getSource('heatmap-tiles'))"
  );
  if (has) {
    page = session;
    break;
  }
  session.socket.close();
}
if (!page) throw new Error('no page is drawing the heatmap source');

const REPORT = `(async () => {
  const map = window.map;
  const manager = map.style.tileManagers['heatmap-tiles'];
  const source = map.getSource('heatmap-tiles');
  const template = source.tiles[0];
  const all = manager._inViewTiles.getAllTiles();
  const key = (c) => c.z + '/' + c.x + '/' + c.y;
  const byKey = new Map(all.map((t) => [key(t.tileID.canonical), t]));
  // A 256-point raster is asked for one zoom deeper than the camera's.
  const zoom = Math.max(source.minzoom, Math.min(Math.floor(map.getZoom() + Math.log2(512 / source.tileSize)), source.maxzoom));
  const ideal = all.filter((t) => t.tileID.canonical.z === zoom);
  const image = async (c) => {
    const url = template.replace('{z}', c.z).replace('{x}', c.x).replace('{y}', c.y);
    const answer = await fetch(url);
    if (!answer.ok) return null;
    return createImageBitmap(await answer.blob());
  };
  const out = { zoom: map.getZoom(), tileZoom: zoom, template, tiles: [] };
  for (const tile of ideal) {
    const c = tile.tileID.canonical;
    const row = { key: key(c), state: tile.state };
    if (tile.state !== 'loaded') {
      for (let z = c.z - 1; z >= 0; z--) {
        const shift = c.z - z;
        const parent = { z, x: c.x >> shift, y: c.y >> shift };
        const held = byKey.get(key(parent));
        if (!held || held.state !== 'loaded') continue;
        row.coveredBy = key(parent);
        const bitmap = await image(parent);
        if (bitmap) {
          // The refused tile's ground inside the ancestor, counted in the
          // ancestor's own pixels.
          const side = bitmap.width / (1 << shift);
          const canvas = new OffscreenCanvas(Math.max(1, Math.round(side)), Math.max(1, Math.round(side)));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(bitmap, (c.x - (parent.x << shift)) * side, (c.y - (parent.y << shift)) * side, side, side, 0, 0, canvas.width, canvas.height);
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let ink = 0;
          for (let i = 3; i < data.length; i += 4) if (data[i] > 0) ink++;
          row.ancestorInk = ink;
          row.ancestorPixels = canvas.width * canvas.height;
        }
        break;
      }
    }
    out.tiles.push(row);
  }
  return out;
})()`;

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function idle() {
  await page.evaluate(
    `new Promise((resolve) => { const done = () => resolve(true); window.map.once('idle', done); setTimeout(done, 8000); window.map.triggerRepaint(); })`
  );
}

function summarise(label, report) {
  const loaded = report.tiles.filter((t) => t.state === 'loaded').length;
  const refused = report.tiles.filter((t) => t.state !== 'loaded');
  const covered = refused.filter((t) => t.coveredBy);
  const inked = covered.filter((t) => t.ancestorInk > 0);
  console.log(
    `${label} zoom=${report.zoom.toFixed(2)} tiles@z${report.tileZoom}=${report.tiles.length} loaded=${loaded} refused=${refused.length} covered=${covered.length} coveredWithInk=${inked.length}`
  );
  for (const tile of inked) {
    console.log(
      `   ${tile.key} ${tile.state} <- ${tile.coveredBy} ink ${tile.ancestorInk}/${tile.ancestorPixels} px`
    );
  }
}

async function shot(name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  const answer = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(answer.result.data, 'base64'));
}

if (watch > 0) {
  for (let second = 0; second < watch; second++) {
    summarise(`t=${second}s`, await page.evaluate(REPORT));
    if (second % 5 === 0) await shot(`watch-${String(second).padStart(3, '0')}`);
    await settle(1000);
  }
} else if (views.length === 0) {
  summarise('present', await page.evaluate(REPORT));
  await shot('present');
} else {
  for (const [lat, lng, zoom] of views) {
    await page.evaluate(`window.map.jumpTo({ center: [${lng}, ${lat}], zoom: ${zoom} }), true`);
    await idle();
    await settle(500);
    summarise(`${lat},${lng}@${zoom}`, await page.evaluate(REPORT));
    await shot(`view-${lat}_${lng}_${zoom}`);
  }
}

page.socket.close();
adb('forward', '--remove', `tcp:${port}`);
