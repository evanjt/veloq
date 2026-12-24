// What the page's service worker does with a request, as plain functions so
// they run without a browser. Only two kinds of request are kept: a page load,
// which goes to the network first and keeps what it got, so a site that is up
// is always current, and a built file, which is named by a hash of its bytes
// and so can be read from the cache first. With the site down both are answered
// from what the first open kept. Everything else, including any request made
// with `no-store` or `reload`, goes straight to the network and is stored
// nowhere, so a live answer such as the phones found is never replayed.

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
  /** The cache mode the browser gave the request, when the request carries one. */
  requestCache?: RequestCache;
};

/** A built file's name: a hyphen, at least four letters or digits, then the extension. */
const BUILT_NAME = /-[A-Za-z0-9]{4,}\.[A-Za-z0-9]+$/;

/** Whether a request is for a file the build wrote, named by a hash of its bytes. */
function isBuiltFile(url: string): boolean {
  return BUILT_NAME.test(new URL(url).pathname);
}

/** The cache modes that ask the network for a fresh answer, which the worker must not replay. */
const FRESH_ONLY: ReadonlySet<RequestCache> = new Set<RequestCache>(['no-store', 'reload']);

export async function answerRequest({
  url,
  navigate,
  shell,
  cache,
  network,
  requestCache,
}: Answer): Promise<Response> {
  const fresh = requestCache !== undefined && FRESH_ONLY.has(requestCache);
  if (fresh || (!navigate && !isBuiltFile(url))) return network();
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
