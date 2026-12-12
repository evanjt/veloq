#!/usr/bin/env node
// Serves one folder, the latest gallery run, as static files on one named network interface.
//
//   node scripts/gallery-serve.mjs <dir> --interface <name> [--port N]
//
// The address is the named interface's IPv4 entry. There is no flag to bind a wildcard or another
// interface. The process exits non-zero when the interface is absent or has no IPv4 address, so a
// supervisor can retry until the tunnel is up. Only GET and HEAD are answered, a path is served
// only from inside <dir> after symlinks are resolved, a directory is not listed, and every answer
// is `no-store`, because each run overwrites the same file names.

import { createReadStream, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_PORT = 8080;
const WILDCARDS = new Set(['0.0.0.0', '*']);
const TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.png', 'image/png'],
  ['.json', 'application/json'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
]);

/**
 * The IPv4 address of the named interface, or why it cannot be bound. `interfaces` has the shape
 * of `os.networkInterfaces()`.
 */
export function bindAddress(interfaces, name) {
  if (WILDCARDS.has(name)) return { refusal: `"${name}" is a wildcard; name an interface` };
  if (!Object.hasOwn(interfaces, name)) return { refusal: `no interface named "${name}"` };
  const ipv4 = interfaces[name].find((entry) => entry.family === 'IPv4');
  if (!ipv4) return { refusal: `interface "${name}" has no IPv4 address` };
  return { address: ipv4.address };
}

/**
 * The file a request path names under `root`, or null when it names none there. Each segment is
 * decoded once and may not hold a separator or be `..`. A path is a file only: a directory is
 * never listed. The file's real path, after symlinks, must lie inside the folder's real path.
 */
export function servedPath(root, urlPath) {
  let segments;
  try {
    segments = urlPath
      .split('/')
      .filter((segment) => segment !== '')
      .map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
  if (segments.length === 0) segments = ['index.html'];
  if (segments.some((s) => s === '..' || s.includes('/') || s.includes('\\') || s.includes('\0'))) {
    return null;
  }
  try {
    const realRoot = realpathSync(resolve(root));
    const real = realpathSync(join(realRoot, ...segments));
    if (!real.startsWith(realRoot + sep)) return null;
    if (!statSync(real).isFile()) return null;
    return real;
  } catch {
    return null;
  }
}

/**
 * How one request is answered: its status, its headers and, for a 200, the file to send.
 */
export function respond(root, method, urlPath) {
  const headers = { 'Cache-Control': 'no-store' };
  if (method !== 'GET' && method !== 'HEAD') {
    return { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } };
  }
  const file = servedPath(root, urlPath);
  if (file === null) return { status: 404, headers };
  const type = TYPES.get(extname(file).toLowerCase()) ?? 'application/octet-stream';
  return {
    status: 200,
    headers: { ...headers, 'Content-Type': type, 'Content-Length': statSync(file).size },
    file,
  };
}

function fail(message, status = 1) {
  process.stderr.write(`gallery-serve: ${message}\n`);
  process.exit(status);
}

function valueOf(args, flag) {
  const at = args.indexOf(flag);
  return at >= 0 ? args[at + 1] : undefined;
}

function main() {
  const args = process.argv.slice(2);
  const dir = args[0];
  const name = valueOf(args, '--interface');
  const portText = valueOf(args, '--port') ?? String(DEFAULT_PORT);
  const port = Number(portText);
  const usage = 'usage: gallery-serve.mjs <dir> --interface <name> [--port N]';
  if (!dir || dir.startsWith('--') || !name) fail(usage, 2);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`bad port "${portText}"`, 2);

  const root = resolve(dir);
  try {
    if (!statSync(root).isDirectory()) fail(`not a folder: ${root}`);
  } catch {
    fail(`not a folder: ${root}`);
  }

  const bound = bindAddress(networkInterfaces(), name);
  if ('refusal' in bound) fail(bound.refusal);

  const server = createServer((req, res) => {
    const answer = respond(root, req.method ?? '', (req.url ?? '').split('?')[0]);
    res.writeHead(answer.status, answer.headers);
    if (answer.status !== 200 || req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = createReadStream(answer.file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });
  server.on('error', (error) => fail(error.message));
  server.listen(port, bound.address, () => {
    process.stdout.write(`serving ${root} at http://${bound.address}:${port}/\n`);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
