#!/usr/bin/env node
// Takes a store shot on request, over `adb exec-out screencap -p`.
//
// Maestro's own takeScreenshot returns the PNG over gRPC, which caps a message
// at 4 MB, and a frame on the store AVD is larger. The flow posts to
// /shot/NAME instead and this answers once the file is written.
//
//   node scripts/store/store-shot-server.mjs <dir> <port>

import { execFile, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shotTarget } from '../lib/storeShotTarget.mjs';

// Screencaps drive the handset, so they run under its lock. The
// capture run that starts this server already holds it.
if (!process.env.VELOQ_DEVICE_LOCK_HELD) {
  const lock = join(dirname(fileURLToPath(import.meta.url)), '..', 'with-device-lock.sh');
  const relock = spawnSync(
    lock,
    [process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit' }
  );
  if (relock.error) {
    console.error(`store-shot-server: could not run ${lock}: ${relock.error.message}`);
    process.exit(1);
  }
  process.exit(relock.status ?? 1);
}

const [dir, port] = process.argv.slice(2);
if (!dir || !port) {
  console.error('usage: store-shot-server.mjs <dir> <port>');
  process.exit(2);
}
mkdirSync(dir, { recursive: true });

createServer((req, res) => {
  const target = shotTarget(req.url, dir);
  if (req.method !== 'POST' || target === null) {
    res.writeHead(404).end();
    return;
  }
  execFile(
    'adb',
    ['exec-out', 'screencap', '-p'],
    { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
    (error, png) => {
      if (error || png.length === 0) {
        console.error(`store shot: screencap failed for ${target}`);
        res.writeHead(500).end();
        return;
      }
      writeFileSync(target, png);
      res.writeHead(200).end('ok');
    }
  );
}).listen(Number(port), '127.0.0.1');
