// The page's service worker. The build writes it as `sw.js` with the files the
// first open needs named in `__PRECACHE__`, so a page loaded once runs from
// this cache with its site down. Its rules are in `offlineCache.ts`.

import { answerRequest, cacheName, staleCacheNames } from './offlineCache';

declare const __PRECACHE__: string[];
type WorkerEvent = {
  waitUntil: (work: Promise<unknown>) => void;
  respondWith: (response: Promise<Response>) => void;
  request: Request;
};
// The worker's global scope, which the page's DOM types do not describe.
const worker = self as unknown as {
  registration: { scope: string };
  skipWaiting: () => Promise<void>;
  clients: { claim: () => Promise<void> };
  addEventListener: (type: string, listener: (event: WorkerEvent) => void) => void;
};

const scope = worker.registration.scope;
const NAME = cacheName(scope, __PRECACHE__);

worker.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(NAME)
      .then((cache) => cache.addAll(__PRECACHE__.map((file) => new URL(file, scope).href)))
      .then(() => worker.skipWaiting())
  );
});

worker.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(staleCacheNames(scope, NAME, names).map((name) => caches.delete(name)))
      )
      .then(() => worker.clients.claim())
  );
});

worker.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== new URL(scope).origin) return;
  if (!url.href.startsWith(scope)) return;
  event.respondWith(
    caches.open(NAME).then((cache) =>
      answerRequest({
        url: url.href,
        navigate: request.mode === 'navigate',
        shell: scope,
        cache: {
          match: (key) => cache.match(key),
          put: (key, response) => cache.put(key, response),
        },
        network: () => fetch(request),
        requestCache: request.cache,
      })
    )
  );
});
