// Draws one 3D pose per activity on the app's own map page in headless Chromium, over real imagery, labels and terrain,
// at the feed card, Half and Peek, and reports where the route landed and what the page's own sight check says.
//
//   node --input-type=module - EVIDENCE_DIR OUT_DIR POSES_JSON STYLE[,STYLE] ID... < render_pose.mjs
//
// EVIDENCE_DIR holds judge/gold (app.cjs: the page builders bundled from the repository, pick.js: the closed-form fit)
// and harness/gold/in/ID.json (the track). POSES_JSON is {"ID":[bearing,pitch]}. ASSETS names the bundled basemap assets.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const [EVID, OUT, POSES, STYLES, ...IDS] = process.argv.slice(2);
const GOLD = EVID + '/judge/gold',
  A = createRequire(GOLD + '/x.js')('./app.cjs'),
  JS = fs.readFileSync(GOLD + '/pick.js', 'utf8');
const ASSET = process.env.ASSETS,
  Q = JSON.parse(POSES),
  SCALE = +(process.env.SCALE ?? 2),
  say = (...x) => process.env.TRACE && console.error(new Date().toISOString().slice(11, 19), ...x);
const RING = 6.375,
  W = 1440 / 3.5,
  H = 3168 / 3.5,
  HEADER = 45.71 + 56,
  COLUMN = 64;
