#!/usr/bin/env node
// A local server that scrolls the attached device one page, for the design reference flows.
//
//   node scripts/design-ref-scroll.js
//
// A Maestro swipe lands the list at another offset each run, by up to 40 px, and a pair of
// captures that differ that much cannot share one board. A mouse wheel notch is a fixed distance,
// so the same number of notches lands every theme and every run at the same offset. A flow cannot
// run adb, but it can make an HTTP request, so the capture script starts this server and hands
// its address to each flow as SCROLL_URL. `POST /page` scrolls one page and answers when the
// list has stopped, and `POST /top` scrolls to the top of what is under the pointer. The port is
// printed on the first line of stdout once the server listens.
//
// The device is the one adb picks, which is ANDROID_SERIAL when it is set.

const { execFile } = require('child_process');
const http = require('http');

/** Wheel notches in one page, which is 1197 px on a 1080 x 2340 screen at 2.75 density. */
const PAGE_NOTCHES = 6.8;

/** Notches that carry any list to its top, since the scroll stops there. */
const TOP_NOTCHES = 60;

/** Where the wheel points, as fractions of the screen: inside a list and clear of a map hero. */
const POINTER = { x: 0.5, y: 0.7 };

/** Milliseconds the answer waits, so the list has stopped before the flow screenshots it. */
const SETTLE_MS = 400;

function run(adb, args) {
  return new Promise((resolve, reject) => {
    execFile(adb, args, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

/** The screen's width and height in px, from `wm size`. */
async function screenSize(adb) {
  const out = await run(adb, ['shell', 'wm', 'size']);
  const match = /(\d+)x(\d+)/.exec(
    out
      .split('\n')
      .filter((l) => /Override|Physical/.test(l))
      .pop() ?? ''
  );
  if (!match) throw new Error(`design-ref-scroll: no screen size in "${out.trim()}"`);
  return { width: Number(match[1]), height: Number(match[2]) };
}

/** Turns the wheel by `notches`, which is negative to go down the page. */
async function turnWheel(adb, notches) {
  const { width, height } = await screenSize(adb);
  const x = Math.round(width * POINTER.x);
  const y = Math.round(height * POINTER.y);
  await run(adb, [
    'shell',
    'input',
    'mouse',
    'scroll',
    String(x),
    String(y),
    '--axis',
    `VSCROLL,${notches}`,
  ]);
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

const ACTIONS = {
  '/page': (adb) => turnWheel(adb, -PAGE_NOTCHES),
  '/top': (adb) => turnWheel(adb, TOP_NOTCHES),
};

/** Listens on a free local port and resolves to the server, whose address is `server.address()`. */
function serve(adb = 'adb') {
  const server = http.createServer((req, res) => {
    const action = req.method === 'POST' ? ACTIONS[req.url] : undefined;
    if (!action) {
      res.writeHead(404).end();
      return;
    }
    action(adb).then(
      () => res.writeHead(200).end('ok'),
      (error) => res.writeHead(500).end(String(error.message))
    );
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

if (require.main === module) {
  serve(process.env.DESIGN_REFS_ADB || 'adb').then((server) => {
    process.stdout.write(`${server.address().port}\n`);
  });
}

module.exports = { PAGE_NOTCHES, TOP_NOTCHES, serve };
