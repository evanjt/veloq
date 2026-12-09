// What the page's service worker does with a request, as plain functions so
// they run without a browser. A page load goes to the network first and keeps
// what it got, so a site that is up is always current. A built file is named
// by a hash of its bytes, so the cache is read first. With the site down both
// are answered from what the first open kept.

/** The part of a browser cache the answers use. */
export type CacheLike = {
  match: (url: string) => Promise<Response | undefined>;
  put: (url: string, response: Response) => Promise<unknown>;
};

export type Answer = {
  url: string;
  /** Whether the request is a page load rather than a file the page asks for. */
  navigate: boolean;
  /** The address the page is cached under, for a load whose address carries a query or fragment. */
  shell: string;
  cache: CacheLike;
  network: () => Promise<Response>;
};

export async function answerRequest({
  url,
  navigate,
  shell,
  cache,
  network,
}: Answer): Promise<Response> {
  const key = navigate ? shell : url;
  if (!navigate) {
    const held = await cache.match(key);
    if (held) return held;
  }
  try {
    const response = await network();
    if (response.ok) await cache.put(key, response.clone());
    return response;
  } catch (error) {
    const held = await cache.match(key);
    if (held) return held;
    throw error;
  }
}

const PREFIX = 'veloq-connect';

/** A cache's name: the scope it serves and a hash of the files it holds, whatever their order. */
export function cacheName(scope: string, files: readonly string[]): string {
  let hash = 0x811c9dc5;
  for (const char of [...files].sort().join('\n')) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  }
  return `${PREFIX}|${scope}|${hash.toString(16).padStart(8, '0')}`;
}

/** The caches an older build of this scope left, which a new worker drops when it takes over. */
export function staleCacheNames(
  scope: string,
  current: string,
  names: readonly string[]
): string[] {
  return names.filter((name) => name.startsWith(`${PREFIX}|${scope}|`) && name !== current);
}
