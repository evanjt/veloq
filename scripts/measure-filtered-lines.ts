#!/usr/bin/env tsx
// What a line layer of every filtered activity costs the renderer: the time
// from adding the layer to the map's first idle, and the frame intervals of a
// linear pan and a zoom, at the two desktop sizes, with and without a raster
// layer under the lines standing in for the heatmap. The lines are the GeoJSON
// files the engine example `filtered_lines_cost` dumps.
//
// Runs the renderer the app bundles in a headless Chromium drawing with
// SwiftShader, so every figure is software rendering: an upper bound on the
// frame time, and the right shape for comparing arms against each other.
//
//     npx tsx scripts/measure-filtered-lines.ts --lines /tmp/filtered-lines [--only all-5000]

import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';

import { Protocol, findChromium, greyPng } from '../src/__tests__/__shared__/headlessMapPage';

const ROOT = resolve(__dirname, '..');
const ASSET_ROOT = join(ROOT, 'modules/veloqrs/assets/basemap/renderer');
const ORIGIN = 'https://veloq.fit';
const PAGE_URL = `${ORIGIN}/measure/`;
const SIZES = [
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
];
const MOVE_MS = 2500;

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

const renderer = readdirSync(ASSET_ROOT).find((f) => f.endsWith('.js')) ?? '';
const stylesheet = readdirSync(ASSET_ROOT).find((f) => f.endsWith('.css')) ?? '';

