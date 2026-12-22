/**
 * Sealing an activity push for the one phone that holds the key.
 *
 * Expo, then Google or Apple, read every field of a push. A device that
 * registered a push key gets its event as one AES-256-GCM text instead: the
 * delivery companies see that a message was sent, not whose or which activity.
 * This hides the ids from them, not from this worker, which holds the key and
 * already knows both.
 *
 * The wire form is `{ v: 1, sealed }`, `sealed` being base64 of a 12-byte
 * nonce followed by the ciphertext and its 16-byte tag. The associated data is
 * the fixed text below. The engine's `push::open_sealed` opens it and shares a
 * known-answer vector with the worker tests.
 */

export const PUSH_SEAL_VERSION = 1;
export const PUSH_KEY_HEX_LENGTH = 64;
const ASSOCIATED_DATA = 'veloq push';

const encoder = new TextEncoder();

/** Whether a registration's push key is 32 bytes written as hex. */
export function isPushKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === PUSH_KEY_HEX_LENGTH &&
    /^[0-9a-fA-F]+$/.test(value)
  );
}

function keyBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

export interface SealedPush {
  v: number;
  sealed: string;
}

/** The event as one sealed field under the device's push key. */
export async function sealPushData(
  keyHex: string,
  data: Record<string, unknown>,
  sentAt: Date = new Date()
): Promise<SealedPush> {
  const key = await crypto.subtle.importKey('raw', keyBytes(keyHex), 'AES-GCM', false, ['encrypt']);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const message = encoder.encode(JSON.stringify({ ...data, sent_at: sentAt.toISOString() }));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce, additionalData: encoder.encode(ASSOCIATED_DATA) },
      key,
      message
    )
  );
  const out = new Uint8Array(nonce.length + sealed.length);
  out.set(nonce);
  out.set(sealed, nonce.length);
  return { v: PUSH_SEAL_VERSION, sealed: toBase64(out) };
}

/**
 * The collapse and thread id Apple reads for one activity: a short keyed hash,
 * so it still groups one activity's pushes and names none.
 */
export async function sealedCollapseId(keyHex: string, activityId: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes(keyHex),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`collapse ${activityId}`))
  );
  const hex = Array.from(mac.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
  return `activity-${hex}`;
}
