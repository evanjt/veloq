/**
 * Scenario: `scripts/connect-pair-device.ts` reads the page's invitation back out of the QR
 * canvas the page draws, since the page shows no text form of it.
 *
 * Expected behaviour: the invitation text survives a draw in the page's own layout and a read.
 */

import { decodeQr } from '../../../scripts/connect-pair-device';
import { toQR } from '../../../web/connect/qr';

interface Png {
  width: number;
  height: number;
  data: Buffer;
}
const { PNG } = require('pngjs') as {
  PNG: {
    new (size: { width: number; height: number }): Png;
    sync: { read(bytes: Buffer): Png; write(png: Png): Buffer };
  };
};

/** The canvas of `StatePanes.tsx`: a 360 pixel square, four quiet modules, black on white. */
function draw(text: string): Buffer {
  const modules: ArrayLike<number | boolean> = toQR(text);
  const size = Math.sqrt(modules.length);
  const side = 360;
  const scale = Math.floor(side / (size + 8));
  const offset = Math.floor((side - size * scale) / 2);
  const png = new PNG({ width: side, height: side });
  png.data.fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!modules[y * size + x]) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const at = ((offset + y * scale + dy) * side + offset + x * scale + dx) * 4;
          png.data[at] = png.data[at + 1] = png.data[at + 2] = 0;
        }
      }
    }
  }
  return PNG.sync.write(png);
}

describe('decodeQr', () => {
  it('reads an invitation the page drew', async () => {
    const text = JSON.stringify({ v: 1, room: 'AAAAAAAAAAAAAAAAAAAAAA', exp: 1797206724 });
    expect(await decodeQr(draw(text))).toBe(text);
  });

  it('reads nothing from a blank canvas', async () => {
    const blank = new PNG({ width: 64, height: 64 });
    blank.data.fill(255);
    expect(await decodeQr(PNG.sync.write(blank))).toBeNull();
  });
});
