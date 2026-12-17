// Serves the built Connect page on loopback with the cut demo phone in place of a handset, and
// records when a screen is drawn. The page is asked at `/?mark=<run>#/<screen>`; it posts to
// `/probe/mark` two frames after the screen's own content is in the document. `/probe/wait?run=`
// answers once that run has marked.
//
// Usage: npx tsx measure/desktop-window/serve.ts <page folder> <port>
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

import { SHOWN_ACTIVITY } from '../../src/__tests__/__shared__/connectDemoLibrary';
import { instrument } from '../../src/__tests__/__shared__/connectPhoneShim';
import { cutScript } from './answers';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

const MARK = `(() => {
  const run = new URLSearchParams(location.search).get('mark');
  if (!run) return;
  const rtc = typeof window.__nativeRtc;
  const ready = () => {
    const main = document.querySelector('main');
    if (!main) return false;
    const text = main.textContent;
    if (location.hash.startsWith('#/activities')) return main.querySelectorAll('a[href^="#/activity/"]').length >= 10;
    if (location.hash.startsWith('#/activity/')) return main.querySelectorAll('svg').length >= 3 && text.length > 400;
    return main.querySelectorAll('svg').length >= 2 && text.length > 200;
  };
  const tell = (kind) => fetch('/probe/mark?run=' + run + '&kind=' + kind + '&rtc=' + rtc + '&text=' +
    encodeURIComponent((document.querySelector('main')?.innerText ?? '').slice(0, 300)), { method: 'POST' });
  const look = () => ready() ? requestAnimationFrame(() => requestAnimationFrame(() => tell('drawn'))) : setTimeout(look, 25);
  look();
})();`;

async function main(): Promise<void> {
  const [folder, port] = [process.argv[2], Number(process.argv[3])];
  const shim =
    `window.__nativeRtc = window.RTCPeerConnection;\n` + instrument((await cutScript()) as never);
  const marks = new Map<string, { at: number; rtc: string; text: string }>();
  createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send = (status: number, type: string, body: string | Buffer) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(body);
    };
    const run = url.searchParams.get('run') ?? '';
    switch (url.pathname) {
      case '/probe/mark':
        if (!marks.has(run))
          marks.set(run, {
            at: Date.now(),
            rtc: url.searchParams.get('rtc') ?? '',
            text: url.searchParams.get('text') ?? '',
          });
        return send(200, TYPES['.json'], '{}');
      case '/probe/wait':
        return send(200, TYPES['.json'], JSON.stringify(marks.get(run) ?? null));
      case '/probe/shown':
        return send(200, 'text/plain', SHOWN_ACTIVITY);
      case '/probe/shim.js':
        return send(200, TYPES['.js'], shim);
      case '/probe/mark.js':
        return send(200, TYPES['.js'], MARK);
    }
    const name = url.pathname === '/' ? 'index.html' : normalize(url.pathname).slice(1);
    try {
      let body: string | Buffer = readFileSync(join(folder, name));
      if (name === 'index.html')
        body = body
          .toString()
          .replace('<head>', '<head><script src="/probe/shim.js"></script>')
          .replace('</body>', '<script src="/probe/mark.js"></script></body>');
      return send(200, TYPES[extname(name)] ?? 'application/octet-stream', body);
    } catch {
      return send(404, 'text/plain', 'not found');
    }
  }).listen(port, '127.0.0.1', () => console.log(`serving on ${port}`));
}
void main();
