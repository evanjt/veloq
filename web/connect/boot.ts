// The page's entry. The page itself lives in its own file, loaded from here,
// so a file that fails to load is caught here and the page fetched again.

import { browserEnvironment, clearHealMark, healFailedLoad } from './loader';

const env = browserEnvironment();

import('./main').then(
  () => clearHealMark(env),
  () => void healFailedLoad(env)
);

// The worker keeps the first open's files, so a page loaded once runs with its site down.
// A browser without one, or a host that refuses it, runs the page as before.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => undefined);
}
