/** Byte and digest helpers the link and the kept copy both use. */

export const encoder = new TextEncoder();

/** Lower-case hex of a byte string. */
export const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * The `have` a request carries: the lower-case hex SHA-256 of the UTF-8 text of
 * the `result` as the reply carried it. Take it over the text received, before
 * it is parsed, since the engine digests the text it sent. The engine's
 * `result_digest` in the link crate is the same rule, and
 * `examples/link/vectors.json` pins it.
 */
export async function resultDigest(resultText: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(resultText))));
}

/** The bytes of a gzip stream, inflated. */
export async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(bytes)])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