function pageHtml(center: [number, number]): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/veloq-asset/renderer/${stylesheet}">
<style>html,body,#map{margin:0;height:100%;width:100%;overflow:hidden}</style></head>
<body><div id="map"></div>
<script id="maplibre-gl" src="/veloq-asset/renderer/${renderer}"></script>
<script>
window.map = new maplibregl.Map({
  container: 'map',
  style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eeeeee' } }] },
  center: ${JSON.stringify(center)},
  zoom: 11,
  attributionControl: false,
  fadeDuration: 0,
});
window.__idle = function(label) {
  return new Promise(function(resolve, reject) {
    var timer = setTimeout(function() { reject(new Error(label + ': never idle')); }, 120000);
    window.map.once('idle', function() { clearTimeout(timer); resolve(performance.now()); });
    window.map.triggerRepaint();
  });
};
window.__move = function(opts) {
  return new Promise(function(resolve) {
    var times = [];
    var running = true;
    function tick(t) { times.push(t); if (running) requestAnimationFrame(tick); }
    requestAnimationFrame(tick);
    window.map.once('moveend', function() {
      running = false;
      var d = [];
      for (var i = 1; i < times.length; i++) d.push(times[i] - times[i - 1]);
      d.sort(function(a, b) { return a - b; });
      var sum = d.reduce(function(a, b) { return a + b; }, 0);
      resolve({ frames: d.length, mean: sum / d.length, p95: d[Math.floor(d.length * 0.95)], max: d[d.length - 1] });
    });
    window.map.easeTo(Object.assign({ duration: ${MOVE_MS}, easing: function(t) { return t; } }, opts));
  });
};
</script></body></html>`;
}

interface Served {
  html: string;
  lines: Map<string, Buffer>;
}

function answer(url: string, served: Served, png: Buffer) {
  const path = url.split(/[?#]/)[0] ?? '';
  if (url === PAGE_URL) return { contentType: 'text/html', body: served.html };
  const asset = path.indexOf('/veloq-asset/renderer/');
  if (asset >= 0) {
    const file = join(ASSET_ROOT, path.slice(asset + '/veloq-asset/renderer/'.length));
    if (!existsSync(file)) throw new Error(`no renderer file ${url}`);
    return {
      contentType: file.endsWith('.css') ? 'text/css' : 'text/javascript',
      body: readFileSync(file),
    };
  }
  const lines = /\/lines\/([^/]+)\.geojson$/.exec(path)?.[1];
  if (lines) {
    const body = served.lines.get(lines);
    if (!body) throw new Error(`no lines ${lines}`);
    return { contentType: 'application/json', body };
  }
  if (/\/heat\//.test(path) || path.endsWith('/favicon.ico')) {
    return { contentType: 'image/png', body: png };
  }
  throw new Error(`unanswered ${url}`);
}

async function launch(executable: string) {
  const profile = mkdtempSync(join(tmpdir(), 'measure-lines-'));
  const child: ChildProcess = spawn(
    executable,
    [
      '--headless',
      '--no-sandbox',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--no-first-run',
      '--password-store=basic',
      '--no-default-browser-check',
      '--disable-extensions',
      '--mute-audio',
      `--user-data-dir=${profile}`,
      '--remote-debugging-pipe',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }
  );
  const protocol = new Protocol(child.stdio[3] as Writable, child.stdio[4] as Readable);
  child.on('exit', () => protocol.failAll(new Error('Chromium exited')));
  await protocol.send('Browser.getVersion');
  const png = greyPng();
  const pages = new Map<string, { served: Served; errors: string[] }>();
  protocol.on('Runtime.exceptionThrown', (params, sessionId) => {
    const details = params.exceptionDetails as {
      text: string;
      exception?: { description?: string };
    };
    pages.get(sessionId ?? '')?.errors.push(details.exception?.description ?? details.text);
  });
  protocol.on('Fetch.requestPaused', (params, sessionId) => {
    const page = pages.get(sessionId ?? '');
    if (!page) return;
    const url = (params.request as { url: string }).url;
    let reply: { status: number; contentType: string; body: Buffer | string };
    try {
      reply = { status: 200, ...answer(url, page.served, png) };
    } catch (error) {
      page.errors.push((error as Error).message);
      reply = { status: 404, contentType: 'text/plain', body: '' };
    }
    protocol
      .send(
        'Fetch.fulfillRequest',
        {
          requestId: params.requestId,
          responseCode: reply.status,
          responseHeaders: [
            { name: 'Content-Type', value: reply.contentType },
            { name: 'Access-Control-Allow-Origin', value: '*' },
          ],
          body: Buffer.from(reply.body).toString('base64'),
        },
        sessionId
      )
      .catch(() => {});
  });

  return {
    async open(served: Served, width: number, height: number) {
      const { targetId } = await protocol.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = (await protocol.send('Target.attachToTarget', {
        targetId,
        flatten: true,
      })) as { sessionId: string };
      const errors: string[] = [];
      pages.set(sessionId, { served, errors });
      const send = (method: string, params: Record<string, unknown> = {}) =>
        protocol.send(method, params, sessionId);
      await send('Runtime.enable');
      await send('Page.enable');
      await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      const loaded = new Promise<void>((resolveLoad) => {
        protocol.on('Page.loadEventFired', (_params, from) => {
          if (from === sessionId) resolveLoad();
        });
      });
      await send('Page.navigate', { url: PAGE_URL });
      await loaded;
      const evaluate = async <T>(expression: string): Promise<T> => {
        const reply = (await send('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        })) as {
          result: { value?: T };
          exceptionDetails?: { text: string; exception?: { description?: string } };
        };
        if (reply.exceptionDetails) {
          throw new Error(
            reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text
          );
        }
        return reply.result.value as T;
      };
      return {
        evaluate,
        errors,
        close: () => protocol.send('Target.closeTarget', { targetId }).catch(() => {}),
      };
    },
    close() {
      child.kill('SIGKILL');
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

interface Move {
  frames: number;
  mean: number;
  p95: number;
  max: number;
}

/** Where most of the first file's lines start: the median first vertex, so a far-off ride does not pull the view away. */
function centreOf(geojson: Buffer): [number, number] {
  const parsed = JSON.parse(geojson.toString('utf8')) as {
    features: { geometry: { coordinates: [number, number][] } }[];
  };
  const lngs = parsed.features
    .map((f) => f.geometry.coordinates[0]?.[0] ?? 0)
    .sort((a, b) => a - b);
  const lats = parsed.features
    .map((f) => f.geometry.coordinates[0]?.[1] ?? 0)
    .sort((a, b) => a - b);
  return [lngs[lngs.length >> 1] ?? 0, lats[lats.length >> 1] ?? 0];
}

const LINE_LAYER = JSON.stringify({
  id: 'tracks',
  type: 'line',
  source: 'tracks',
  layout: { 'line-cap': 'round', 'line-join': 'round' },
  paint: { 'line-color': '#1f6feb', 'line-width': 3, 'line-opacity': 0.7 },
});

const fmt = (m: Move) =>
  `${String(m.frames).padStart(4)} frames, mean ${m.mean.toFixed(1).padStart(6)} ms, p95 ${m.p95.toFixed(1).padStart(6)} ms, max ${m.max.toFixed(0).padStart(5)} ms`;

async function main() {
  const dir = arg('--lines') ?? '/tmp/filtered-lines';
  const only = arg('--only');
  const executable = findChromium();
  if (!executable) throw new Error('no Chromium found');
  const names = readdirSync(dir)
    .filter((f) => f.endsWith('.geojson'))
    .map((f) => f.replace(/\.geojson$/, ''))
    .filter((n) => !only || n.includes(only))
    .sort((a, b) => Number(a.split('-').pop()) - Number(b.split('-').pop()) || a.localeCompare(b));
  const lines = new Map(names.map((n) => [n, readFileSync(join(dir, `${n}.geojson`))]));
  const base = lines.get('lines-all-1201') ?? lines.values().next().value;
  if (!base) throw new Error('no lines found');
  const center = centreOf(base);
  const served: Served = { html: pageHtml(center), lines };
  const browser = await launch(executable);
  console.log(
    `renderer ${renderer}, software WebGL, centre ${center.map((c) => c.toFixed(3)).join(',')}`
  );
  try {
    for (const size of SIZES) {
      console.log(`\n== ${size.width} x ${size.height}`);
      for (const heat of [false, true]) {
        for (const name of ['none', ...names]) {
          const page = await browser.open(served, size.width, size.height);
          try {
            await page.evaluate(
              `new Promise(function(r){ if (window.map.loaded()) r(); else window.map.once('load', function() { r(); }); })`
            );
            await page.evaluate(`window.__idle('first')`);
            if (heat) {
              await page.evaluate(`
                window.map.addSource('heat', { type: 'raster', tiles: ['${ORIGIN}/heat/{z}/{x}/{y}.png'], tileSize: 512, minzoom: 1, maxzoom: 17 });
                window.map.addLayer({ id: 'heat', type: 'raster', source: 'heat' });
                window.__idle('heat')`);
            }
            const started = await page.evaluate<number>('performance.now()');
            let loaded = started;
            if (name !== 'none') {
              loaded = await page.evaluate<number>(`
                window.map.addSource('tracks', { type: 'geojson', data: '${ORIGIN}/lines/${name}.geojson' });
                window.map.addLayer(${LINE_LAYER});
                window.__idle('lines')`);
            }
            const pan = await page.evaluate<Move>(
              `window.__move({ center: [${center[0] + 0.06}, ${center[1]}] })`
            );
            const zoom = await page.evaluate<Move>(`window.__move({ zoom: 13 })`);
            const panStreet = await page.evaluate<Move>(
              `window.__move({ center: [${center[0] + 0.07}, ${center[1] + 0.005}] })`
            );
            const vertices = name === 'none' ? 0 : (lines.get(name)?.length ?? 0);
            console.log(
              `${heat ? 'heat+' : '     '}${name.padEnd(16)} ${(vertices / 1e6).toFixed(1).padStart(4)} MB  load ${(loaded - started).toFixed(0).padStart(6)} ms | pan z11 ${fmt(pan)} | zoom 11-13 ${fmt(zoom)} | pan z13 ${fmt(panStreet)}`
            );
            if (page.errors.length) console.log(`  errors: ${page.errors.join('; ')}`);
          } finally {
            await page.close();
          }
        }
      }
    }
  } finally {
    browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