const clear = {
  card: [12, 52, W - 12, 240 - 78],
  mid: [0, HEADER, W - COLUMN, H * 0.35],
  low: [0, HEADER, W - COLUMN, H - 150 - 16.2],
};
const frame = (n) => ({
  w: W,
  h: n === 'card' ? 240 : H,
  rect: [clear[n][0] + RING, clear[n][1] + RING, clear[n][2] - RING, clear[n][3] - RING],
});
const UP = {
  openmaptiles: null, // read from the provider's tile document at start
  ne2_shaded: 'https://tiles.openfreemap.org/natural_earth/ne2sr/{z}/{x}/{y}.png',
  'satellite-global':
    'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
};
UP.openmaptiles = (
  await (
    await fetch('https://tiles.openfreemap.org/planet', { headers: { 'User-Agent': 'node' } })
  ).json()
).tiles[0];
const T = 'https://tiles.invalid/{z}/{x}/{y}.png';
const named = (html) => {
  // every source asks under its own name, so the reply can tell them apart
  html = html
    .replaceAll('"type":"raster","tileSize"', `"type":"raster","tiles":["${T}"],"tileSize"`)
    .replaceAll(
      '\\"type\\":\\"raster\\",\\"tileSize\\"',
      `\\"type\\":\\"raster\\",\\"tiles\\":[\\"${T}\\"],\\"tileSize\\"`
    );
  for (const n of ['openmaptiles', 'ne2_shaded', 'satellite-global', 'satellite-regions'])
    html = html.replace(
      new RegExp(`(${n}\\\\?":\\{[^}]*?)https://tiles\\.invalid/\\{z\\}`, 'g'),
      `$1https://tiles.invalid/${n}/{z}`
    );
  return html;
};
const cache = new Map();
const stats = { tiles: 0, failed: 0 };
async function get(url) {
  if (cache.has(url)) return cache.get(url);
  const r = await fetch(url, {
    headers: { 'User-Agent': 'node' },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) {
    stats.failed++;
    throw Error(r.status + ' ' + url.slice(0, 60));
  }
  const b = Buffer.from(await r.arrayBuffer());
  cache.set(url, b);
  stats.tiles++;
  return b;
}
async function reply(url, html) {
  const p = url.split(/[?#]/)[0];
  if (url === String(A.mapPageBaseUrl())) return ['text/html', html];
  const at = p.indexOf('/veloq-asset/');
  if (at >= 0) {
    const f = decodeURIComponent(p.slice(at + 13));
    return [
      f.endsWith('.css')
        ? 'text/css'
        : f.endsWith('.js')
          ? 'text/javascript'
          : f.endsWith('.json')
            ? 'application/json'
            : f.endsWith('.png')
              ? 'image/png'
              : 'application/x-protobuf',
      fs.readFileSync(ASSET + f),
    ];
  }
  let m = /terrarium\/(\d+)\/(\d+)\/(\d+)\.png/.exec(p);
  if (m) {
    for (const d of [EVID + '/harness/dem', GOLD + '/dem']) {
      const f = `${d}/${m[1]}_${m[2]}_${m[3]}.png`;
      if (fs.existsSync(f)) return ['image/png', fs.readFileSync(f)];
    }
    return ['image/png', await get(url)];
  }
  m = /tiles\.invalid\/([a-z0-9_-]+)\/(\d+)\/(\d+)\/(\d+)\./.exec(p);
  if (m && UP[m[1]])
    return [
      m[1] === 'openmaptiles'
        ? 'application/x-protobuf'
        : m[1] === 'ne2_shaded'
          ? 'image/png'
          : 'image/jpeg',
      await get(UP[m[1]].replace('{z}', m[2]).replace('{x}', m[3]).replace('{y}', m[4])),
    ];
  throw Error('not served ' + p.slice(0, 80));
}
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'pose-'));
const ch = spawn(
  '/usr/bin/chromium',
  [
    '--headless',
    '--no-sandbox',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--no-first-run',
    '--password-store=basic',
    '--disable-extensions',
    '--mute-audio',
    '--user-data-dir=' + prof,
    '--remote-debugging-pipe',
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }
);
const P = new A.Protocol(ch.stdio[3], ch.stdio[4]);
await P.send('Browser.getVersion');
const pages = new Map();
P.on('Fetch.requestPaused', async (a, s) => {
  const pg = pages.get(s);
  if (!pg) return;
  let r,
    code = 200;
  try {
    r = await reply(a.request.url, pg.html);
  } catch (e) {
    r = ['text/plain', ''];
    code = 404;
  }
  P.send(
    'Fetch.fulfillRequest',
    {
      requestId: a.requestId,
      responseCode: code,
      responseHeaders: [
        { name: 'Content-Type', value: r[0] },
        { name: 'Access-Control-Allow-Origin', value: '*' },
      ],
      body: Buffer.from(r[1]).toString('base64'),
    },
    s
  ).catch(() => {});
});
async function open(html, w, h) {
  const { targetId } = await P.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await P.send('Target.attachToTarget', { targetId, flatten: true });
  const err = [];
  pages.set(sessionId, { html, err });
  let send = (m, p = {}) => P.send(m, p, sessionId);
  P.on(
    'Runtime.exceptionThrown',
    (a, s) =>
      s === sessionId &&
      err.push(a.exceptionDetails.exception?.description ?? a.exceptionDetails.text)
  );
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await send('Emulation.setDeviceMetricsOverride', {
    width: Math.round(w),
    height: Math.round(h),
    deviceScaleFactor: SCALE,
    mobile: true,
  });
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__p=[];window.ReactNativeWebView={postMessage:function(m){try{__p.push(JSON.parse(m))}catch(e){}}};`,
  });
  const ld = new Promise((r) => P.on('Page.loadEventFired', (_, s) => s === sessionId && r()));
  await send('Page.navigate', { url: String(A.mapPageBaseUrl()) });
  await ld;
  const late = (ms, what) =>
    new Promise((_, no) =>
      setTimeout(() => no(Error('no answer in ' + ms / 1000 + ' s: ' + what)), ms)
    );
  const plain = send;
  send = (m, p = {}) =>
    Promise.race([plain(m, p), late(120000, m + ' ' + String(p.expression ?? '').slice(0, 40))]);
  return {
    err,
    ev: async (x) => {
      const r = await send('Runtime.evaluate', {
        expression: x,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    shot: async (f) => {
      const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
      fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
    },
    close: () => P.send('Target.closeTarget', { targetId }).catch(() => {}),
  };
}
const HELP = `window.__idle=(ms)=>new Promise(r=>{let t=setTimeout(()=>r('timeout'),ms);let go=()=>{map.once('idle',()=>{setTimeout(()=>{if(map.loaded()&&!map.isMoving()){clearTimeout(t);r('idle')}else go()},500)});map.triggerRepaint()};go()});
window.__read=(pts)=>{let c=map.getCenter();let q=pts.map(p=>{let a=map.project(p);return [a.x,a.y]});let x=q.map(a=>a[0]),y=q.map(a=>a[1]);return {z:map.getZoom(),b:(map.getBearing()+360)%360,p:map.getPitch(),elev:map.transform.elevation,box:[Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)],
 hidden:(()=>{let s=window._veloqRouteSight(map,[c.lng,c.lat],pts);return s?s.hidden({center:[c.lng,c.lat],zoom:map.getZoom(),bearing:map.getBearing(),pitch:map.getPitch()}):null})()}};
window.__cover=(st,c,w,h)=>{let o=document.getElementById('cov');if(o)o.remove();o=document.createElement('div');o.id='cov';o.style.cssText='position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:9';let box=(l,t,r,b,css)=>{let d=document.createElement('div');d.style.cssText='position:absolute;left:'+l+'px;top:'+t+'px;width:'+(r-l)+'px;height:'+(b-t)+'px;'+css;o.appendChild(d)};
 if(st==='card'){box(0,0,w,c[1],'background:linear-gradient(rgba(0,0,0,.45),rgba(0,0,0,.25))');box(0,c[3],w,h,'background:linear-gradient(rgba(0,0,0,.25),rgba(0,0,0,.5))');box(0,0,c[0],h,'background:#fff');box(c[2],0,w,h,'background:#fff')}
 else{box(0,c[3],w,h,'background:rgba(250,250,250,.96);border-radius:28px 28px 0 0;box-shadow:0 -1px 6px rgba(0,0,0,.3)');[[16,c[1]-48],[w-56,c[1]-48],[w-56,c[1]],[w-56,c[1]+48]].forEach(b=>box(b[0],b[1],b[0]+40,b[1]+40,'background:rgba(255,255,255,.92);border-radius:20px;box-shadow:0 1px 3px rgba(0,0,0,.4)'))}
 box(c[0],c[1],c[2],c[3],'outline:1px dashed rgba(255,230,0,.9)');document.body.appendChild(o)}; 1`;
const R = (x) => Math.round(x * 10) / 10;
fs.mkdirSync(OUT, { recursive: true });
for (const style of STYLES.split(','))
  for (const a of IDS) {
    const I = JSON.parse(fs.readFileSync(`${EVID}/harness/gold/in/${a}.json`)),
      c = I.coords,
      C = JSON.stringify(c),
      S = JSON.stringify(I.samples),
      lo = [0, 1].map((i) => Math.min(...c.map((p) => p[i]))),
      hi = [0, 1].map((i) => Math.max(...c.map((p) => p[i]))),
      pose = Q[a];
    const line = style === 'satellite' ? '#AECDEF' : '#215380',
      casing = style === 'satellite' ? '#10202E' : '#FFFFFF';
    for (const [nm, stops] of [
      ['card', ['card']],
      ['page', ['mid', 'low']],
    ]) {
      const t0 = Date.now(),
        G = frame(stops[0]);
      try {
        const pg = await open(
          named(
            A.buildMapSurfaceHtml({
              style,
              camera: {
                bounds: { sw: lo, ne: hi },
                padding: {
                  top: G.rect[1],
                  left: G.rect[0],
                  right: G.w - G.rect[2],
                  bottom: G.h - G.rect[3],
                },
                padCamera: true,
              },
              interaction: { scroll: true, zoom: true, rotate: true, pitch: false },
              devicePixelRatio: SCALE,
              reduceMotion: false,
              regionChangeThrottleMs: 100,
            })
          ),
          G.w,
          G.h
        );
        await pg.ev(HELP);
        await pg.ev(
          `new Promise(r=>{let i=setInterval(()=>{if(window._veloq&&window._veloq.ready){clearInterval(i);r(1)}},50)})`
        );
        const geo = {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: c },
        };
        await pg.ev(
          A.buildApplyScript({
            sources: { route: { kind: 'geojson', data: geo } },
            layers: [
              {
                id: 'route-casing',
                type: 'line',
                source: 'route',
                layout: { 'line-join': 'round', 'line-cap': 'round' },
                paint: { 'line-color': casing, 'line-width': 3.75 },
              },
              {
                id: 'route-line',
                type: 'line',
                source: 'route',
                layout: { 'line-join': 'round', 'line-cap': 'round' },
                paint: { 'line-color': line, 'line-width': 3 },
              },
            ],
            terrain: { exaggeration: 1.5, pitch: pose[1], cameraPinned: true },
          })
        );
        await pg.ev(JS);
        await pg.ev('__idle(20000)');
        for (const st of stops) {
          const F = frame(st),
            go = `(()=>{let F=${JSON.stringify(F)},W=_cam3d.world(map,${C});map.jumpTo(_cam3d.spec(W,_cam3d.fit(W,F,${pose[0]},${pose[1]}),F));return 1})()`;
          say(a, st, 'jump');
          await pg.ev(go);
          say('idle');
          await pg.ev('__idle(20000)');
          say('jump again');
          await pg.ev(go);
          const idle = await pg.ev('__idle(45000)');
          say('read');
          const r = await pg.ev(`__read(${S})`),
            q = F.rect;
          await pg.ev(`__cover(${JSON.stringify(st)},${JSON.stringify(clear[st])},${F.w},${F.h})`);
          say('shot');
          await pg.shot(`${OUT}/${style}-${a}-${st}.jpg`);
          say('done');
          await pg.ev(`document.getElementById('cov').remove()`);
          console.log(
            style,
            a,
            st,
            `${R(r.b)}/${R(r.p)} zoom ${r.z.toFixed(2)} ground ${Math.round(r.elev)} slack ltrb`,
            [r.box[0] - q[0], r.box[1] - q[1], q[2] - r.box[2], q[3] - r.box[3]]
              .map(Math.round)
              .join(' '),
            'hidden',
            r.hidden == null ? null : (+r.hidden).toFixed(3),
            idle,
            `${((Date.now() - t0) / 1000).toFixed(0)}s`,
            pg.err.length ? 'ERR ' + pg.err[0].slice(0, 100) : ''
          );
        }
        await pg.close();
      } catch (e) {
        console.log(style, a, nm, 'FAILED', String(e).slice(0, 200));
      }
    }
  }
console.log('tiles fetched', stats.tiles, 'failed', stats.failed);
ch.kill('SIGKILL');
fs.rmSync(prof, { recursive: true, force: true });
process.exit(0);
