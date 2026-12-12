/**
 * Lower-case hex of the bytes in `bytes`, two digits a byte. The one encoder for
 * keys, digests and ids that cross a text boundary.
 */
export function toHex(bytes: ArrayBuffer | ArrayLike<number>): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The bytes of a hex string, two digits a byte. It checks nothing: a caller
 * that reads text from outside checks its shape before it decodes it.
 */
export function fromHex(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length / 2);
  for (let at = 0; at < bytes.length; at += 1) {
    bytes[at] = parseInt(text.slice(at * 2, at * 2 + 2), 16);
  }
  return bytes;
}
