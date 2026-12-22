// The response header that fences every page of veloq.fit but the connect page.
//
// The connect page keeps the athlete's link keys in IndexedDB for its origin, and the docs and
// the pages in site/static/ share that origin. A sandbox policy without `allow-same-origin` gives
// a page an opaque origin, so a script on it cannot open that database, read its storage, frame
// the connect page to reach it or register a worker. Cloudflare sets the header in front of
// GitHub Pages on every path but `/connect` and the paths under `/connect/`; a meta tag cannot,
// since the directive is ignored there. `allow-same-origin` must never be added to it.

export const FENCE_POLICY =
  'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-downloads allow-top-navigation-by-user-activation';

/** Whether `path` is the connect page's own: exactly `/connect` or a path under `/connect/`. */
export function isConnectPath(path) {
  const clean = path.split(/[?#]/)[0];
  return clean === '/connect' || clean.startsWith('/connect/');
}

/**
 * What is wrong with the header a path answered with, or null. `header` is the response's
 * `content-security-policy`, or null when it sent none.
 */
export function fenceProblem(path, header) {
  const sandboxed = (header ?? '')
    .split(',')
    .flatMap((policy) => policy.split(';'))
    .map((directive) => directive.trim().split(/\s+/))
    .find((words) => words[0] === 'sandbox');
  if (isConnectPath(path)) {
    return sandboxed
      ? `${path} carries the sandbox policy, which would stop the connect page`
      : null;
  }
  if (!sandboxed)
    return `${path} has no sandbox policy, so a script on it shares the connect page's origin`;
  if (sandboxed.includes('allow-same-origin')) {
    return `${path} allows the same origin in its sandbox policy, which lifts the fence`;
  }
  return null;
}
