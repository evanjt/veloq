// How dense is the invitation code at a given payload size, and from how few
// camera pixels a module does a decoder still read it?
//
//     npx tsx measure/direct-link/code-density.mjs [bytes ...]
//
// Encodes a payload of each size (default 281, 419 and 505 bytes) with the
// page's own encoder at the level the page uses, and prints the modules a
// side, the canvas pixels a module gets in the page's 360 pixel canvas, and
// the share of the canvas the code fills. Then it shrinks a clean drawing to
// each of several camera samplings, blurs it by a quarter of a module and adds noise, and asks
// `zbarimg` to read it back: the lowest sampling that still reads is the
// figure to compare between sizes. Needs ImageMagick and zbar.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toQR } from '../../web/connect/qr.ts';

const CANVAS = 360;
const QUIET = 4;
const DRAWN = 8;
const SAMPLINGS = [4, 3, 2.5, 2, 1.75, 1.5, 1.25, 1];

const sizes = process.argv.slice(2).map(Number);
const folder = mkdtempSync(join(tmpdir(), 'code-density-'));

function payload(bytes) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let seed = bytes;
  let text = 'veloq://link?';
  while (text.length < bytes) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    text += alphabet[seed % alphabet.length];
  }
  return text;
}

function draw(modules, side, file) {
  const width = (side + QUIET * 2) * DRAWN;
  const pixels = Buffer.alloc(width * width, 255);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++)
      if (modules[y * side + x])
        for (let dy = 0; dy < DRAWN; dy++)
          pixels.fill(0, ((y + QUIET) * DRAWN + dy) * width + (x + QUIET) * DRAWN, ((y + QUIET) * DRAWN + dy) * width + (x + QUIET + 1) * DRAWN);
  writeFileSync(file, Buffer.concat([Buffer.from(`P5\n${width} ${width}\n255\n`), pixels]));
}

function reads(file, text, sampling) {
  const shrunk = join(folder, 'shrunk.png');
  const percent = (sampling / DRAWN) * 100;
  execFileSync('magick', [file, '-blur', `0x${DRAWN / 4}`, '-resize', `${percent}%`, '-attenuate', '0.4', '+noise', 'Gaussian', shrunk]);
  try {
    const out = execFileSync('zbarimg', ['-q', '--raw', shrunk], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return out === text;
  } catch {
    return false;
  }
}

for (const bytes of sizes.length ? sizes : [281, 419, 505]) {
  const text = payload(bytes);
  const modules = toQR(text);
  const side = Math.sqrt(modules.length);
  const scale = Math.floor(CANVAS / (side + QUIET * 2));
  const file = join(folder, `${bytes}.pgm`);
  draw(modules, side, file);
  const read = SAMPLINGS.map((sampling) => `${sampling}:${[1, 2, 3].filter(() => reads(file, text, sampling)).length}/3`);
  console.log(
    `${bytes} bytes: version ${(side - 17) / 4}, ${side} modules a side, ${scale} canvas px a module, ` +
      `code fills ${side * scale} of ${CANVAS} px; read at camera px a module ${read.join(' ')}`,
  );
}
rmSync(folder, { recursive: true });
