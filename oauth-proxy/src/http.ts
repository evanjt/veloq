/** The answers the sign-in, device and webhook routes share. */

/**
 * The window a route's limit counts over, for `Retry-After`. The budget itself
 * is the `period` and `limit` of the route's binding in `wrangler.toml`, which
 * is 60 seconds there too.
 */
export const RATE_LIMIT_WINDOW_SECONDS = 60;

/**
 * The most bytes a request body may hold on a route that reads one small JSON
 * object: every field those routes accept fits well inside it.
 */
export const REQUEST_BODY_LIMIT_BYTES = 4096;

/** Helper to create JSON responses */
export function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * The request body as text, or null when it runs past `limit` bytes. The stream
 * is cut off at the limit, so a larger body is never buffered whole and nothing
 * is parsed from it.
 */
export async function readCappedText(
  request: Request,
  limit: number = REQUEST_BODY_LIMIT_BYTES
): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
