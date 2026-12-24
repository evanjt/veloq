import jpeg from 'jpeg-js';
import { toQR } from 'toqr';
import { decodeQrFrame } from '@/shared/native/qrFrame';

/** A JPEG of the code on white, as the camera hands back a still. */
function photographOf(content: string, scale: number): string {
  const modules = toQR(content);
  const side = Math.round(Math.sqrt(modules.length));
  const quiet = 4;
  const size = (side + quiet * 2) * scale;
  const data = Buffer.alloc(size * size * 4, 255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const mx = Math.floor(x / scale) - quiet;
      const my = Math.floor(y / scale) - quiet;
      if (mx < 0 || my < 0 || mx >= side || my >= side || !modules[my * side + mx]) continue;
      data.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
    }
  }
  return jpeg.encode({ data, width: size, height: size }, 70).data.toString('base64');
}

describe('decodeQrFrame', () => {
  it('reads the text of a code in a camera still', () => {
    const content = 'https://link.example/pair?code=abc123&key=Zm9v';
    expect(decodeQrFrame(photographOf(content, 6))).toBe(content);
  });

  it('is null for a frame with no code, so the camera reads on', () => {
    const blank = jpeg
      .encode({ data: Buffer.alloc(64 * 64 * 4, 255), width: 64, height: 64 }, 70)
      .data.toString('base64');
    expect(decodeQrFrame(blank)).toBeNull();
  });

  it('is null for bytes that are not an image', () => {
    expect(decodeQrFrame('bm90IGEganBlZw==')).toBeNull();
  });
});
