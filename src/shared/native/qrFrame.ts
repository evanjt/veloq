import jpeg from 'jpeg-js';
import jsQR from 'jsqr';

/**
 * The text of the QR code in a base64 JPEG still, or null when there is none. Decoding stays in
 * JavaScript so the Android build carries no vendor barcode SDK and its diagnostics transport.
 */
export function decodeQrFrame(base64: string): string | null {
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const { data, width, height } = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
    return (
      jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height)?.data ??
      null
    );
  } catch {
    return null;
  }
}
